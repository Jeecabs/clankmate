import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  IntercomError,
  type EnvironmentId,
  type IntercomMessage,
  type IntercomSession,
  type IntercomSessionDetail,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  MessagesSquareIcon,
  RadioTowerIcon,
} from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { cn } from "../../lib/utils";
import { intercomEnvironment } from "../../state/intercom";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import {
  describeIntercomAction,
  foldIntercomTranscript,
  summarizeIntercomActions,
  type IntercomAction,
} from "./intercom.logic";
import { KindIcon, Since, StatusDot, StatusLabel, Whereabouts } from "./IntercomParts";

const isIntercomError = Schema.is(IntercomError);

// The chat's own reading width, so a session reads the same here as in its thread.
const COLUMN = "mx-auto w-full max-w-(--chat-content-max-width)";

export function IntercomSessionView({
  environmentId,
  sessionId,
  listed,
  fromSession,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  /** The session's row in the list, shown until its detail arrives and whenever it is newer. */
  readonly listed: IntercomSession | null;
  /** Unread messages this session sent the person. */
  readonly fromSession: ReadonlyArray<IntercomMessage>;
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
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-medium">
          <T>That session is gone</T>
        </p>
        <p className="text-sm text-muted-foreground">
          <T>It closed, or the broker has forgotten it.</T>
        </p>
        <Button variant="outline" size="sm" onClick={onBack}>
          <T>Back to sessions</T>
        </Button>
      </div>
    );
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-3 border-b px-4 py-3 md:px-6">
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
          <div className="flex min-w-0 items-center gap-2.5">
            <KindIcon kind={session.kind} />
            <h2 className="min-w-0 truncate text-base font-semibold tracking-tight">
              {session.name}
            </h2>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <StatusDot status={session.status} />
              <StatusLabel status={session.status} />
            </span>
          </div>
          <Whereabouts
            cwd={session.cwd}
            branch={session.branch}
            className="text-muted-foreground"
          />
          {session.doing ? (
            <p className="line-clamp-2 pt-1 text-sm text-foreground/80">{session.doing}</p>
          ) : null}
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
      {/* Reversed so the newest line stays in view as the transcript grows; the auto margin keeps a
          short one under the header instead of stranded above the composer. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <div className="mb-auto px-4 py-6 md:px-6">
          <div className={cn(COLUMN, "grid gap-5")}>
            {detail === null ? (
              <div className="grid gap-3">
                <Skeleton className="ml-auto h-9 w-2/3" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : (
              <Conversation detail={detail} live={session.status === "working"} />
            )}
            {fromSession.map((message) => (
              <div
                key={message.id}
                className="grid gap-1.5 rounded-xl border border-info/25 bg-info/6 px-3.5 py-3"
              >
                <p className="flex items-center gap-2 text-xs text-info-foreground">
                  <span className="flex-1">
                    {message.kind === "ask" ? <T>Asked you</T> : <T>Sent to you</T>}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    <Since at={message.at} />
                  </span>
                </p>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {message.text}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Composer environmentId={environmentId} session={session} />
    </>
  );
}

function Conversation({
  detail,
  live,
}: {
  readonly detail: IntercomSessionDetail;
  /** The session is mid-turn, so its latest actions are worth showing without a click. */
  readonly live: boolean;
}) {
  const gt = useGT();
  const blocks = foldIntercomTranscript(detail.transcript);
  if (blocks.length === 0) {
    const recent = detail.recent.map((entry) => describeIntercomAction(entry.text));
    return recent.length > 0 ? (
      <Actions actions={recent} open />
    ) : (
      <p className="text-sm text-muted-foreground">
        <T>This session has not done anything yet.</T>
      </p>
    );
  }
  return (
    <>
      {blocks.map((block, index) =>
        block.kind === "actions" ? (
          // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
          <Actions key={index} actions={block.actions} open={live && index === blocks.length - 1} />
        ) : block.kind === "prompt" ? (
          <div
            // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
            key={index}
            className="ml-auto max-h-64 max-w-[85%] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-secondary px-3.5 py-2 text-sm leading-relaxed"
          >
            {block.text}
          </div>
        ) : block.kind === "intercom" ? (
          <div
            // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
            key={index}
            className={cn(
              "grid max-w-[85%] gap-1 rounded-2xl border px-3.5 py-2 text-sm leading-relaxed",
              block.from === undefined ? "ml-auto bg-secondary" : "mr-auto",
            )}
          >
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <RadioTowerIcon className="size-3 shrink-0" aria-hidden />
              {block.from === undefined ? (
                <T>You, over the intercom</T>
              ) : (
                gt("{name}, over the intercom", { name: block.from })
              )}
            </span>
            <span className="break-words">{block.text}</span>
          </div>
        ) : (
          <p
            // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
            key={index}
            className="whitespace-pre-wrap break-words text-sm leading-relaxed"
          >
            {block.text}
          </p>
        ),
      )}
      {detail.transcriptError ? (
        <p className="text-xs text-muted-foreground">{detail.transcriptError}</p>
      ) : null}
      {detail.unread > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt(
            "{count, plural, one {{count} intercom message is waiting for this session.} other {{count} intercom messages are waiting for this session.}}",
            { count: detail.unread },
          )}
        </p>
      ) : null}
    </>
  );
}

