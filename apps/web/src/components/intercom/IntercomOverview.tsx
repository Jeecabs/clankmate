import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, IntercomMessage, IntercomSnapshot } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { intercomEnvironment } from "../../state/intercom";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { foldIntercomActivity, type IntercomFeedItem } from "./intercom.logic";
import { KindIcon, Since } from "./IntercomParts";

const NAME_BUTTON =
  "min-w-0 cursor-pointer truncate rounded-sm font-medium underline-offset-2 outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Messages agents sent to the person. The one place on the page that asks for attention. */
export function IntercomInbox({
  environmentId,
  inbox,
  kindOf,
  onOpen,
  className,
}: {
  readonly environmentId: EnvironmentId;
  readonly inbox: ReadonlyArray<IntercomMessage>;
  readonly kindOf: (sessionId: string) => string;
  readonly onOpen: (session: string) => void;
  readonly className?: string;
}) {
  const canOperate = useAtomValue(intercomEnvironment.markRead.permissionAtom(environmentId));
  const markRead = useAtomCommand(intercomEnvironment.markRead, "mark intercom messages read");
  return (
    <section className={cn("grid gap-3", className)}>
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium">
          <T>Messages for you</T>
        </h2>
        {canOperate ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void markRead({ environmentId, input: {} })}
          >
            <T>Mark all read</T>
          </Button>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {inbox.map((message) => (
          <li
            key={message.id}
            className="grid gap-1.5 rounded-xl border border-info/25 bg-info/6 px-3.5 py-3"
          >
            <div className="flex items-center gap-2 text-sm">
              <KindIcon kind={kindOf(message.fromId)} className="size-3.5" />
              <button type="button" onClick={() => onOpen(message.fromId)} className={NAME_BUTTON}>
                {message.fromName}
              </button>
              {message.kind === "ask" ? (
                <span className="shrink-0 text-xs text-info-foreground">
                  <T context="a message that expects an answer">asked you</T>
                </span>
              ) : null}
              <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                <Since at={message.at} />
              </span>
            </div>
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
              {message.text}
            </p>
            <div>
              <Button size="xs" variant="outline" onClick={() => onOpen(message.fromId)}>
                <T context="button: answer a message">Reply</T>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the sessions said to each other, newest first, with comings and goings kept quiet. */
export function IntercomFeed({
  activity,
  idOf,
  onOpen,
}: {
  readonly activity: IntercomSnapshot["activity"];
  /** The id of the live session with that name, when there is one to open. */
  readonly idOf: (name: string) => string | undefined;
  readonly onOpen: (session: string) => void;
}) {
  const items = foldIntercomActivity(activity).toReversed();
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>
          Nothing has happened yet. When one session messages another, the conversation shows up
          here.
        </T>
      </p>
    );
  }
  return (
    <section className="grid gap-3">
      <h2 className="text-sm font-medium">
        <T context="heading: messages agents sent each other">Between agents</T>
      </h2>
      <ol className="grid gap-1">
        {items.map((item, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- log lines repeat; counted from the oldest so keys hold as lines arrive
          <li key={items.length - index}>
            {item.kind === "message" ? (
              <FeedMessage item={item} idOf={idOf} onOpen={onOpen} />
            ) : (
              <FeedPresence item={item} />
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function FeedName({
  name,
  idOf,
  onOpen,
  muted,
}: {
  readonly name: string;
  readonly idOf: (name: string) => string | undefined;
  readonly onOpen: (session: string) => void;
  readonly muted?: boolean;
}) {
  const gt = useGT();
  const label = name === "user" ? gt("You", { $context: "the person using the app" }) : name;
  const id = idOf(name);
  const tone = muted ? "font-normal text-muted-foreground" : "";
  return id === undefined ? (
    <span className={cn("min-w-0 truncate font-medium", tone)}>{label}</span>
  ) : (
    <button type="button" onClick={() => onOpen(id)} className={cn(NAME_BUTTON, tone)}>
      {label}
    </button>
  );
}

function FeedMessage({
  item,
  idOf,
  onOpen,
}: {
  readonly item: Extract<IntercomFeedItem, { kind: "message" }>;
  readonly idOf: (name: string) => string | undefined;
  readonly onOpen: (session: string) => void;
}) {
  return (
    <div className="grid gap-1 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <FeedName name={item.from} idOf={idOf} onOpen={onOpen} />
        <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" aria-label="to" />
        <FeedName name={item.to} idOf={idOf} onOpen={onOpen} muted />
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">
          <Since at={item.at} />
        </span>
      </div>
      <p className="break-words text-sm leading-relaxed text-foreground/85">{item.text}</p>
    </div>
  );
}

function FeedPresence({
  item,
}: {
  readonly item: Extract<IntercomFeedItem, { kind: "presence" }>;
}) {
  const gt = useGT();
  const latest = item.events.at(-1)!;
  if (item.events.length === 1) {
    return (
      <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{latest.text}</span>
        <span className="shrink-0 tabular-nums">
          <Since at={latest.at} />
        </span>
      </div>
    );
  }
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-sm py-1 text-left text-xs text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          className="-ml-0.5 size-3 shrink-0 group-data-panel-open:rotate-90"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">
          {gt(
            "{count, plural, one {{latest}, and {count} more change} other {{latest}, and {count} more changes}}",
            { count: item.events.length - 1, latest: latest.text },
          )}
        </span>
        <span className="shrink-0 tabular-nums">
          <Since at={latest.at} />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="ml-1 grid gap-1 border-l py-1 pl-3.5 text-xs text-muted-foreground">
          {item.events.toReversed().map((event, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- log lines repeat and only ever append
            <li key={item.events.length - index} className="flex gap-2">
              <span className="min-w-0 flex-1 truncate">{event.text}</span>
              <span className="shrink-0 tabular-nums">
                <Since at={event.at} />
              </span>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}
