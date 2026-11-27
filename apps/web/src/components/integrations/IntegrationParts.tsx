import type { IntegrationItem, IntegrationItemFact, IntegrationTone } from "@t3tools/contracts";
import {
  BotIcon,
  BoxIcon,
  CircleDotIcon,
  ClockIcon,
  FolderIcon,
  GitBranchIcon,
  LinkIcon,
  MessageSquareIcon,
  PlugIcon,
  RadioTowerIcon,
  TriangleAlertIcon,
  UserIcon,
} from "lucide-react";

import { createElement, type ComponentProps, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { ClaudeAI, OpenAI } from "../Icons";
import { RelativeTime } from "../RelativeTime";
import { integrationTimestamp } from "@t3tools/client-runtime/state/integrations-logic";

// Integrations name icons in words; a name this build does not know draws the generic mark.
const ITEM_ICONS = {
  claude: ClaudeAI,
  codex: OpenAI,
  person: UserIcon,
  bot: BotIcon,
  issue: CircleDotIcon,
  message: MessageSquareIcon,
  alert: TriangleAlertIcon,
} as const;

const INTEGRATION_ICONS = {
  radio: RadioTowerIcon,
  issue: CircleDotIcon,
  message: MessageSquareIcon,
  alert: TriangleAlertIcon,
} as const;

const FACT_ICONS = {
  folder: FolderIcon,
  branch: GitBranchIcon,
  link: LinkIcon,
  person: UserIcon,
  clock: ClockIcon,
} as const;

const pick = <T,>(icons: Record<string, T>, name: string | undefined, fallback: T): T =>
  name !== undefined && Object.hasOwn(icons, name) ? icons[name]! : fallback;

export function ItemIcon({
  icon,
  className,
}: {
  readonly icon: string | undefined;
  readonly className?: string;
}) {
  return createElement(pick(ITEM_ICONS, icon, BoxIcon), {
    className: cn("size-4 shrink-0", className),
    "aria-hidden": true,
  });
}

export function IntegrationIcon({
  icon,
  className,
}: {
  readonly icon: string | undefined;
  readonly className?: string;
}) {
  return createElement(pick(INTEGRATION_ICONS, icon, PlugIcon), {
    className: cn("size-4 shrink-0", className),
    "aria-hidden": true,
  });
}

// What a tone looks like wherever it shows: the integration's own bright colour while busy,
// the warning colour when it wants the person, and outlines when it is quiet or gone.
const TONE_FILL: Record<IntegrationTone, string> = {
  active: "bg-integration",
  attention: "bg-warning",
  idle: "bg-muted-foreground/40",
  off: "bg-muted-foreground/20",
};

/** A status as a bar down an item's edge, so a list can be read by colour alone. */
export function ToneBar({ tone }: { readonly tone: IntegrationTone | undefined }) {
  return (
    <span
      aria-hidden
      className={cn("absolute inset-y-0 left-0 w-0.75", tone ? TONE_FILL[tone] : "bg-transparent")}
    />
  );
}

/** A square mark of a tone, for headings and anywhere a bar has no edge to sit on. */
export function ToneMark({ tone }: { readonly tone: IntegrationTone }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0", TONE_FILL[tone])} />;
}

/**
 * A few words in a square block: a status, a kind, a count. A tone fills it; without one it is
 * an outline.
 */
export function Tag({
  tone,
  children,
  className,
}: {
  readonly tone?: IntegrationTone | "accent" | undefined;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-4.5 max-w-full shrink-0 items-center px-1.5 font-mono text-2xs leading-none tabular-nums",
        (tone === "active" || tone === "accent") && "bg-integration text-brand-ink",
        tone === "attention" && "bg-warning text-brand-ink",
        (tone === "idle" || tone === undefined) && "border text-muted-foreground",
        tone === "off" && "border border-dashed text-muted-foreground/70",
        className,
      )}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}

const BLOCK_BUTTON =
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border font-mono text-xs outline-hidden transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-3.5";

type BlockButtonLook = {
  readonly variant?: "solid" | "line" | "quiet" | "danger" | undefined;
  readonly size?: "default" | "small" | "icon" | undefined;
};

/** The classes of a `BlockButton`, for a link that should look like one. */
export function blockButton({ variant = "line", size = "default" }: BlockButtonLook = {}): string {
  return cn(
    BLOCK_BUTTON,
    size === "default" && "h-8 px-3",
    size === "small" && "h-6 px-2 text-2xs",
    size === "icon" && "size-8",
    variant === "solid" &&
      "border-integration bg-integration text-brand-ink hover:border-foreground",
    variant === "line" && "bg-card hover:border-foreground",
    variant === "quiet" &&
      "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
    variant === "danger" && "border-destructive/50 text-destructive hover:border-destructive",
  );
}

/**
 * The integration pages' own button: square and set in the code face, like the art beside it.
 * `solid` is the one thing to do next, `line` everything else, `quiet` what can be ignored.
 */
export function BlockButton({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & BlockButtonLook) {
  return (
    <button type={type} className={cn(blockButton({ variant, size }), className)} {...props} />
  );
}

export function Since({ at }: { readonly at: number }) {
  const timestamp = integrationTimestamp(at);
  return timestamp === null ? null : <RelativeTime timestamp={timestamp} />;
}

/** The short facts under an item's title: where it runs, which branch, who owns it. */
export function Facts({
  facts,
  className,
}: {
  readonly facts: IntegrationItem["facts"];
  readonly className?: string;
}) {
  if (!facts || facts.length === 0) return null;
  return (
    <span className={cn("flex min-w-0 items-center gap-3 font-mono text-2xs", className)}>
      {facts.map((fact, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a short fixed list with no ids
        <Fact key={index} fact={fact} />
      ))}
    </span>
  );
}

function Fact({ fact }: { readonly fact: IntegrationItemFact }) {
  const icon = pick<typeof FolderIcon | null>(FACT_ICONS, fact.icon, null);
  return (
    <span className="flex min-w-0 shrink items-center gap-1">
      {icon ? createElement(icon, { className: "size-3 shrink-0", "aria-hidden": true }) : null}
      <span className="truncate">{fact.text}</span>
    </span>
  );
}
