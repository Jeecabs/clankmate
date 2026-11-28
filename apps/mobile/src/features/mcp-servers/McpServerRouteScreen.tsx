import type { StaticScreenProps } from "@react-navigation/native";
import {
  mcpCellCode,
  mcpServerColumns,
  mcpTransportDifferences,
  mcpTransportLabel,
} from "@t3tools/client-runtime/state/mcp-servers-logic";
import type {
  EnvironmentId,
  McpServerAction,
  McpServerInventory,
  McpServerRow,
  McpTool,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { mcpServersEnvironment } from "../../state/mcpServers";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { McpServerCheck } from "./McpServerCheck";
import { Definition, LastChange, Tag, useToolIssueMessage } from "./McpServerParts";
import {
  mcpActionLabel,
  mcpDifferenceLabel,
  mcpErrorMessage,
  mcpToolActionLabel,
  mcpToolActions,
} from "./mcpServersCopy";
import { mcpActionKey, useMcpServerChanges } from "./useMcpServerChanges";

type Changes = ReturnType<typeof useMcpServerChanges>;

/** One MCP server: how it is defined, whether it answers, and which tools have it. */
export function McpServerRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly server: string;
}>) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { environmentId, server } = route.params;
  const query = useEnvironmentQuery(mcpServersEnvironment.inventory({ environmentId, input: {} }));
  const changes = useMcpServerChanges(environmentId);
  const connected =
    useEnvironments().presentationById.get(environmentId)?.connection.phase === "connected";
  const inventory = query.data;
  const row = inventory?.rows.find((entry) => entry.name === server) ?? null;
  // Whether this connection may check and change servers here, and why not when it may not.
  const blocked = !connected
    ? gt("Reconnect to this environment to check or change its servers.")
    : !changes.canManage
      ? gt("This connection can see these servers but not check or change them.")
      : null;
  return (
    <SettingsScreen title={server}>
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        refreshControl={
          <RefreshControl
            refreshing={query.isPending && inventory !== null}
            onRefresh={query.refresh}
          />
        }
      >
        {changes.notice ? (
          <Notice message={changes.notice} onDismiss={changes.dismissNotice} />
        ) : null}
        {blocked ? (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {blocked}
          </Text>
        ) : null}
        {inventory !== null && row !== null ? (
          <Server
            environmentId={environmentId}
            inventory={inventory}
            row={row}
            changes={changes}
            canChange={blocked === null}
          />
        ) : inventory === null && query.error === null ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : inventory === null ? (
          <EmptyState
            variant="plain"
            title={gt("Could not list MCP servers")}
            detail={mcpErrorMessage(query.failure, m) ?? query.error ?? ""}
          />
        ) : (
          <EmptyState
            variant="plain"
            title={gt("{server} is not configured on this machine", { server })}
            detail={gt("No agent tool's config has it now.")}
          />
        )}
        {inventory?.lastChange && blocked === null ? (
          <LastChange
            lastChange={inventory.lastChange}
            busy={changes.pending === "undo"}
            onUndo={() => changes.undoLast(inventory.lastChange!)}
          />
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}

function Server({
  environmentId,
  inventory,
  row,
  changes,
  canChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly inventory: McpServerInventory;
  readonly row: McpServerRow;
  readonly changes: Changes;
  readonly canChange: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  if (row.builtIn) {
    return (
      <Text textRole="body" className="px-2 text-foreground-muted">
        {gt(
          "{product} adds this server to every session it starts. No tool's config holds it, so it cannot be changed here.",
          { product: "Clankmate" },
        )}
      </Text>
    );
  }
  const columns = mcpServerColumns(inventory);
  const removeEverywhere: McpServerAction = { kind: "remove-everywhere", name: row.name };
  return (
    <>
      {row.transport ? <Definition transport={row.transport} /> : null}
      {canChange ? (
        <McpServerCheck
          environmentId={environmentId}
          server={row.name}
          transport={row.transport}
          label={gt("Check", { $context: "button: start an MCP server to see whether it answers" })}
          disabled={changes.pending !== null}
        />
      ) : null}
      <ListSection title={gt("Agent tools")}>
        {columns.map((tool, index) => (
          <ToolRow
            key={tool.id}
            environmentId={environmentId}
            inventory={inventory}
            row={row}
            tool={tool}
            first={index === 0}
            changes={changes}
            canChange={canChange}
          />
        ))}
      </ListSection>
      {canChange ? (
        <Button
          tone="danger"
          label={mcpActionLabel("remove-everywhere", m)}
          loading={changes.pending === mcpActionKey(removeEverywhere)}
          disabled={changes.pending !== null}
          onPress={() => changes.change(inventory, row, removeEverywhere)}
        />
      ) : null}
    </>
  );
}

function ToolRow({
  environmentId,
  inventory,
  row,
  tool,
  first,
  changes,
  canChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly inventory: McpServerInventory;
  readonly row: McpServerRow;
  readonly tool: McpTool;
  readonly first: boolean;
  readonly changes: Changes;
  readonly canChange: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const issueMessage = useToolIssueMessage();
  const cell = row.cells[tool.id];
  const code = mcpCellCode(row, tool.id);
  const offered = mcpToolActions(inventory, row, tool.id);
  const actions = canChange ? offered : [];
  const issue = issueMessage(tool);
  // No copy of the server is over a transport this tool speaks.
  const unreachable = !cell && issue === null && offered.length === 0;
  const on = code === "on" || code === "on-differs";
  return (
    <View
      className={cn("gap-2 bg-grouped-card px-4 py-3", !first && "border-t border-border-subtle")}
    >
      <View className="flex-row items-center gap-2">
        <Text
          textRole="body"
          numberOfLines={1}
          className={cn(
            "min-w-0 flex-1",
            on ? "font-t3-medium text-foreground" : "text-foreground-muted",
          )}
        >
          {tool.label}
        </Text>
        {cell?.differs ? (
          <Tag
            label={gt("Differs", {
              $context: "an MCP server whose definition is not the same in every tool",
            })}
          />
        ) : null}
        <Tag
          strong={on}
          label={
            !cell
              ? gt("Not added", { $context: "an agent tool does not have this MCP server" })
              : cell.state === "on"
                ? gt("On", { $context: "an MCP server is switched on for a tool" })
                : gt("Off", { $context: "an MCP server is switched off for a tool" })
          }
        />
      </View>
      <Text
        textRole="footnote"
        numberOfLines={1}
        ellipsizeMode="middle"
        className="font-mono text-foreground-muted"
      >
        {cell?.configFile ?? tool.configFile}
      </Text>
      {cell?.differs ? (
        <>
          <Text selectable textRole="footnote" className="font-mono text-foreground-secondary">
            {mcpTransportLabel(cell.transport)}
          </Text>
          {row.transport ? (
            <View className="flex-row flex-wrap gap-1.5">
              {mcpTransportDifferences(row.transport, cell.transport).map((difference) => (
                <Tag key={difference} label={mcpDifferenceLabel(difference, m)} />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
      {issue ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {issue}
        </Text>
      ) : null}
      {unreachable ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt("{tool} cannot reach a server over this transport.", { tool: tool.label })}
        </Text>
      ) : null}
      {actions.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {actions.map((action) => {
            const label = mcpToolActionLabel(inventory.tools, row, action, m);
            return (
              <Button
                key={mcpActionKey(action)}
                size="compact"
                tone={action.kind === "remove" ? "danger" : "secondary"}
                label={label}
                accessibilityLabel={`${label}, ${tool.label}`}
                loading={changes.pending === mcpActionKey(action)}
                disabled={changes.pending !== null}
                onPress={() => changes.change(inventory, row, action)}
              />
            );
          })}
        </View>
      ) : null}
      {cell?.differs && canChange ? (
        <McpServerCheck
          environmentId={environmentId}
          server={row.name}
          tool={tool.id}
          transport={cell.transport}
          label={gt("Check this copy", {
            $context: "button: check one tool's own MCP server definition",
          })}
          disabled={changes.pending !== null}
        />
      ) : null}
    </View>
  );
}
