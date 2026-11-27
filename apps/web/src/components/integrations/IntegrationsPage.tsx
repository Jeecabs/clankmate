import {
  EnvironmentId,
  type IntegrationAction,
  type IntegrationItem,
  type IntegrationSummary,
  type IntegrationView,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  InboxIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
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
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  groupIntegrationItems,
  hasIntegrationSetup,
  pickIntegration,
  placeIntegrationActions,
  type IntegrationItemGroup,
} from "@t3tools/client-runtime/state/integrations-logic";
import { IntegrationArt, integrationRamp } from "./IntegrationArt";
import { IntegrationFrame } from "./IntegrationFrame";
import { IntegrationItemView } from "./IntegrationItemView";
import { Facts, IntegrationIcon, ItemIcon, Since, StatusDot } from "./IntegrationParts";
import { IntegrationSetup } from "./IntegrationSetup";
import { useIntegrationAction } from "./useIntegrationAction";

export interface IntegrationsSearch {
  readonly env?: string;
  /** The integration shown; absent lists them, or shows the only one. */
  readonly id?: string;
  /** Which of the integration's list views is in the left column. */
  readonly view?: string;
  /** The open item's ref. */
  readonly item?: string;
}

export function IntegrationsPage() {
  const search = useSearch({ from: "/_chat/integrations" });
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
  const go = (next: Omit<IntegrationsSearch, "env">, replace = false) =>
    void navigate({
      to: "/integrations",
      search: { ...(environmentId === null ? {} : { env: environmentId }), ...next },
      replace,
    });
  const environmentPicker =
    connected.length > 1 && environmentId !== null ? (
      <div className="w-56 max-w-[50%] shrink-0">
        <Select
          value={environmentId}
          onValueChange={(value) => {
            if (value !== null) void navigate({ to: "/integrations", search: { env: value } });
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
    ) : null;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {environmentId === null ? (
          <>
            <PageHeader title={gt("Integrations")} />
            <PageEmpty
              title={gt("No environment connected")}
              description={gt("Connect an environment to see the integrations on its machine.")}
            />
          </>
        ) : (
          <EnvironmentIntegrations
            key={environmentId}
            environmentId={environmentId}
            search={search}
            go={go}
            environmentPicker={environmentPicker}
          />
        )}
      </div>
    </SidebarInset>
  );
}

function PageHeader({
  title,
  onBack,
  children,
}: {
  readonly title: string;
  /** Leads back to the list of integrations, when there is more than one. */
  readonly onBack?: (() => void) | undefined;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <WorkspacePageHeader electron={isElectron} className="border-b">
      {onBack ? (
        <Button size="icon-sm" variant="ghost" aria-label={gt("All integrations")} onClick={onBack}>
          <ArrowLeftIcon />
        </Button>
      ) : null}
      <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h1>
      {children}
    </WorkspacePageHeader>
  );
}

function PageEmpty({
  title,
  description,
  icon,
  children,
}: {
  readonly title: string;
  readonly description: ReactNode;
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">{icon ?? <PlugIcon />}</EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {children}
      </Empty>
    </div>
  );
}

function EnvironmentIntegrations({
  environmentId,
  search,
  go,
  environmentPicker,
}: {
  readonly environmentId: EnvironmentId;
  readonly search: IntegrationsSearch;
  readonly go: (next: Omit<IntegrationsSearch, "env">, replace?: boolean) => void;
  readonly environmentPicker: ReactNode;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(integrationEnvironment.snapshot({ environmentId, input: {} }));
  const snapshot = query.data;

  if (snapshot === null) {
    return (
      <>
        <PageHeader title={gt("Integrations")}>{environmentPicker}</PageHeader>
        {query.error === null ? (
          <div className="grid gap-3 p-6" role="status" aria-label={gt("Loading integrations")}>
            <Skeleton className="h-14 w-full max-w-md" />
            <Skeleton className="h-14 w-full max-w-md" />
          </div>
        ) : (
          <PageEmpty
            title={gt("Could not read the integrations")}
            description={gt("This server may be too old to run integrations.")}
          />
        )}
      </>
    );
  }

  const selected = pickIntegration(snapshot.integrations, search.id);
  if (selected === null) {
    return (
      <>
        <PageHeader title={gt("Integrations")}>{environmentPicker}</PageHeader>
        <IntegrationList
          integrations={snapshot.integrations}
          missing={search.id !== undefined}
          onOpen={(id) => go({ id })}
        />
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={selected.name}
        onBack={snapshot.integrations.length > 1 ? () => go({}) : undefined}
      >
        {environmentPicker}
      </PageHeader>
      <Integration
        key={selected.id}
        environmentId={environmentId}
        summary={selected}
        search={search}
        go={(next, replace) => go({ id: selected.id, ...next }, replace)}
      />
    </>
  );
}

function StateLabel({ summary }: { readonly summary: IntegrationSummary }) {
  if (summary.state === "missing") return <T context="an integration's state">Not installed</T>;
  if (summary.state === "starting") return <T context="an integration's state">Starting</T>;
  if (summary.state === "failed") return <T context="an integration's state">Not working</T>;
  if (summary.state === "setup") return <T context="an integration's state">Needs setup</T>;
  return <T context="an integration's state">Ready</T>;
}

function IntegrationList({
  integrations,
  missing,
  onOpen,
}: {
  readonly integrations: ReadonlyArray<IntegrationSummary>;
  /** The link asked for an integration this machine does not have. */
  readonly missing: boolean;
  readonly onOpen: (id: string) => void;
}) {
  const gt = useGT();
  if (integrations.length === 0) {
    return (
      <PageEmpty
        title={gt("No integrations")}
        description={gt(
          "Add a manifest to the integrations folder on this machine, then restart the server.",
        )}
      />
    );
  }
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-5xl gap-5 px-6 py-8">
        {missing ? (
          <p className="text-sm text-muted-foreground">
            <T>That integration is not on this machine. These are.</T>
          </p>
        ) : null}
        <ul className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {integrations.map((summary) => (
            <li key={summary.id}>
              <IntegrationCard summary={summary} onOpen={() => onOpen(summary.id)} />
            </li>
          ))}
          <li>
            <a
              href={INTEGRATIONS_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className={cn(
                CARD,
                "justify-between gap-6 border-dashed bg-transparent p-5 hover:border-solid hover:border-foreground hover:shadow-block hover:shadow-foreground",
              )}
            >
              <span className="flex size-9 items-center justify-center border border-dashed text-muted-foreground group-hover:border-solid group-hover:border-foreground group-hover:text-foreground">
                <PlusIcon className="size-4" aria-hidden />
              </span>
              <span className="grid gap-2">
                <span className="text-2xl font-semibold tracking-tight">
                  <T>Write your own</T>
                </span>
                <span className="text-sm text-muted-foreground">
                  <T>
                    Any program that speaks MCP on stdio can have a page here. Save a manifest to
                    the integrations folder on this machine, then restart the server.
                  </T>
                </span>
              </span>
              <span className="flex items-center gap-1.5 font-mono text-xs">
                <T>Read the guide</T>
                <ArrowUpRightIcon className="size-3.5" aria-hidden />
              </span>
            </a>
          </li>
        </ul>
      </div>
    </div>
  );
}

const INTEGRATIONS_GUIDE_URL =
  "https://github.com/Jeecabs/clankmate/blob/main/docs/user/integrations.md";

// Square on purpose: the cards share the dithered art's hard pixel edges. On hover a card shifts
// up and left onto a solid offset shadow; nothing moves on its own.
const CARD =
  "group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-none border bg-card text-left outline-hidden transition-[translate,border-color,box-shadow] duration-100 hover:-translate-x-0.5 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

// A tab cut into the art's corner, its lower left edge stepped like the pixels beside it.
const STATE_TAB =
  "absolute top-0 right-0 flex items-center gap-2 bg-brand-ink py-1.5 pr-3 pl-6 font-mono text-2xs text-white [clip-path:polygon(0_0,100%_0,100%_100%,16px_100%,16px_calc(100%-8px),8px_calc(100%-8px),8px_calc(100%-16px),0_calc(100%-16px))]";

function IntegrationCard({
  summary,
  onOpen,
}: {
  readonly summary: IntegrationSummary;
  readonly onOpen: () => void;
}) {
  const live = summary.state === "ready" || summary.state === "setup";
  const electric = integrationRamp(summary.id, summary.icon) === "electric";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        CARD,
        electric
          ? "hover:border-brand-lime hover:shadow-block hover:shadow-brand-lime"
          : "hover:border-brand-lilac hover:shadow-block hover:shadow-brand-lilac",
      )}
    >
      <span className="relative block aspect-[8/3] w-full shrink-0 overflow-hidden bg-brand-ink">
        {/* One that is not running is drawn dimmed, as if switched off. */}
        <IntegrationArt
          id={summary.id}
          icon={summary.icon}
          className={cn(!live && "opacity-35 saturate-50")}
        />
        <span className={STATE_TAB}>
          <span
            aria-hidden
            className={cn(
              "size-1.5",
              summary.state === "ready" && (electric ? "bg-brand-lime" : "bg-brand-lilac"),
              summary.state === "setup" && "bg-warning",
              summary.state === "failed" && "bg-destructive",
              (summary.state === "missing" || summary.state === "starting") && "bg-white/45",
            )}
          />
          <StateLabel summary={summary} />
        </span>
        <span className="absolute inset-x-0 bottom-0 flex min-w-0 items-end gap-2.5 px-4 pb-3 text-white">
          <span className="min-w-0 truncate text-2xl font-semibold tracking-tight">
            {summary.name}
          </span>
          {summary.inbox.length > 0 ? (
            <span
              className={cn(
                "mb-1.5 shrink-0 px-1.5 font-mono text-2xs leading-4 font-semibold text-brand-ink tabular-nums",
                electric ? "bg-brand-lime" : "bg-brand-lilac",
              )}
            >
              {summary.inbox.length}
            </span>
          ) : null}
        </span>
      </span>
      <span className="grid flex-1 content-start p-4">
        {summary.description ? (
          <span className="line-clamp-3 text-sm text-muted-foreground">{summary.description}</span>
        ) : null}
      </span>
      <span className="flex items-center gap-3 border-t py-2 pr-2 pl-4 font-mono text-2xs text-muted-foreground">
        <IntegrationIcon icon={summary.icon} className="size-3.5" />
        <span className="min-w-0 flex-1 truncate">
          {live ? (summary.message ?? summary.version) : summary.version}
        </span>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center border group-hover:text-brand-ink",
            electric
              ? "group-hover:border-brand-lime group-hover:bg-brand-lime"
              : "group-hover:border-brand-lilac group-hover:bg-brand-lilac",
          )}
        >
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </span>
      </span>
    </button>
  );
}

