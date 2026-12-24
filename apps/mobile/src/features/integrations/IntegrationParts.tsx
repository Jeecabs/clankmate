import { integrationTimestamp } from "@t3tools/client-runtime/state/integrations-logic";
import type {
  IntegrationItem,
  IntegrationSummary,
  IntegrationTone,
} from "@t3tools/contracts/integration";
import { msg, type Msg } from "gt-react-native";
import { View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

// Integrations name icons in words; a name this build does not know draws the generic mark.
const ITEM_ICONS: Readonly<Record<string, AppSymbolName>> = {
  claude: "robot",
  codex: "robot",
  person: "person.crop.circle",
  bot: "robot",
  issue: "git.issue",
  message: "bubble.left",
  alert: "exclamationmark.triangle",
};

const INTEGRATION_ICONS: Readonly<Record<string, AppSymbolName>> = {
  radio: "point.3.connected.trianglepath.dotted",
  issue: "git.issue",
  message: "bubble.left",
  alert: "exclamationmark.triangle",
};

const FACT_ICONS: Readonly<Record<string, AppSymbolName>> = {
  folder: "folder",
  branch: "arrow.triangle.branch",
  link: "link",
  person: "person.crop.circle",
  clock: "clock",
};

const pick = <T,>(icons: Readonly<Record<string, T>>, name: string | undefined, fallback: T): T =>
  name !== undefined && Object.hasOwn(icons, name) ? icons[name]! : fallback;

export const itemSymbol = (icon: string | undefined) => pick(ITEM_ICONS, icon, "cube");

export const integrationSymbol = (icon: string | undefined) =>
  pick(INTEGRATION_ICONS, icon, "square.grid.2x2");

const STATE_LABELS: Readonly<Record<IntegrationSummary["state"], string | Msg>> = {
  missing: msg({ context: "an integration's state" })`Not installed`,
  starting: msg({ context: "an integration's state" })`Starting`,
  failed: msg({ context: "an integration's state" })`Not working`,
  setup: msg({ context: "an integration's state" })`Needs setup`,
  ready: msg({ context: "an integration's state" })`Ready`,
};

export const integrationStateLabel = (state: IntegrationSummary["state"]) => STATE_LABELS[state];

/** Filled while active or wanting the person, hollow when quiet. */
export function StatusDot({ tone }: { readonly tone: IntegrationTone }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      className={cn(
        "size-2 rounded-full",
        tone === "active" && "bg-success-foreground",
        tone === "attention" && "bg-warning-foreground",
        tone === "idle" && "border border-foreground-muted",
        tone === "off" && "bg-foreground-muted opacity-40",
      )}
    />
  );
}

export function Since({ at, className }: { readonly at: number; readonly className?: string }) {
  const timestamp = integrationTimestamp(at);
  return timestamp === null ? null : (
    <Text textRole="label" className={cn("text-foreground-muted", className)}>
      <RelativeTime timestamp={timestamp} />
    </Text>
  );
}

/** The short facts under an item's title: where it runs, which branch, who owns it. */
export function Facts({ facts }: { readonly facts: IntegrationItem["facts"] }) {
  if (!facts || facts.length === 0) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
      {facts.map((fact, index) => {
        const icon = pick<AppSymbolName | null>(FACT_ICONS, fact.icon, null);
        return (
          // oxlint-disable-next-line react/no-array-index-key -- a short fixed list with no ids
          <View key={index} className="min-w-0 shrink flex-row items-center gap-1">
            {icon ? (
              <SymbolView name={icon} size={12} tintColorClassName="accent-foreground-muted" />
            ) : null}
            <Text
              textRole="label"
              numberOfLines={1}
              ellipsizeMode="middle"
              // A folder is a path, which reads best in the code face.
              className={cn("shrink text-foreground-muted", fact.icon === "folder" && "font-mono")}
            >
              {fact.text}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
