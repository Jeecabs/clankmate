import { T } from "gt-react";
import { BotIcon, GitBranchIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { ClaudeAI, OpenAI } from "../Icons";
import { RelativeTime } from "../RelativeTime";
import { intercomStatusTone, intercomTimestamp } from "./intercom.logic";

export function KindIcon({
  kind,
  className,
}: {
  readonly kind: string;
  readonly className?: string;
}) {
  const Icon = kind === "claude" ? ClaudeAI : kind === "codex" ? OpenAI : BotIcon;
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/** Filled and pulsing while working, filled while waiting on the person, hollow when quiet. */
export function StatusDot({ status }: { readonly status: string }) {
  const tone = intercomStatusTone(status);
  return (
    <span aria-hidden className="relative flex size-3 shrink-0 items-center justify-center">
      {tone === "active" ? (
        <span className="absolute inline-flex size-full rounded-full bg-success/50 motion-safe:animate-status-ping" />
      ) : null}
      <span
        className={cn(
          "relative size-2 rounded-full",
          tone === "active" && "bg-success",
          tone === "attention" && "bg-warning",
          tone === "idle" && "border border-muted-foreground/70",
          tone === "off" && "bg-muted-foreground/30",
        )}
      />
    </span>
  );
}

export function StatusLabel({ status }: { readonly status: string }) {
  if (status === "working") return <T context="agent session status">Working</T>;
  if (status === "waiting") return <T context="agent session status">Waiting for you</T>;
  if (status === "idle") return <T context="agent session status">Idle</T>;
  if (status === "offline") return <T context="agent session status">Offline</T>;
  return status;
}

export function Since({ at }: { readonly at: number }) {
  const timestamp = intercomTimestamp(at);
  return timestamp === null ? null : <RelativeTime timestamp={timestamp} />;
}

/** Where a session runs: its folder, and its branch when it has one. */
export function Whereabouts({
  cwd,
  branch,
  className,
}: {
  readonly cwd: string;
  readonly branch?: string | undefined;
  readonly className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5 text-xs", className)}>
      <span className="min-w-0 truncate font-mono">{cwd}</span>
      {branch ? (
        <span className="flex min-w-0 shrink items-center gap-1">
          <GitBranchIcon className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{branch}</span>
        </span>
      ) : null}
    </span>
  );
}
