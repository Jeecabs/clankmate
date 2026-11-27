import { EnvironmentId, type IntercomSession, type IntercomSnapshot } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, InboxIcon, RadioTowerIcon, SettingsIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { intercomEnvironment } from "../../state/intercom";
import { useEnvironmentQuery } from "../../state/query";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  groupIntercomSessions,
  intercomSetupState,
  unreadBySender,
  type IntercomSessionGroup,
} from "./intercom.logic";
import { IntercomFeed, IntercomInbox } from "./IntercomOverview";
import { KindIcon, Since, StatusDot, StatusLabel, Whereabouts } from "./IntercomParts";
import { IntercomSessionView } from "./IntercomSessionView";
import { IntercomSetup } from "./IntercomSetup";

export interface IntercomSearch {
  readonly env?: string;
  readonly session?: string;
}

export function IntercomPage() {
  const search = useSearch({ from: "/_chat/intercom" });
  const navigate = useNavigate();
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const asked = search.env === undefined ? null : EnvironmentId.make(search.env);
  const environmentId =
    connected.find((environment) => environment.environmentId === asked)?.environmentId ??
    connected.find((environment) => environment.environmentId === primaryEnvironmentId)
      ?.environmentId ??
    connected[0]?.environmentId ??
    null;
  const [setupOpen, setSetupOpen] = useState(false);
  const env = environmentId === null ? {} : { env: environmentId };
  const selectSession = (session: string | null) =>
    void navigate({
      to: "/intercom",
      search: { ...env, ...(session === null ? {} : { session }) },
      replace: search.session !== undefined && session !== null,
    });

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Intercom</T>
          </h1>
          {connected.length > 1 && environmentId !== null ? (
            <div className="w-56 max-w-[50%] shrink-0">
              <Select
                value={environmentId}
                onValueChange={(value) => {
                  if (value !== null) void navigate({ to: "/intercom", search: { env: value } });
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={gt("Environment", { $context: "a Clankmate server to pick" })}
                >
                  <SelectValue>
                    {connected.find((environment) => environment.environmentId === environmentId)
                      ?.label ?? environmentId}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {connected.map((environment) => (
                    <SelectItem key={environment.environmentId} value={environment.environmentId}>
                      {environment.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
        </WorkspacePageHeader>
        {environmentId === null ? (
          <IntercomEmpty
            title={gt("No environment connected")}
            description={gt("Connect an environment to see the agent sessions on its machine.")}
          />
        ) : (
          <EnvironmentIntercom
            key={environmentId}
            environmentId={environmentId}
            selected={search.session ?? null}
            onSelect={selectSession}
            setupOpen={setupOpen}
            onSetupOpen={setSetupOpen}
          />
        )}
      </div>
    </SidebarInset>
  );
}

function IntercomEmpty({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <RadioTowerIcon />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {children}
      </Empty>
    </div>
  );
}

function EnvironmentIntercom({
  environmentId,
  selected,
  onSelect,
  setupOpen,
  onSetupOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly selected: string | null;
  readonly onSelect: (session: string | null) => void;
  readonly setupOpen: boolean;
  readonly onSetupOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  // Offline sessions always come along: the list folds them away itself, so nothing reloads to show them.
  const query = useEnvironmentQuery(
    intercomEnvironment.snapshot({ environmentId, input: { includeOffline: true } }),
  );
  const snapshot = query.data;

  if (snapshot === null) {
    return query.error === null ? (
      <div className="grid gap-3 p-6" role="status" aria-label={gt("Loading intercom")}>
        <Skeleton className="h-14 w-full max-w-md" />
        <Skeleton className="h-14 w-full max-w-md" />
        <Skeleton className="h-14 w-full max-w-md" />
      </div>
    ) : (
      <IntercomEmpty
        title={gt("Could not read the intercom")}
        description={gt("This server may be too old to show agent sessions.")}
      />
    );
  }

  const setup = intercomSetupState(snapshot.components);
  // The setup screen stays up through the install it started, so its progress is not cut short.
  if (setup === "missing") {
    return (
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-xl gap-6 px-6 py-10">
          <div className="grid gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              <T>Let your agents talk to each other</T>
            </h2>
            <p className="text-sm text-muted-foreground">
              <T>
                agent-intercom lets the Claude Code and Codex sessions on this machine see what each
                other is doing, send messages and ask questions. It is optional, and one click
                installs everything it needs.
              </T>
            </p>
          </div>
          <IntercomSetup environmentId={environmentId} snapshot={snapshot} />
        </div>
      </div>
    );
  }

  const groups = groupIntercomSessions(snapshot.sessions);
  const open =
    selected === null ? null : (snapshot.sessions.find((s) => s.id === selected) ?? null);
  const unread = unreadBySender(snapshot.inbox);
  const kindOf = (id: string) => snapshot.sessions.find((s) => s.id === id)?.kind ?? "agent";
  const idOf = (name: string) =>
    snapshot.sessions.find((s) => s.name === name && s.status !== "offline")?.id;

  return (
    <div className="flex min-h-0 flex-1">
      <div
        className={cn(
          "min-h-0 w-full shrink-0 flex-col md:flex md:w-80 md:border-e",
          selected === null ? "flex" : "hidden",
        )}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-4">
          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-current={selected === null ? "true" : undefined}
            className={cn(ROW, "hidden items-center md:flex")}
          >
            <InboxIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              <T context="navigation: the page's overview of all intercom activity">Overview</T>
            </span>
            {snapshot.inbox.length > 0 ? (
              <Badge variant="info" size="sm">
                {snapshot.inbox.length}
              </Badge>
            ) : null}
          </button>
          {snapshot.inbox.length > 0 ? (
            <IntercomInbox
              className="px-2.5 pt-2 md:hidden"
              environmentId={environmentId}
              inbox={snapshot.inbox}
              kindOf={kindOf}
              onOpen={onSelect}
            />
          ) : null}
          {!snapshot.broker.running ? (
            <p className="px-2.5 py-4 text-sm text-muted-foreground">
              <T>
                The intercom broker is not running. It starts with the next agent session, or when
                you reopen this page.
              </T>
            </p>
          ) : groups.length === 0 ? (
            <p className="px-2.5 py-4 text-sm text-muted-foreground">
              <T>
                No agent sessions are connected. Start a thread, or open Claude Code or Codex in a
                terminal, and it shows up here.
              </T>
            </p>
          ) : (
            groups.map((group) => (
              <SessionGroup
                key={group.id}
                group={group}
                selected={selected}
                unread={unread}
                onSelect={onSelect}
              />
            ))
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t py-2 pr-2 pl-4.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {!snapshot.broker.running ? (
              <T>Broker stopped</T>
            ) : snapshot.broker.version ? (
              gt("Broker running, {version}", { version: snapshot.broker.version })
            ) : (
              <T>Broker running</T>
            )}
          </span>
          <Button size="xs" variant="ghost" onClick={() => onSetupOpen(true)}>
            <SettingsIcon />
            <T context="button: opens install and setup options">Setup</T>
            {setup === "partial" ? (
              <Badge variant="warning" size="sm">
                <T context="badge: setup is not finished">Unfinished</T>
              </Badge>
            ) : null}
          </Button>
        </div>
      </div>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", selected ? "flex" : "hidden")}>
        {selected === null ? (
          <Overview
            environmentId={environmentId}
            snapshot={snapshot}
            groups={groups}
            kindOf={kindOf}
            idOf={idOf}
            onOpen={onSelect}
          />
        ) : (
          <IntercomSessionView
            key={selected}
            environmentId={environmentId}
            sessionId={selected}
            listed={open}
            fromSession={snapshot.inbox.filter((message) => message.fromId === selected)}
            onBack={() => onSelect(null)}
          />
        )}
      </div>
      <Dialog open={setupOpen} onOpenChange={onSetupOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>Intercom setup</T>
            </DialogTitle>
            <DialogDescription>
              {snapshot.broker.running ? (
                <T>The broker is running on this machine.</T>
              ) : (
                <T>The broker is not running on this machine.</T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <IntercomSetup environmentId={environmentId} snapshot={snapshot} />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

// No hover transition: the pointer crosses many rows a second, and a fade trails behind it.
const ROW =
  "w-full cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-left outline-hidden hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent";

const GROUP_HEADING =
  "flex w-full items-center gap-2 px-2.5 pt-5 pb-1.5 text-xs font-medium text-muted-foreground";

function SessionGroup({
  group,
  selected,
  unread,
  onSelect,
}: {
  readonly group: IntercomSessionGroup;
  readonly selected: string | null;
  readonly unread: ReadonlyMap<string, number>;
  readonly onSelect: (session: string) => void;
}) {
  const heading = (
    <>
      <StatusDot status={group.id} />
      <span>
        <StatusLabel status={group.id} />
      </span>
      <span className="tabular-nums opacity-70">{group.sessions.length}</span>
    </>
  );
  const rows = (
    <ul>
      {group.sessions.map((session) => (
        <li key={session.id}>
          <SessionRow
            session={session}
            selected={session.id === selected}
            unread={unread.get(session.id) ?? 0}
            onSelect={() => onSelect(session.id)}
          />
        </li>
      ))}
    </ul>
  );
  // Offline sessions are history: there to find, folded so they never crowd the live ones.
  if (group.id === "offline") {
    return (
      <Collapsible defaultOpen={group.sessions.some((session) => session.id === selected)}>
        <CollapsibleTrigger
          className={cn(
            GROUP_HEADING,
            "group rounded-sm outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          {heading}
          <ChevronRightIcon
            className="ml-auto size-3.5 group-data-panel-open:rotate-90"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>{rows}</CollapsiblePanel>
      </Collapsible>
    );
  }
  return (
    <section>
      <h2 className={GROUP_HEADING}>{heading}</h2>
      {rows}
    </section>
  );
}

function SessionRow({
  session,
  selected,
  unread,
  onSelect,
}: {
  readonly session: IntercomSession;
  readonly selected: boolean;
  readonly unread: number;
  readonly onSelect: () => void;
}) {
  const busy = session.status === "working" || session.status === "waiting";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(ROW, "flex items-start", session.status === "offline" && "opacity-60")}
    >
      <KindIcon kind={session.kind} className="mt-0.5" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-sm font-medium">{session.name}</span>
          {unread > 0 ? (
            <Badge variant="info" size="sm">
              {unread}
            </Badge>
          ) : null}
          {session.lastActivity ? (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
              <Since at={session.lastActivity.at} />
            </span>
          ) : null}
        </span>
        {session.doing ? (
          <span
            className={cn(
              "text-sm leading-snug",
              busy ? "line-clamp-2 text-foreground/80" : "truncate text-muted-foreground",
            )}
          >
            {session.doing}
          </span>
        ) : null}
        <Whereabouts
          cwd={session.cwd}
          branch={session.branch}
          className="text-muted-foreground/75"
        />
      </span>
    </button>
  );
}

function Overview({
  environmentId,
  snapshot,
  groups,
  kindOf,
  idOf,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: IntercomSnapshot;
  readonly groups: ReadonlyArray<IntercomSessionGroup>;
  readonly kindOf: (sessionId: string) => string;
  readonly idOf: (name: string) => string | undefined;
  readonly onOpen: (session: string) => void;
}) {
  const gt = useGT();
  const count = (id: IntercomSessionGroup["id"]) =>
    groups.find((group) => group.id === id)?.sessions.length ?? 0;
  const parts = [
    count("waiting") > 0 ? gt("{count} waiting for you", { count: count("waiting") }) : null,
    count("working") > 0 ? gt("{count} working", { count: count("working") }) : null,
    count("idle") > 0 ? gt("{count} idle", { count: count("idle") }) : null,
  ].filter((part) => part !== null);
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-(--chat-content-max-width) gap-8 px-6 py-8">
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold tracking-tight tabular-nums">
            {parts.length > 0 ? parts.join(", ") : <T>No agents are running</T>}
          </h2>
          <p className="text-sm text-muted-foreground">
            <T>Pick a session to read what it is doing or send it a message.</T>
          </p>
        </div>
        {snapshot.inbox.length > 0 ? (
          <IntercomInbox
            environmentId={environmentId}
            inbox={snapshot.inbox}
            kindOf={kindOf}
            onOpen={onOpen}
          />
        ) : null}
        <IntercomFeed activity={snapshot.activity} idOf={idOf} onOpen={onOpen} />
      </div>
    </div>
  );
}
