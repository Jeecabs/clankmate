import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IntegrationAction,
  IntegrationItem,
  IntegrationItemDetail,
  IntegrationSummary,
  IntegrationTimelineEntry,
} from "@t3tools/contracts/integration";
import { Link } from "@tanstack/react-router";
import { T, useGT, plural, part } from "gt-react";
import { ArrowLeftIcon, ArrowUpIcon, ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { cn } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { integrationEnvironment } from "../../state/integrations";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import {
  foldIntegrationTimeline,
  initialIntegrationValues,
  integrationValuesReady,
  placeIntegrationActions,
  summarizeIntegrationEvents,
} from "@t3tools/client-runtime/state/integrations-logic";
import { IntegrationFieldControl } from "./IntegrationActionFields";
import {
  BlockButton,
  Facts,
  ItemIcon,
  STEPPED_TAB,
  Since,
  Tag,
  blockButton,
} from "./IntegrationParts";
import { useIntegrationAction } from "./useIntegrationAction";

// The chat's own reading width, so an item reads the same here as a thread does.
const COLUMN = "mx-auto w-full max-w-(--chat-content-max-width)";

export function IntegrationItemView({
  environmentId,
  summary,
  itemRef,
  listed,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly itemRef: string;
  /** The item's row in the list, shown until its detail arrives and whenever it is newer. */
  readonly listed: IntegrationItem | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    integrationEnvironment.item({
      environmentId,
      input: { integration: summary.id, ref: itemRef },
    }),
  );
  const detail = query.data;
  const item = listed ?? detail?.item ?? null;
  const places = placeIntegrationActions(summary.actions, detail?.actions);
  // What this item sent the person and they have not cleared yet.
  const fromItem = summary.inbox.filter((entry) => (entry.opens ?? entry.ref) === itemRef);

  if (item === null) {
    return query.isPending ? (
      <div className="grid gap-3 p-6" role="status" aria-label={gt`Loading`}>
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-24 w-full" />
      </div>
    ) : (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-medium">
          <T>That is gone</T>
        </p>
        <p className="text-sm text-muted-foreground">
          {query.error ?? <T>The integration no longer has it.</T>}
        </p>
        <Button variant="outline" size="sm" onClick={onBack}>
          <T context="button: return to a list">Back to the list</T>
        </Button>
      </div>
    );
  }

  return (
    <>
      <header className="flex shrink-0 flex-wrap items-start gap-x-4 gap-y-3 border-b px-4 py-4 md:px-6">
        <span className="md:hidden">
          <BlockButton
            size="icon"
            variant="quiet"
            aria-label={gt({ context: "button: return to a list" })`Back to the list`}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </BlockButton>
        </span>
        <div className="grid min-w-0 flex-1 basis-80 gap-2">
          <h2 className="flex min-w-0 items-start gap-2.5 text-lg leading-snug font-semibold tracking-tight">
            <ItemIcon icon={item.icon} className="mt-1.5 text-muted-foreground" />
            <span className="line-clamp-2 min-w-0">{item.title}</span>
          </h2>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            {item.status ? <Tag tone={item.status.tone}>{item.status.label}</Tag> : null}
            {item.note ? <Tag>{item.note}</Tag> : null}
            <Facts facts={item.facts} className="text-muted-foreground" />
          </div>
          {item.subtitle ? (
            <p className="line-clamp-2 text-sm text-foreground/80">{item.subtitle}</p>
          ) : null}
        </div>
        <ItemActions
          environmentId={environmentId}
          summary={summary}
          item={item}
          threadId={detail?.item.threadId ?? item.threadId}
          actions={[...places.starters, ...places.itemButtons]}
        />
      </header>
      {/* Reversed so the newest line stays in view as the timeline grows; the auto margin keeps a
          short one under the header instead of stranded above the message box. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <div className="mb-auto px-4 py-6 md:px-6">
          <div className={cn(COLUMN, "grid gap-5")}>
            {detail === null ? (
              query.error === null ? (
                <div className="grid gap-3">
                  <Skeleton className="ml-auto h-9 w-2/3" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{query.error}</p>
              )
            ) : (
              <Timeline detail={detail} />
            )}
            {fromItem.map((message) => (
              <div key={message.ref} className="grid gap-2 border bg-card pb-3">
                <p className="flex items-center gap-2 pr-4 font-mono text-2xs text-muted-foreground">
                  <span
                    className={cn(
                      STEPPED_TAB,
                      "bg-integration py-1.5 pr-7 pl-3 text-xs font-medium text-brand-ink",
                    )}
                  >
                    {message.note ?? (
                      <T context="label on a message the person received">Sent to you</T>
                    )}
                  </span>
                  {message.at ? (
                    <span className="ml-auto tabular-nums">
                      <Since at={message.at} />
                    </span>
                  ) : null}
                </p>
                <p className="px-4 whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {message.body ?? message.subtitle ?? message.title}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
      {places.reply ? (
        <ReplyBox
          key={places.reply.id}
          environmentId={environmentId}
          integration={summary.id}
          action={places.reply}
          item={item}
        />
      ) : null}
    </>
  );
}

function ItemActions({
  environmentId,
  summary,
  item,
  threadId,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly item: IntegrationItem;
  readonly threadId: IntegrationItem["threadId"];
  readonly actions: ReadonlyArray<IntegrationAction>;
}) {
  const gt = useGT();
  const { ask, form, allowed } = useIntegrationAction(environmentId, summary.id);
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();
  const projects = useProjects();
  const [running, setRunning] = useState<string | null>(null);

  const press = async (action: IntegrationAction) => {
    setRunning(action.id);
    const result = await ask(action, { ref: item.ref });
    setRunning(null);
    if (action.kind !== "starter" || !result?.prompt) return;
    // The thread starts on the machine the integration runs on, which is where its item lives.
    const project =
      defaultProjectRef?.environmentId === environmentId
        ? defaultProjectRef
        : projects
            .filter((entry) => entry.environmentId === environmentId)
            .map((entry) => scopeProjectRef(entry.environmentId, entry.id))[0];
    const opened =
      project === undefined
        ? null
        : await handleNewThread(project, { prompt: result.prompt }).then(
            (session) => session,
            () => null,
          );
    if (opened === null) {
      toastManager.add({
        type: "error",
        title: gt`Could not open a thread`,
        description: gt`Add a project on this environment first, then try again.`,
      });
    }
  };

  const shown = actions.filter(allowed);
  if (shown.length === 0 && !threadId) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {shown.map((action) => (
        <BlockButton
          key={action.id}
          // Starting a thread is the one thing here that moves the work on.
          variant={action.kind === "starter" ? "solid" : "line"}
          disabled={running !== null}
          onClick={() => void press(action)}
        >
          {action.title}
        </BlockButton>
      ))}
      {threadId ? (
        <Link
          to="/$environmentId/$threadId"
          params={{ environmentId, threadId }}
          className={blockButton({ variant: "line" })}
        >
          <MessagesSquareIcon />
          <T>Open thread</T>
        </Link>
      ) : null}
      {form}
    </div>
  );
}

function Timeline({ detail }: { readonly detail: IntegrationItemDetail }) {
  const blocks = foldIntegrationTimeline(detail.timeline);
  return (
    <>
      {blocks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Nothing has happened here yet.</T>
        </p>
      ) : (
        blocks.map((block, index) =>
          block.kind === "events" ? (
            <Events
              // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
              key={index}
              events={block.events}
              open={detail.live === true && index === blocks.length - 1}
            />
          ) : (
            // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
            <Message key={index} entry={block.entry} />
          ),
        )
      )}
      {detail.notes?.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </>
  );
}

/**
 * Something said, as a line in a log: who said it and when over the words. The person's own
 * name is a block in the integration's colour, so their side of it stands out down the page.
 */
function Message({ entry }: { readonly entry: IntegrationTimelineEntry }) {
  const mine = entry.side === "end";
  return (
    <div className="grid gap-1.5">
      {entry.author !== undefined || mine || entry.at ? (
        <span className="flex items-center gap-2 font-mono text-2xs text-muted-foreground">
          {mine ? (
            <Tag tone="accent">
              {entry.author ?? <T context="who wrote a message: the person">You</T>}
            </Tag>
          ) : entry.author !== undefined ? (
            <Tag>{entry.author}</Tag>
          ) : null}
          {entry.at ? (
            <span className="shrink-0 tabular-nums">
              <Since at={entry.at} />
            </span>
          ) : null}
        </span>
      ) : null}
      <span className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
        {entry.text}
      </span>
    </div>
  );
}

// How many of a busy item's latest events stay in view without a click.
const LIVE_EVENTS = 5;

/**
 * A run of events as one line that opens into the list, so it never outweighs what was said.
 * While the item is busy its latest few stay in view below that line.
 */
function Events({
  events,
  open,
}: {
  readonly events: ReadonlyArray<IntegrationTimelineEntry>;
  readonly open: boolean;
}) {
  const gt = useGT();
  const folded = open ? events.slice(0, -LIVE_EVENTS) : events;
  const shown = open ? events.slice(-LIVE_EVENTS) : [];
  const labels = summarizeIntegrationEvents(folded);
  return (
    <div className="grid gap-1.5">
      {folded.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center gap-1.5 text-left font-mono text-2xs text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon
              className="-ml-0.5 size-3.5 shrink-0 group-data-panel-open:rotate-90"
              aria-hidden
            />
            <span className="shrink-0 font-medium tabular-nums">
              {open
                ? gt`${plural({ count: folded.length }, { one: part`${{ count: folded.length }} earlier action`, other: part`${{ count: folded.length }} earlier actions` })}`
                : gt`${plural({ count: folded.length }, { one: part`${{ count: folded.length }} action`, other: part`${{ count: folded.length }} actions` })}`}
            </span>
            <span className="min-w-0 truncate tabular-nums">
              {labels.map((entry) => `${entry.label} ${entry.count}`).join(", ")}
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <EventList events={folded} className="mt-1.5" />
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      {shown.length > 0 ? <EventList events={shown} /> : null}
    </div>
  );
}

function EventList({
  events,
  className,
}: {
  readonly events: ReadonlyArray<IntegrationTimelineEntry>;
  readonly className?: string;
}) {
  return (
    <ul className={cn("ml-1 grid gap-1.5 border-l pl-3.5", className)}>
      {events.map((event, index) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only timeline
          key={index}
          className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-2 font-mono text-2xs"
        >
          <span className="truncate text-muted-foreground">{event.label}</span>
          <span className="truncate text-foreground/75">{event.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ReplyBox({
  environmentId,
  integration,
  action,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly integration: string;
  readonly action: IntegrationAction;
  readonly item: IntegrationItem;
}) {
  const gt = useGT();
  const { run, allowed } = useIntegrationAction(environmentId, integration);
  const fields = action.fields ?? [];
  const [draft, setDraft] = useState("");
  const [values, setValues] = useState(() => initialIntegrationValues(fields));
  const [sending, setSending] = useState(false);
  const text = draft.trim();
  const ready = text.length > 0 && integrationValuesReady(fields, values);

  const submit = async () => {
    if (!ready || sending) return;
    setSending(true);
    const result = await run(action, {
      ref: item.ref,
      text,
      ...(fields.length > 0 ? { values } : {}),
    });
    setSending(false);
    if (result !== null) setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  if (!allowed(action)) {
    return (
      <p className="shrink-0 border-t px-4 py-3 text-sm text-muted-foreground md:px-6">
        <T>This connection can read this but is not allowed to reply.</T>
      </p>
    );
  }
  const label = gt({
    context:
      "placeholder of a message box; {action} is a verb such as Message, {name} is who it goes to",
  })`${{ action: action.title }} ${{ name: item.title }}`;
  return (
    <div className="shrink-0 px-4 pb-4 md:px-6">
      <div className={COLUMN}>
        {/* The button's radius is the surface's minus the padding between them. */}
        <div className="flex items-end gap-2 border bg-card p-1.5 pl-3.5 focus-within:border-integration">
          <textarea
            rows={1}
            value={draft}
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={label}
            aria-label={label}
            className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-5 outline-hidden placeholder:text-muted-foreground disabled:opacity-60 sm:text-sm"
          />
          {fields.map((field) => (
            <IntegrationFieldControl
              key={field.name}
              compact
              field={field}
              value={values[field.name] ?? ""}
              onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
            />
          ))}
          <BlockButton
            size="icon"
            variant="solid"
            aria-label={gt({ context: "button: send a message" })`Send`}
            disabled={!ready || sending}
            onClick={() => void submit()}
          >
            <ArrowUpIcon />
          </BlockButton>
        </div>
        {action.hint ? (
          <p className="mt-2 font-mono text-2xs text-muted-foreground">{action.hint}</p>
        ) : null}
      </div>
    </div>
  );
}