function Integration({
  environmentId,
  summary,
  search,
  go,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly search: IntegrationsSearch;
  readonly go: (next: Pick<IntegrationsSearch, "view" | "item">, replace?: boolean) => void;
}) {
  const gt = useGT();
  // The setup screen stays up through the work it started, so its progress is not cut short.
  if (summary.state !== "ready") {
    return (
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-xl gap-6 px-6 py-10">
          <div className="grid gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {summary.state === "missing"
                ? gt("{name} is not installed", { name: summary.name })
                : summary.state === "starting"
                  ? gt("Starting {name}", { name: summary.name })
                  : summary.state === "failed"
                    ? gt("{name} is not working", { name: summary.name })
                    : gt("Finish setting up {name}", { name: summary.name })}
            </h2>
            <p className="text-sm text-muted-foreground">
              {summary.state === "failed"
                ? (summary.message ?? <T>Its program started and then stopped answering.</T>)
                : summary.state === "setup"
                  ? (summary.message ?? summary.description)
                  : summary.description}
            </p>
          </div>
          {summary.state === "starting" ? (
            <Skeleton className="h-14 w-full" />
          ) : (
            <IntegrationSetup environmentId={environmentId} summary={summary} />
          )}
        </div>
      </div>
    );
  }
  return (
    <ReadyIntegration environmentId={environmentId} summary={summary} search={search} go={go} />
  );
}