// How many of a working session's latest actions stay in view without a click.
const LIVE_ACTIONS = 5;

/**
 * A run of tool calls as one line that opens into the list, so it never outweighs what was said.
 * While the session is mid-turn its latest few stay in view below that line.
 */
function Actions({
  actions,
  open,
}: {
  readonly actions: ReadonlyArray<IntercomAction>;
  readonly open: boolean;
}) {
  const gt = useGT();
  const folded = open ? actions.slice(0, -LIVE_ACTIONS) : actions;
  const shown = open ? actions.slice(-LIVE_ACTIONS) : [];
  const tools = summarizeIntercomActions(folded).filter((entry) => entry.tool.length > 0);
  return (
    <div className="grid gap-1.5">
      {folded.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-sm text-left text-xs text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon
              className="-ml-0.5 size-3.5 shrink-0 group-data-panel-open:rotate-90"
              aria-hidden
            />
            <span className="shrink-0 font-medium tabular-nums">
              {open
                ? gt(
                    "{count, plural, one {{count} earlier action} other {{count} earlier actions}}",
                    { count: folded.length },
                  )
                : gt("{count, plural, one {{count} action} other {{count} actions}}", {
                    count: folded.length,
                  })}
            </span>
            <span className="min-w-0 truncate tabular-nums">
              {tools.map((entry) => `${entry.tool} ${entry.count}`).join(", ")}
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ActionList actions={folded} className="mt-1.5" />
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      {shown.length > 0 ? <ActionList actions={shown} /> : null}
    </div>
  );
}

function ActionList({
  actions,
  className,
}: {
  readonly actions: ReadonlyArray<IntercomAction>;
  readonly className?: string;
}) {
  return (
    <ul className={cn("ml-1 grid gap-1.5 border-l pl-3.5", className)}>
      {actions.map((action, index) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- a tail of an append-only transcript
          key={index}
          className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-2 text-xs"
        >
          <span className="truncate text-muted-foreground">{action.tool}</span>
          <span className="truncate font-mono text-foreground/75">{action.detail}</span>
        </li>
      ))}
    </ul>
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
      <p className="shrink-0 border-t px-4 py-3 text-sm text-muted-foreground md:px-6">
        <T>This connection can read sessions but is not allowed to message them.</T>
      </p>
    );
  }
  const label = gt("Message {name}", { name: session.name });
  return (
    <div className="shrink-0 px-4 pb-4 md:px-6">
      <div className={COLUMN}>
        {/* The button's radius is the surface's minus the padding between them. */}
        <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 pl-3.5 shadow-composer focus-within:border-ring/70 dark:shadow-composer-dark">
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
          <Button
            size="icon-sm"
            aria-label={gt("Send", { $context: "button: send a message" })}
            disabled={text.length === 0 || sending}
            onClick={() => void submit()}
          >
            <ArrowUpIcon />
          </Button>
        </div>
        <p className="mt-2 px-3.5 text-xs text-muted-foreground">
          {session.status === "offline" ? (
            <T>This session is offline. It reads the message when it comes back.</T>
          ) : session.status === "working" ? (
            <T>It is working, so it reads this as soon as it can and answers in its own thread.</T>
          ) : (
            <T>Sending wakes this session and starts a turn. It answers in its own thread.</T>
          )}
        </p>
      </div>
    </div>
  );
}
