import { RegistryContext } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  mcpServerColumns,
  mcpTransportLabel,
} from "@t3tools/client-runtime/state/mcp-servers-logic";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import type { McpServerInventory, McpServerRow, McpTool } from "@t3tools/contracts/mcpServers";
import { useGT, useMessages } from "gt-react-native";
import { useContext } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { mcpServersEnvironment } from "../../state/mcpServers";
import { useEnvironmentQuery } from "../../state/query";
import { useSettingsEnvironmentMenu } from "../settings/components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../settings/settings-environment-filter";
import { LastChange, Tag, useToolIssueMessage } from "./McpServerParts";
import { mcpErrorMessage, mcpRowSummary, mcpSummaryLabel } from "./mcpServersCopy";
import { useMcpServerChanges } from "./useMcpServerChanges";

const inventoryOf = (environmentId: SettingsTarget["environmentId"]) =>
  mcpServersEnvironment.inventory({ environmentId, input: {} });

/** The MCP servers each agent tool on each environment in scope is set up with. */
export function McpServersRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const registry = useContext(RegistryContext);
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const environmentMenu = useSettingsEnvironmentMenu();
  // Tools' files change outside the app too, such as when someone edits one by hand.
  const refresh = () => {
    for (const environment of selectedTargets)
      registry.refresh(inventoryOf(environment.environmentId));
  };
  return (
    <SettingsScreen
      title={gt`MCP servers`}
      menus={[environmentMenu]}
      refresh={{ accessibilityLabel: gt`Refresh MCP servers`, onPress: refresh }}
    >
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} />}
      >
        {selectedTargets.length > 0 ? (
          selectedTargets.map((environment) => (
            <EnvironmentServers key={environment.environmentId} environment={environment} />
          ))
        ) : (
          <Text className="px-2 text-base text-foreground-muted">
            {availableTargets.length === 0
              ? gt`Connect an environment to see the MCP servers on its machine.`
              : gt`No environments match these filters. Change the filter above.`}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentServers({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = environment.environmentId;
  const query = useEnvironmentQuery(inventoryOf(environmentId));
  const changes = useMcpServerChanges(environmentId);
  const issueMessage = useToolIssueMessage();
  const inventory = query.data;
  const columns = inventory ? mcpServerColumns(inventory) : [];
  const issues = columns.flatMap((tool) => issueMessage(tool) ?? []);
  return (
    <View className="gap-3">
      <SettingsSection
        title={environment.label}
        titleIcon={
          <EnvironmentMachineSymbol
            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
            size={16}
            tintColorClassName={
              Platform.OS === "android" ? "accent-primary" : "accent-foreground-muted"
            }
          />
        }
      >
        {inventory === null ? (
          <Text className="p-4 text-base text-foreground-muted">
            {query.error === null
              ? gt`Loading MCP servers…`
              : (mcpErrorMessage(query.failure, m) ??
                gt`Could not list MCP servers. This server may be too old for this page.`)}
          </Text>
        ) : (
          <ServerRows
            inventory={inventory}
            columns={columns}
            onOpen={(server) => navigation.navigate("SettingsMcpServer", { environmentId, server })}
          />
        )}
      </SettingsSection>
      {issues.map((issue) => (
        <Text key={issue} textRole="footnote" className="px-2 text-foreground-muted">
          {issue}
        </Text>
      ))}
      {changes.notice ? (
        <Notice message={changes.notice} onDismiss={changes.dismissNotice} />
      ) : null}
      {inventory?.lastChange && changes.canManage ? (
        <LastChange
          lastChange={inventory.lastChange}
          busy={changes.pending === "undo"}
          onUndo={() => changes.undoLast(inventory.lastChange!)}
        />
      ) : null}
    </View>
  );
}

function ServerRows({
  inventory,
  columns,
  onOpen,
}: {
  readonly inventory: McpServerInventory;
  readonly columns: ReadonlyArray<McpTool>;
  readonly onOpen: (server: string) => void;
}) {
  const gt = useGT();
  const configured = inventory.rows.filter((row) => !row.builtIn);
  return (
    <>
      {inventory.rows.map((row, index) => (
        <ServerRow
          key={row.name}
          row={row}
          columns={columns}
          first={index === 0}
          onPress={() => onOpen(row.name)}
        />
      ))}
      {configured.length === 0 ? (
        <Text
          textRole="footnote"
          className="border-t border-border-subtle px-4 py-3 text-foreground-muted"
        >
          {gt`No agent tool on this machine has an MCP server of its own.`}
        </Text>
      ) : null}
    </>
  );
}

function ServerRow({
  row,
  columns,
  first,
  onPress,
}: {
  readonly row: McpServerRow;
  readonly columns: ReadonlyArray<McpTool>;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const summary = mcpRowSummary(row, columns);
  const line = row.builtIn
    ? gt`Added to every session ${{ product: "Clankmate" }} starts`
    : mcpSummaryLabel(summary, m);
  const tag = row.builtIn
    ? gt({ context: "an MCP server the app itself adds" })`Built in`
    : summary.differs
      ? gt({ context: "an MCP server whose definition is not the same in every tool" })`Differs`
      : null;
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[row.name, tag, line].filter(Boolean).join(", ")}
      onPress={onPress}
      className={cn("bg-grouped-card", !first && "border-t border-border-subtle")}
    >
      <View className="flex-row items-center gap-3 px-4 py-3">
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={1}
              className={cn(
                "min-w-0 shrink",
                row.builtIn || summary.on > 0
                  ? "font-t3-medium text-foreground"
                  : "text-foreground-muted",
              )}
            >
              {row.name}
            </Text>
            {tag ? <Tag label={tag} /> : null}
          </View>
          {row.transport ? (
            <Text
              textRole="footnote"
              numberOfLines={1}
              ellipsizeMode="middle"
              className="font-mono text-foreground-secondary"
            >
              {mcpTransportLabel(row.transport)}
            </Text>
          ) : null}
          <Text textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        </View>
        <SymbolView
          name="chevron.right"
          size={16}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      </View>
    </RowPressable>
  );
}