// No hover transition: the pointer crosses many rows a second, and a fade trails behind it.
const ROW =
  "w-full cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-left outline-hidden hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent";

const GROUP_HEADING =
  "flex w-full items-center gap-2 px-2.5 pt-5 pb-1.5 text-xs font-medium text-muted-foreground";

function ReadyIntegration({
  environmentId,
  summary,
  search,
  go,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly search: IntegrationsSearch;
  readonly go: (next: Pick<IntegrationsSearch, "view" | "item">, replace?: boolean) => void;
}) {
  const [setupOpen, setSetupOpen] = useState(false);
  const lists = summary.views.filter((view) => view.layout === "list" && !view.inbox);
  const list = lists.find((view) => view.id === search.view) ?? lists[0] ?? null;
  const page = useEnvironmentQuery(
    list === null
      ? null
      : integrationEnvironment.view({
          environmentId,
          input: { integration: summary.id, view: list.id },
        }),
  );
  const items = page.data?.items ?? [];
  const selected = search.item ?? null;
  const viewSearch = list !== null && list.id !== lists[0]?.id ? { view: list.id } : {};
  const select = (item: string | null) =>
    go({ ...viewSearch, ...(item === null ? {} : { item }) }, selected !== null && item !== null);
  const overview = (
    <Overview
      environmentId={environmentId}
      summary={summary}
      heading={page.data?.summary}
      onOpen={select}
    />
  );
  const setup = (
    <Dialog open={setupOpen} onOpenChange={setSetupOpen}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T context="title of a dialog with install and setup options">Setup</T>
          </DialogTitle>
          {summary.message ? <DialogDescription>{summary.message}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          <IntegrationSetup environmentId={environmentId} summary={summary} />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
  const footer = (
    <div className="flex shrink-0 items-center gap-2 border-t py-2 pr-2 pl-4.5 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{summary.message}</span>
      {hasIntegrationSetup(summary) ? (
        <Button size="xs" variant="ghost" onClick={() => setSetupOpen(true)}>
          <SettingsIcon />
          <T context="button: opens install and setup options">Setup</T>
        </Button>
      ) : null}
    </div>
  );

  // An integration with nothing to list is its overview alone.
  if (list === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {overview}
        {footer}
        {setup}
      </div>
    );
  }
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
            onClick={() => select(null)}
            aria-current={selected === null ? "true" : undefined}
            className={cn(ROW, "hidden items-center md:flex")}
          >
            <InboxIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              <T context="navigation: the page's overview of everything in an integration">
                Overview
              </T>
            </span>
            {summary.inbox.length > 0 ? (
              <Badge variant="info" size="sm">
                {summary.inbox.length}
              </Badge>
            ) : null}
          </button>
          {summary.inbox.length > 0 ? (
            <div className="px-2.5 pt-2 md:hidden">
              <Inbox environmentId={environmentId} summary={summary} onOpen={select} />
            </div>
          ) : null}
          {lists.length > 1 ? (
            <div className="flex flex-wrap gap-1 px-1 pt-3">
              {lists.map((view) => (
                <Button
                  key={view.id}
                  size="xs"
                  variant={view.id === list.id ? "secondary" : "ghost"}
                  aria-pressed={view.id === list.id}
                  onClick={() => go(view.id === lists[0]?.id ? {} : { view: view.id })}
                >
                  {view.title}
                </Button>
              ))}
            </div>
          ) : null}
          {page.data === null ? (
            page.error === null ? (
              <div className="grid gap-2 px-2.5 pt-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (
              <p className="px-2.5 py-4 text-sm text-muted-foreground">{page.error}</p>
            )
          ) : items.length === 0 ? (
            <p className="px-2.5 py-4 text-sm text-muted-foreground">
              {page.data.empty ?? <T>Nothing here yet.</T>}
            </p>
          ) : (
            groupIntegrationItems(items).map((group) => (
              <ItemGroup
                key={group.heading ?? ""}
                group={group}
                selected={selected}
                onSelect={select}
              />
            ))
          )}
        </div>
        {footer}
      </div>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", selected ? "flex" : "hidden")}>
        {selected === null ? (
          overview
        ) : (
          <IntegrationItemView
            key={selected}
            environmentId={environmentId}
            summary={summary}
            itemRef={selected}
            listed={items.find((item) => item.ref === selected) ?? null}
            onBack={() => select(null)}
          />
        )}
      </div>
      {setup}
    </div>
  );
}

