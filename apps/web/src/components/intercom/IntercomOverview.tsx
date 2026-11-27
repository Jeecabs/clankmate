import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, IntercomMessage, IntercomSnapshot } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftRightIcon, ChevronRightIcon, UserIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { intercomEnvironment } from "../../state/intercom";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  INTERCOM_PERSON,
  layoutIntercomMap,
  readIntercomActivity,
  type IntercomConversation,
  type IntercomExchange,
  type IntercomMapNode,
} from "./intercom.logic";
import { KindIcon, Since, StatusDot } from "./IntercomParts";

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

const SHOWN_MESSAGES = 3;

/**
 * Who is talking to whom: a map of the sessions, then each pair's conversation. The map needs a
 * container-query ancestor, and hides when that is too narrow for names to sit beside the ring.
 */
export function IntercomTraffic({
  sessions,
  activity,
  onOpen,
}: {
  readonly sessions: IntercomSnapshot["sessions"];
  readonly activity: IntercomSnapshot["activity"];
  readonly onOpen: (session: string) => void;
}) {
  const { conversations, presence } = readIntercomActivity(activity);
  // The names to light up: one for a hovered party, two for a hovered conversation.
  const [hot, setHot] = useState<ReadonlyArray<string>>([]);
  const nodes = layoutIntercomMap(sessions, conversations);
  return (
    <>
      {conversations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No session has messaged another yet. When one does, the conversation shows up here.</T>
        </p>
      ) : (
        <>
          <section className="hidden gap-3 @xl:grid">
            <h2 className="text-sm font-medium">
              <T context="heading: a map of which agent sessions messaged each other">
                Who is talking to whom
              </T>
            </h2>
            <IntercomMap
              nodes={nodes}
              conversations={conversations}
              hot={hot}
              onHot={setHot}
              onOpen={onOpen}
            />
          </section>
          <section className="grid gap-3">
            <h2 className="text-sm font-medium">
              <T context="heading: messages agents sent each other">Conversations</T>
            </h2>
            <ul className="grid gap-2.5">
              {conversations.map((conversation) => (
                <li
                  key={conversation.id}
                  onPointerEnter={() => setHot(conversation.parties)}
                  onPointerLeave={() => setHot([])}
                >
                  <ConversationCard
                    conversation={conversation}
                    nodes={nodes}
                    lit={isLit(conversation, hot)}
                    onOpen={onOpen}
                  />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {presence.length > 0 ? <Presence events={presence} /> : null}
    </>
  );
}

function isLit(conversation: IntercomConversation, hot: ReadonlyArray<string>): boolean {
  return hot.length === 1
    ? conversation.parties.includes(hot[0]!)
    : hot.length === 2 && hot.every((name) => conversation.parties.includes(name));
}

const LABEL_SIDE = {
  right: "top-1/2 left-6 -translate-y-1/2",
  left: "top-1/2 right-6 -translate-y-1/2 text-right",
  top: "bottom-6 left-1/2 -translate-x-1/2 text-center",
  bottom: "top-6 left-1/2 -translate-x-1/2 text-center",
};

/**
 * Sessions on a ring with a line between each pair that has talked, heavier the more they said.
 */
function IntercomMap({
  nodes,
  conversations,
  hot,
  onHot,
  onOpen,
}: {
  readonly nodes: ReadonlyArray<IntercomMapNode>;
  readonly conversations: ReadonlyArray<IntercomConversation>;
  readonly hot: ReadonlyArray<string>;
  readonly onHot: (names: ReadonlyArray<string>) => void;
  readonly onOpen: (session: string) => void;
}) {
  const gt = useGT();
  const at = (name: string) => nodes.find((node) => node.name === name);
  const lines = conversations.flatMap((conversation) => {
    const a = at(conversation.parties[0]);
    const b = at(conversation.parties[1]);
    return a && b && a !== b ? [{ conversation, a, b }] : [];
  });
  const focused = hot.length > 0;
  const litNames = new Set(
    lines
      .filter((line) => isLit(line.conversation, hot))
      .flatMap((line) => line.conversation.parties),
  );
  for (const name of hot) litNames.add(name);
  return (
    <div
      role="group"
      aria-label={gt("Map of which sessions have messaged each other")}
      className="relative h-80 rounded-2xl border bg-card/40"
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden
      >
        <ellipse
          cx="50"
          cy="50"
          rx="26"
          ry="33"
          fill="none"
          strokeDasharray="1 5"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          className="stroke-muted-foreground/35"
        />
        {lines.map(({ conversation, a, b }, index) => {
          const lit = focused ? isLit(conversation, hot) : index === 0;
          return (
            <path
              key={conversation.id}
              // Bowed toward the middle, so neighbours on the ring still show a line between them.
              d={`M ${a.x} ${a.y} Q ${(a.x + b.x + 100) / 4} ${(a.y + b.y + 100) / 4} ${b.x} ${b.y}`}
              fill="none"
              strokeWidth={1 + Math.min(conversation.messages.length, 6) * 0.5}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className={cn(
                lit ? "stroke-info" : "stroke-muted-foreground/45",
                focused && !lit && "opacity-30",
              )}
            />
          );
        })}
      </svg>
      {nodes.map((node) => {
        const session = node.session;
        const live = session !== undefined;
        const dim = focused ? !litNames.has(node.name) : false;
        const body = (
          <>
            <span
              className={cn(
                "absolute top-0 left-0 flex size-8 -translate-1/2 items-center justify-center rounded-full border bg-background",
                node.session?.status === "working" && "border-success/70",
                node.session?.status === "waiting" && "border-warning/80",
                !live && node.name !== INTERCOM_PERSON && "border-dashed",
              )}
            >
              {node.name === INTERCOM_PERSON ? (
                <UserIcon className="size-4" aria-hidden />
              ) : (
                <KindIcon
                  kind={node.session?.kind ?? "agent"}
                  className={live ? "" : "opacity-50"}
                />
              )}
              {session?.status === "working" || session?.status === "waiting" ? (
                <span className="absolute -right-1.5 -bottom-1.5 rounded-full bg-background">
                  <StatusDot status={session.status} />
                </span>
              ) : null}
            </span>
            <span
              className={cn(
                "absolute block w-max max-w-40 truncate text-xs font-medium",
                LABEL_SIDE[node.side],
                !live && node.name !== INTERCOM_PERSON && "font-normal text-muted-foreground",
              )}
            >
              <PartyLabel name={node.name} />
            </span>
          </>
        );
        const place = { left: `${node.x}%`, top: `${node.y}%` };
        const shared = cn("group absolute size-0", dim && "opacity-35");
        return session !== undefined ? (
          <button
            key={node.name}
            type="button"
            style={place}
            onClick={() => onOpen(session.id)}
            onPointerEnter={() => onHot([node.name])}
            onPointerLeave={() => onHot([])}
            onFocus={() => onHot([node.name])}
            onBlur={() => onHot([])}
            className={cn(
              shared,
              "cursor-pointer outline-hidden *:first:group-hover:bg-accent *:first:group-focus-visible:ring-2 *:first:group-focus-visible:ring-ring *:first:group-focus-visible:ring-inset *:last:group-hover:underline *:last:underline-offset-2",
            )}
          >
            {body}
          </button>
        ) : (
          <span
            key={node.name}
            style={place}
            onPointerEnter={() => onHot([node.name])}
            onPointerLeave={() => onHot([])}
            className={shared}
          >
            {body}
          </span>
        );
      })}
    </div>
  );
}

function PartyLabel({ name }: { readonly name: string }) {
  const gt = useGT();
  return name === INTERCOM_PERSON ? gt("You", { $context: "the person using the app" }) : name;
}

function ConversationCard({
  conversation,
  nodes,
  lit,
  onOpen,
}: {
  readonly conversation: IntercomConversation;
  readonly nodes: ReadonlyArray<IntercomMapNode>;
  readonly lit: boolean;
  readonly onOpen: (session: string) => void;
}) {
  const gt = useGT();
  const sessionOf = (name: string) => nodes.find((node) => node.name === name)?.session;
  const earlier = conversation.messages.slice(0, -SHOWN_MESSAGES);
  const recent = conversation.messages.slice(-SHOWN_MESSAGES);
  const party = (name: string) => {
    const session = sessionOf(name);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        {name === INTERCOM_PERSON ? (
          <UserIcon className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <KindIcon kind={session?.kind ?? "agent"} className="size-3.5" />
        )}
        {session === undefined ? (
          <span className="min-w-0 truncate font-medium">
            <PartyLabel name={name} />
          </span>
        ) : (
          <button type="button" onClick={() => onOpen(session.id)} className={NAME_BUTTON}>
            {name}
          </button>
        )}
      </span>
    );
  };
  return (
    <article className={cn("grid gap-2.5 rounded-xl border px-4 py-3", lit && "border-info/50")}>
      <header className="flex min-w-0 items-center gap-2 text-sm">
        {party(conversation.parties[0])}
        <ArrowLeftRightIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-label={gt("and", { $context: "joins the two parties of a conversation" })}
        />
        {party(conversation.parties[1])}
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">
          {gt("{count, plural, one {{count} message} other {{count} messages}}", {
            count: conversation.messages.length,
          })}
        </span>
      </header>
      {earlier.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger className={FOLD_TRIGGER}>
            <ChevronRightIcon
              className="-ml-0.5 size-3 shrink-0 group-data-panel-open:rotate-90"
              aria-hidden
            />
            {gt("{count, plural, one {{count} earlier message} other {{count} earlier messages}}", {
              count: earlier.length,
            })}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <MessageList messages={earlier} className="pt-2.5" />
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      <MessageList messages={recent} />
    </article>
  );
}

const FOLD_TRIGGER =
  "group flex w-full items-center gap-1.5 rounded-sm text-left text-xs text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function MessageList({
  messages,
  className,
}: {
  readonly messages: ReadonlyArray<IntercomExchange>;
  readonly className?: string;
}) {
  return (
    <ol className={cn("grid gap-2.5", className)}>
      {messages.map((message, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- log lines repeat and only ever append
        <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
          <p className="line-clamp-2 break-words text-sm leading-relaxed text-foreground/80">
            <span className="mr-1.5 font-medium text-foreground">
              <PartyLabel name={message.from} />
            </span>
            {message.text}
          </p>
          <span className="text-xs text-muted-foreground tabular-nums">
            <Since at={message.at} />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Sessions joining, leaving and renaming: worth finding, never worth reading in passing. */
function Presence({
  events,
}: {
  readonly events: ReadonlyArray<{ readonly at: number; readonly text: string }>;
}) {
  const gt = useGT();
  return (
    <Collapsible>
      <CollapsibleTrigger className={FOLD_TRIGGER}>
        <ChevronRightIcon
          className="-ml-0.5 size-3 shrink-0 group-data-panel-open:rotate-90"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">
          {gt(
            "{count, plural, one {{count} session joined or left} other {{count} sessions joined or left}}",
            { count: events.length },
          )}
        </span>
        <span className="shrink-0 tabular-nums">
          <Since at={events.at(-1)!.at} />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="ml-1 grid gap-1 border-l pt-2 pl-3.5 text-xs text-muted-foreground">
          {events.toReversed().map((event, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- log lines repeat and only ever append
            <li key={events.length - index} className="flex gap-2">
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
