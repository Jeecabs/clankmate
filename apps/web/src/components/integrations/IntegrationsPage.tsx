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
  PlugIcon,
  PlusIcon,
  SettingsIcon,
} from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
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
import {
  BlockButton,
  Facts,
  IntegrationIcon,
  ItemIcon,
  Since,
  STEPPED_TAB,
  Tag,
} from "./IntegrationParts";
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
  "flex w-full cursor-pointer items-start px-4 py-2.5 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent";

const SECTION_HEADING = "flex items-center gap-2 font-mono text-xs text-muted-foreground";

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
  const inboxTitle = summary.views.find((view) => view.inbox)?.title;
  const overview = <Overview environmentId={environmentId} summary={summary} onOpen={select} />;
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
  // The page at a glance, on the integration's own art: how much is waiting, how much the open
  // list holds, and the integration's one line about each.
  const band = (
    <div className="relative shrink-0 overflow-hidden border-b bg-brand-ink text-white">
      {/* Kept to one end at close to the gallery's pixel size, and sunk into the ink beside it. */}
      <span aria-hidden className="absolute inset-y-0 right-0 hidden w-xl sm:block">
        <IntegrationArt id={summary.id} icon={summary.icon} />
        <span className="absolute inset-0 bg-linear-to-r from-brand-ink via-brand-ink/40 to-transparent" />
      </span>
      <div className="relative flex flex-wrap items-end gap-x-7 gap-y-2 px-5 py-3.5">
        <button
          type="button"
          onClick={() => select(null)}
          aria-current={selected === null ? "true" : undefined}
          className="grid cursor-pointer gap-1 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset"
        >
          <span
            className={cn(
              "text-3xl leading-none font-semibold tracking-tight tabular-nums",
              summary.inbox.length > 0 ? "text-integration" : "text-white/45",
            )}
          >
            {summary.inbox.length}
          </span>
          <span className="font-mono text-2xs text-white/70">
            {inboxTitle ?? <T context="heading: things that want attention">For you</T>}
          </span>
        </button>
        {list === null ? null : (
          <span className="grid gap-1">
            <span className="text-3xl leading-none font-semibold tracking-tight tabular-nums">
              {page.data === null ? "–" : items.length}
            </span>
            <span className="font-mono text-2xs text-white/70">{list.title}</span>
          </span>
        )}
        <span className="grid min-w-0 flex-1 gap-1 pb-px">
          {page.data?.summary ? (
            <span className="truncate font-mono text-xs">{page.data.summary}</span>
          ) : null}
          {summary.message ? (
            <span className="truncate font-mono text-2xs text-white/60">{summary.message}</span>
          ) : null}
        </span>
        {hasIntegrationSetup(summary) ? (
          <BlockButton
            size="small"
            className="border-white/30 bg-brand-ink/60 text-white hover:border-white"
            onClick={() => setSetupOpen(true)}
          >
            <SettingsIcon />
            <T context="button: opens install and setup options">Setup</T>
          </BlockButton>
        ) : null}
      </div>
    </div>
  );
  const accent =
    integrationRamp(summary.id, summary.icon) === "electric"
      ? "var(--color-brand-lime)"
      : "var(--color-brand-lilac)";
  const frame = (children: ReactNode) => (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{ "--integration-accent": accent } as CSSProperties}
    >
      {band}
      {children}
      {setup}
    </div>
  );

  // An integration with nothing to list is its overview alone.
  if (list === null) return frame(overview);
  return frame(
    <div className="flex min-h-0 flex-1">
      <div
        className={cn(
          "min-h-0 w-full shrink-0 flex-col md:flex md:w-96 md:border-e",
          selected === null ? "flex" : "hidden",
        )}
      >
        {lists.length > 1 ? (
          <div className="flex shrink-0 flex-wrap border-b">
            {lists.map((view) => (
              <button
                key={view.id}
                type="button"
                aria-pressed={view.id === list.id}
                onClick={() => go(view.id === lists[0]?.id ? {} : { view: view.id })}
                className={cn(
                  "-mb-px flex-1 shrink-0 cursor-pointer border-b-2 px-3 py-2.5 font-mono text-xs whitespace-nowrap outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  view.id === list.id
                    ? "border-integration text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {view.title}
              </button>
            ))}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          {summary.inbox.length > 0 ? (
            <div className="border-b p-4 md:hidden">
              <Inbox environmentId={environmentId} summary={summary} onOpen={select} />
            </div>
          ) : null}
          {page.data === null ? (
            page.error === null ? (
              <div className="grid gap-2 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">{page.error}</p>
            )
          ) : items.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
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
    </div>,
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
        <h2 className="flex items-center gap-2 px-4 pt-5 pb-1.5 font-mono text-2xs text-muted-foreground">
          {group.tone ? (
            <Tag tone={group.tone}>{group.heading}</Tag>
          ) : (
            <span className="text-foreground">{group.heading}</span>
          )}
          <span className="tabular-nums">{group.items.length}</span>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </h2>
      )}
      <ul>
        {group.items.map((item) => (
          <li key={item.ref}>
            <ItemRow
              item={item}
              heading={group.heading}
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
  heading,
  selected,
  onSelect,
}: {
  readonly item: IntegrationItem;
  /** The group the row sits under, which a status of the same words would only repeat. */
  readonly heading: string | null;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const loud = item.status?.tone === "active" || item.status?.tone === "attention";
  // Status is said in words and weight: what is quiet or gone is set lighter, nothing is drawn on.
  const quiet = item.status?.tone === "idle" || item.status?.tone === "off";
  const status = item.status && item.status.label !== heading ? item.status : undefined;
  const facts = item.facts ?? [];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={ROW}
    >
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <ItemIcon icon={item.icon} className="size-3.5 text-muted-foreground" />
          <span
            className={cn(
              "min-w-0 truncate text-sm",
              quiet ? "text-foreground/70" : "font-semibold",
            )}
          >
            {item.title}
          </span>
          {item.count ? <Tag tone="accent">{item.count}</Tag> : null}
          {item.at ? (
            <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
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
        {status || item.note || facts.length > 0 ? (
          <span className="flex min-w-0 items-center gap-2 pt-0.5">
            {status ? <Tag tone={status.tone}>{status.label}</Tag> : null}
            {item.note ? <Tag>{item.note}</Tag> : null}
            <Facts facts={item.facts} className="text-muted-foreground" />
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** What the integration wants from the person, then its own pages. */
function Overview({
  environmentId,
  summary,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly onOpen: (ref: string) => void;
}) {
  const { ask, form, allowed } = useIntegrationAction(environmentId, summary.id);
  const customs = summary.views.filter((view) => view.layout === "custom");
  const buttons = placeIntegrationActions(summary.actions).pageButtons.filter(allowed);
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-(--chat-content-max-width) gap-8 px-6 py-6">
        {buttons.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {buttons.map((action) => (
              <BlockButton key={action.id} onClick={() => void ask(action)}>
                {action.title}
              </BlockButton>
            ))}
            {form}
          </div>
        ) : null}
        {summary.inbox.length > 0 ? (
          <Inbox environmentId={environmentId} summary={summary} onOpen={onOpen} />
        ) : (
          <div className="grid gap-1.5 border border-dashed px-4 py-3.5">
            <p className="font-mono text-xs">
              <T>Nothing is waiting for you.</T>
            </p>
            {summary.description ? (
              <p className="text-sm text-muted-foreground">{summary.description}</p>
            ) : null}
          </div>
        )}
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
      <h2 className={SECTION_HEADING}>
        <span className="text-foreground">{view.title}</span>
        <span aria-hidden className="h-px flex-1 bg-border" />
      </h2>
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

// Who a message is from, as a tab in the integration's colour cut into the block's corner.
const NAME_TAB =
  "flex min-w-0 cursor-pointer items-center gap-2 bg-integration py-1.5 pr-7 pl-3 font-mono text-xs font-medium text-brand-ink outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-ink";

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
      <div className={SECTION_HEADING}>
        <h2 className="text-foreground">
          {inboxes[0]?.title ?? <T context="heading: things that want attention">For you</T>}
        </h2>
        <Tag tone="accent">{summary.inbox.length}</Tag>
        <span aria-hidden className="h-px flex-1 bg-border" />
        {acknowledge ? (
          <BlockButton size="small" variant="quiet" onClick={() => void run(acknowledge)}>
            {acknowledge.title}
          </BlockButton>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {summary.inbox.map((message) => {
          const open = () => onOpen(message.opens ?? message.ref);
          return (
            <li key={message.ref} className="grid gap-2.5 border bg-card pb-3">
              <div className="flex min-w-0 items-center gap-2.5 pr-4">
                <button type="button" onClick={open} className={cn(NAME_TAB, STEPPED_TAB)}>
                  <ItemIcon icon={message.icon} className="size-3.5" />
                  <span className="min-w-0 truncate">{message.title}</span>
                </button>
                {message.note ? <Tag>{message.note}</Tag> : null}
                {message.at ? (
                  <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                    <Since at={message.at} />
                  </span>
                ) : null}
              </div>
              {(message.body ?? message.subtitle) ? (
                <p className="max-h-48 overflow-y-auto px-4 whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {message.body ?? message.subtitle}
                </p>
              ) : null}
              <div className="px-4">
                <BlockButton size="small" onClick={open}>
                  {canReply ? (
                    <T context="button: answer a message">Reply</T>
                  ) : (
                    <T context="button: open an item">Open</T>
                  )}
                </BlockButton>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