function ItemGroup({
  group,
  selected,
  onSelect,
}: {
  readonly group: IntegrationItemGroup;
  readonly selected: string | null;
  readonly onSelect: (ref: string) => void;
}) {
  return (
    <section>
      {group.heading === null ? null : (
        <h2 className={GROUP_HEADING}>
          {group.tone ? <StatusDot tone={group.tone} /> : null}
          <span>{group.heading}</span>
          <span className="tabular-nums opacity-70">{group.items.length}</span>
        </h2>
      )}
      <ul className={group.heading === null ? "pt-2" : undefined}>
        {group.items.map((item) => (
          <li key={item.ref}>
            <ItemRow
              item={item}
              selected={item.ref === selected}
              onSelect={() => onSelect(item.opens ?? item.ref)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ItemRow({
  item,
  selected,
  onSelect,
}: {
  readonly item: IntegrationItem;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const loud = item.status?.tone === "active" || item.status?.tone === "attention";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(ROW, "flex items-start")}
    >
      <ItemIcon icon={item.icon} className="mt-0.5" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-sm font-medium">{item.title}</span>
          {item.count ? (
            <Badge variant="info" size="sm">
              {item.count}
            </Badge>
          ) : null}
          {item.at ? (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
              <Since at={item.at} />
            </span>
          ) : null}
        </span>
        {item.subtitle ? (
          <span
            className={cn(
              "text-sm leading-snug",
              loud ? "line-clamp-2 text-foreground/80" : "truncate text-muted-foreground",
            )}
          >
            {item.subtitle}
          </span>
        ) : null}
        <Facts facts={item.facts} className="text-muted-foreground/75" />
      </span>
    </button>
  );
}

/** What the integration is doing at a glance: what wants the person, then its own pages. */
function Overview({
  environmentId,
  summary,
  heading,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  /** The listed view's one-line summary. */
  readonly heading: string | undefined;
  readonly onOpen: (ref: string) => void;
}) {
  const { ask, form, allowed } = useIntegrationAction(environmentId, summary.id);
  const customs = summary.views.filter((view) => view.layout === "custom");
  const buttons = placeIntegrationActions(summary.actions).pageButtons.filter(allowed);
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-(--chat-content-max-width) gap-8 px-6 py-8">
        <div className="flex flex-wrap items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-1">
            <h2 className="text-xl font-semibold tracking-tight tabular-nums">
              {heading ?? summary.name}
            </h2>
            {summary.description ? (
              <p className="text-sm text-muted-foreground">{summary.description}</p>
            ) : null}
          </div>
          {buttons.map((action) => (
            <Button key={action.id} size="sm" variant="outline" onClick={() => void ask(action)}>
              {action.title}
            </Button>
          ))}
          {form}
        </div>
        {summary.inbox.length > 0 ? (
          <Inbox environmentId={environmentId} summary={summary} onOpen={onOpen} />
        ) : null}
        {customs.map((view) => (
          <CustomView
            key={view.id}
            environmentId={environmentId}
            integration={summary.id}
            view={view}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
}

function CustomView({
  environmentId,
  integration,
  view,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly view: IntegrationView;
  readonly onOpen: (ref: string) => void;
}) {
  return (
    <section className="grid gap-3">
      <h2 className="text-sm font-medium">{view.title}</h2>
      <IntegrationFrame
        environmentId={environmentId}
        integration={integration}
        view={view.id}
        title={view.title}
        onOpen={onOpen}
      />
    </section>
  );
}

const NAME_BUTTON =
  "min-w-0 cursor-pointer truncate rounded-sm font-medium underline-offset-2 outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** What wants the person's attention. The one place on the page that asks for it. */
function Inbox({
  environmentId,
  summary,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly onOpen: (ref: string) => void;
}) {
  const { run, allowed } = useIntegrationAction(environmentId, summary.id);
  const inboxes = summary.views.filter((view) => view.inbox);
  const places = placeIntegrationActions(summary.actions);
  const acknowledge = inboxes
    .map((view) => places.acknowledge.get(view.id))
    .find((action): action is IntegrationAction => action !== undefined && allowed(action));
  const canReply = places.reply !== undefined;
  return (
    <section className="grid gap-3">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium">
          {inboxes[0]?.title ?? <T context="heading: things that want attention">For you</T>}
        </h2>
        {acknowledge ? (
          <Button size="xs" variant="ghost" onClick={() => void run(acknowledge)}>
            {acknowledge.title}
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {summary.inbox.map((message) => {
          const open = () => onOpen(message.opens ?? message.ref);
          return (
            <li
              key={message.ref}
              className="grid gap-1.5 rounded-xl border border-info/25 bg-info/6 px-3.5 py-3"
            >
              <div className="flex items-center gap-2 text-sm">
                <ItemIcon icon={message.icon} className="size-3.5" />
                <button type="button" onClick={open} className={NAME_BUTTON}>
                  {message.title}
                </button>
                {message.note ? (
                  <span className="shrink-0 text-xs text-info-foreground">{message.note}</span>
                ) : null}
                {message.at ? (
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                    <Since at={message.at} />
                  </span>
                ) : null}
              </div>
              {(message.body ?? message.subtitle) ? (
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {message.body ?? message.subtitle}
                </p>
              ) : null}
              <div>
                <Button size="xs" variant="outline" onClick={open}>
                  {canReply ? (
                    <T context="button: answer a message">Reply</T>
                  ) : (
                    <T context="button: open an item">Open</T>
                  )}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
