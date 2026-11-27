import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  IntercomError,
  type IntercomMessage,
  type IntercomSession,
  type IntercomSnapshot,
} from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import {
  ArrowLeftIcon,
  BotIcon,
  GitBranchIcon,
  MessagesSquareIcon,
  RadioTowerIcon,
  SendIcon,
  SettingsIcon,
} from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { intercomEnvironment } from "../../state/intercom";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ClaudeAI, OpenAI } from "../Icons";
import { RelativeTime } from "../RelativeTime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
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
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  intercomSetupState,
  intercomStatusTone,
  intercomTimestamp,
  sortIntercomSessions,
  unreadBySender,
} from "./intercom.logic";
import { IntercomSetup } from "./IntercomSetup";

const isIntercomError = Schema.is(IntercomError);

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
  const [includeOffline, setIncludeOffline] = useState(false);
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
            includeOffline={includeOffline}
            onIncludeOffline={setIncludeOffline}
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
  includeOffline,
  onIncludeOffline,
  setupOpen,
  onSetupOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly selected: string | null;
  readonly onSelect: (session: string | null) => void;
  readonly includeOffline: boolean;
  readonly onIncludeOffline: (value: boolean) => void;
  readonly setupOpen: boolean;
  readonly onSetupOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    intercomEnvironment.snapshot({ environmentId, input: { includeOffline } }),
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

  const sessions = sortIntercomSessions(snapshot.sessions);
  const open = selected === null ? null : (sessions.find((s) => s.id === selected) ?? null);
  const unread = unreadBySender(snapshot.inbox);

  return (
    <div className="flex min-h-0 flex-1">
      <div
        className={cn(
          "min-h-0 w-full shrink-0 flex-col md:flex md:w-88 md:border-e",
          selected === null ? "flex" : "hidden",
        )}
      >
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted-foreground">
            <Switch size="sm" checked={includeOffline} onCheckedChange={onIncludeOffline} />
            <T>Show offline</T>
          </label>
          <Button size="sm" variant="outline" onClick={() => onSetupOpen(true)}>
            <SettingsIcon />
            <T context="button: opens install and setup options">Setup</T>
            {setup === "partial" ? (
              <Badge variant="warning" size="sm">
                <T context="badge: setup is not finished">Unfinished</T>
              </Badge>
            ) : null}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {snapshot.inbox.length > 0 ? (
            <Inbox environmentId={environmentId} inbox={snapshot.inbox} onOpen={onSelect} />
          ) : null}
          {!snapshot.broker.running ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              <T>
                The intercom broker is not running. It starts with the next agent session, or when
                you reopen this page.
              </T>
            </p>
          ) : sessions.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              <T>
                No agent sessions are connected. Start a thread, or open Claude Code or Codex in a
                terminal, and it shows up here.
              </T>
            </p>
          ) : (
            <ul aria-label={gt("Agent sessions")}>
              {sessions.map((session) => (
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
          )}
        </div>
      </div>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", selected ? "flex" : "hidden")}>
        {selected === null ? (
          <Activity snapshot={snapshot} />
        ) : (
          <SessionDetail
            key={selected}
            environmentId={environmentId}
            sessionId={selected}
            listed={open}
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

function KindIcon({ kind, className }: { readonly kind: string; readonly className?: string }) {
  const Icon = kind === "claude" ? ClaudeAI : kind === "codex" ? OpenAI : BotIcon;
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}

function StatusDot({ status }: { readonly status: string }) {
  const tone = intercomStatusTone(status);
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        tone === "active" && "bg-success",
        tone === "attention" && "bg-warning",
        tone === "idle" && "bg-muted-foreground/40",
        tone === "off" && "border border-muted-foreground/50",
      )}
    />
  );
}

function StatusLabel({ status }: { readonly status: string }) {
  if (status === "working") return <T context="agent session status">Working</T>;
  if (status === "waiting") return <T context="agent session status">Waiting for you</T>;
  if (status === "idle") return <T context="agent session status">Idle</T>;
  if (status === "offline") return <T context="agent session status">Offline</T>;
  return status;
}

function Since({ at }: { readonly at: number }) {
  const timestamp = intercomTimestamp(at);
  return timestamp === null ? null : <RelativeTime timestamp={timestamp} />;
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
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "grid w-full cursor-pointer gap-1 border-b px-4 py-3 text-left outline-hidden transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        selected && "bg-accent",
        session.status === "offline" && "opacity-60",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <KindIcon kind={session.kind} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{session.name}</span>
        {unread > 0 ? (
          <Badge variant="info" size="sm">
            {unread}
          </Badge>
        ) : null}
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <StatusDot status={session.status} />
          <StatusLabel status={session.status} />
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate font-mono">{session.cwd}</span>
        {session.branch ? (
          <span className="flex min-w-0 shrink items-center gap-1">
            <GitBranchIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{session.branch}</span>
          </span>
        ) : null}
      </span>
      {session.doing ? (
        <span className="line-clamp-2 text-sm text-muted-foreground">{session.doing}</span>
      ) : null}
    </button>
  );
}

