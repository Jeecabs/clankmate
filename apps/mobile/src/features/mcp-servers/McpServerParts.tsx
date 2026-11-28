import type { McpServerInventory, McpTool, McpTransport } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";

/** A short status word beside a name. `strong` is for what is in effect. */
export function Tag({ label, strong }: { readonly label: string; readonly strong?: boolean }) {
  return (
    <View
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5",
        strong ? "bg-subtle-strong" : "border border-border",
      )}
    >
      <Text
        textRole="label"
        className={strong ? "font-t3-medium text-foreground" : "text-foreground-muted"}
      >
        {label}
      </Text>
    </View>
  );
}

/** Why a tool's servers are shown empty, or null when its config file is fine. */
export function useToolIssueMessage() {
  const gt = useGT();
  return (tool: McpTool) =>
    tool.issue === "invalid"
      ? gt("{tool}: {file} is not valid, so it is shown empty and left alone.", {
          tool: tool.label,
          file: tool.configFile,
        })
      : tool.issue === "unreadable"
        ? gt("{tool}: {file} could not be read.", { tool: tool.label, file: tool.configFile })
        : null;
}

function DefinitionLine({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View className="gap-0.5">
      <Text textRole="footnote" className="text-foreground-muted">
        {label}
      </Text>
      <Text selectable textRole="body" className="font-mono text-foreground">
        {value}
      </Text>
    </View>
  );
}

/** How the server starts or where it is reached, with the names of what it is given. */
export function Definition({ transport }: { readonly transport: McpTransport }) {
  const gt = useGT();
  return (
    <View className="gap-3 rounded-2xl bg-grouped-card px-4 py-3">
      {transport.kind === "stdio" ? (
        <>
          <DefinitionLine
            label={gt("Command", { $context: "the program an MCP server runs" })}
            value={[transport.command, ...transport.args].join(" ")}
          />
          {transport.cwd ? (
            <DefinitionLine
              label={gt("Runs in", { $context: "the folder an MCP server's command runs in" })}
              value={transport.cwd}
            />
          ) : null}
          {transport.envKeys.length > 0 ? (
            <DefinitionLine
              label={gt("Environment variables")}
              value={transport.envKeys.join(", ")}
            />
          ) : null}
        </>
      ) : (
        <>
          <DefinitionLine
            label={
              transport.kind === "sse"
                ? gt("URL, over server-sent events")
                : gt("URL", { $context: "where an MCP server is reached" })
            }
            value={transport.url}
          />
          {transport.headerKeys.length > 0 ? (
            <DefinitionLine
              label={gt("Headers", { $context: "HTTP headers sent to an MCP server" })}
              value={transport.headerKeys.join(", ")}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

/** The change undo would reverse, and the button that does it. */
export function LastChange({
  lastChange,
  busy,
  onUndo,
}: {
  readonly lastChange: NonNullable<McpServerInventory["lastChange"]>;
  readonly busy: boolean;
  readonly onUndo: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center gap-3 px-2">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" numberOfLines={2} className="text-foreground">
          {lastChange.title}
        </Text>
        <Text textRole="label" className="text-foreground-muted">
          <RelativeTime timestamp={lastChange.at} />
        </Text>
      </View>
      <Button
        size="compact"
        label={gt("Undo", { $context: "button: reverse the last MCP server change" })}
        accessibilityLabel={gt("Undo {change}", { change: lastChange.title })}
        loading={busy}
        onPress={onUndo}
      />
    </View>
  );
}
