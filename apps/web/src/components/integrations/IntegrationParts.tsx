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

import { createElement } from "react";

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

/** Filled and pulsing while active, filled when it wants the person, hollow when quiet. */
export function StatusDot({ tone }: { readonly tone: IntegrationTone }) {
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
    <span className={cn("flex min-w-0 items-center gap-2.5 text-xs", className)}>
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
      {/* A folder is a path, which reads best in the code face. */}
      <span className={cn("truncate", fact.icon === "folder" && "font-mono")}>{fact.text}</span>
    </span>
  );
}