function Inbox({
  environmentId,
  inbox,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly inbox: ReadonlyArray<IntercomMessage>;
  readonly onOpen: (session: string) => void;
}) {
  const canOperate = useAtomValue(intercomEnvironment.markRead.permissionAtom(environmentId));
  const markRead = useAtomCommand(intercomEnvironment.markRead, "mark intercom messages read");
  return (
    <section className="grid gap-2 border-b bg-info/4 px-4 py-3">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium">
          <T>Messages for you</T>
        </h2>
        {canOperate ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void markRead({ environmentId, input: {} })}
          >
            <T>Mark all read</T>
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {inbox.map((message) => (
          <li key={message.id} className="grid gap-1 rounded-md border bg-card px-3 py-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => onOpen(message.fromId)}
                className="min-w-0 cursor-pointer truncate rounded-sm font-medium text-foreground underline-offset-2 outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {message.fromName}
              </button>
              <span className="shrink-0">
                <Since at={message.at} />
              </span>
            </div>
            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm">
              {message.text}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Activity({ snapshot }: { readonly snapshot: IntercomSnapshot }) {
  const gt = useGT();
  if (snapshot.activity.length === 0) {
    return (
      <IntercomEmpty
        title={gt("Nothing has happened yet")}
        description={gt(
          "Pick a session to read what it is doing or send it a message. Messages between agents show up here.",
        )}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h2 className="shrink-0 border-b px-4 py-2 text-sm font-medium">
        <T context="heading: log of recent intercom events">Activity</T>
      </h2>
      {/* Reversed so the newest line stays in view as lines arrive, without scripting the scroll. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <ul className="grid gap-1.5 px-4 py-3">
          {snapshot.activity.map((entry, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- log lines repeat and only ever append
            <li key={index} className="flex gap-3 text-sm">
              <span className="w-16 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                <Since at={entry.at} />
              </span>
              <span className="min-w-0 break-words">{entry.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function SessionDetail({
  environmentId,
  sessionId,
  listed,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  /** The session's row in the list, shown until its detail arrives and whenever it is newer. */
  readonly listed: IntercomSession | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    intercomEnvironment.session({ environmentId, input: { session: sessionId } }),
  );
  const detail = query.data;
  const session = listed ?? detail?.session ?? null;

  if (session === null) {
    return query.isPending ? (
      <div className="grid gap-3 p-6" role="status" aria-label={gt("Loading session")}>
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-24 w-full" />
      </div>
    ) : (
      <IntercomEmpty
        title={gt("That session is gone")}
        description={gt("It closed, or the broker has forgotten it.")}
      >
        <Button variant="outline" onClick={onBack}>
          <T>Back to sessions</T>
        </Button>
      </IntercomEmpty>
    );
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-3 border-b px-4 py-3">
        <span className="md:hidden">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Back to sessions")}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <KindIcon kind={session.kind} />
            <h2 className="min-w-0 truncate text-sm font-medium">{session.name}</h2>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <StatusDot status={session.status} />
              <StatusLabel status={session.status} />
            </span>
          </div>
          <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate font-mono">{session.cwd}</span>
            {session.branch ? (
              <span className="flex min-w-0 shrink items-center gap-1">
                <GitBranchIcon className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{session.branch}</span>
              </span>
            ) : null}
          </p>
          {session.doing ? <p className="text-sm text-muted-foreground">{session.doing}</p> : null}
        </div>
        {detail?.threadId ? (
          <Button
            size="sm"
            variant="outline"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: detail.threadId }}
              />
            }
          >
            <MessagesSquareIcon />
            <T>Open thread</T>
          </Button>
        ) : null}
      </header>
      {/* Reversed so the newest line stays in view as the transcript grows. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <div className="grid gap-5 px-4 py-4">
          {detail === null ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <>
              {detail.transcript.length > 0 ? (
                <section className="grid gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    <T>Latest in its transcript</T>
                  </h3>
                  <ol className="grid gap-2">
                    {detail.transcript.map((entry, index) => (
                      // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
                      <li key={index} className="grid gap-0.5 text-sm">
                        {entry.role === "tool" ? (
                          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                            {entry.text}
                          </span>
                        ) : (
                          <>
                            <span className="text-xs text-muted-foreground">
                              {entry.role === "user" ? (
                                <T context="who wrote a transcript line">Prompt</T>
                              ) : (
                                <T context="who wrote a transcript line">Agent</T>
                              )}
                            </span>
                            <span className="whitespace-pre-wrap break-words">{entry.text}</span>
                          </>
                        )}
                      </li>
                    ))}
                  </ol>
                </section>
              ) : detail.recent.length > 0 ? (
                <section className="grid gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    <T>Recent actions</T>
                  </h3>
                  <ul className="grid gap-1">
                    {detail.recent.map((entry) => (
                      <li
                        key={`${entry.at}:${entry.text}`}
                        className="truncate font-mono text-xs text-muted-foreground"
                      >
                        {entry.text}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                <p className="text-sm text-muted-foreground">
                  <T>This session has not done anything yet.</T>
                </p>
              )}
              {detail.unread > 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>
                    <Var>{detail.unread}</Var> intercom messages are waiting for this session.
                  </T>
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
      <Composer environmentId={environmentId} session={session} />
    </>
  );
}

function Composer({
  environmentId,
  session,
}: {
  readonly environmentId: EnvironmentId;
  readonly session: IntercomSession;
}) {
  const gt = useGT();
  const canSend = useAtomValue(intercomEnvironment.send.permissionAtom(environmentId));
  const send = useAtomCommand(intercomEnvironment.send, {
    label: "send intercom message",
    reportFailure: false,
  });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const text = draft.trim();

  const submit = async () => {
    if (text.length === 0 || sending) return;
    setSending(true);
    const result = await send({ environmentId, input: { to: session.id, text } });
    setSending(false);
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("Message not sent"),
        description: isIntercomError(error)
          ? error.detail
          : gt("The intercom broker did not accept the message."),
      });
      return;
    }
    setDraft("");
    toastManager.add({
      type: "success",
      title: gt("Sent to {name}", { name: result.value.recipientName }),
      ...(result.value.recipientStatus === "offline"
        ? { description: gt("It is offline, so it reads the message when it comes back.") }
        : {}),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  if (!canSend) {
    return (
      <p className="shrink-0 border-t px-4 py-3 text-sm text-muted-foreground">
        <T>This connection can read sessions but is not allowed to message them.</T>
      </p>
    );
  }
  return (
    <div className="grid shrink-0 gap-2 border-t px-4 py-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Textarea
            rows={2}
            value={draft}
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={gt("Message {name}", { name: session.name })}
            aria-label={gt("Message {name}", { name: session.name })}
          />
        </div>
        <Button disabled={text.length === 0 || sending} onClick={() => void submit()}>
          <SendIcon />
          <T context="button: send a message">Send</T>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {session.status === "offline" ? (
          <T>This session is offline. It reads the message when it comes back.</T>
        ) : session.status === "working" ? (
          <T>It is working, so it reads this as soon as it can and answers in its own thread.</T>
        ) : (
          <T>Sending wakes this session and starts a turn. It answers in its own thread.</T>
        )}
      </p>
    </div>
  );
}
