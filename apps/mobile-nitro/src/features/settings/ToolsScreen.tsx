import { useAtomValue } from "@effect/atom-react";
import {
  batchboxFailureText,
  batchboxOfferAction,
  batchboxOfferCopy,
} from "@t3tools/client-runtime/batchbox";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ADDED_SIGN_IN_LIMIT_MS,
  addedServerReport,
  gatewayOffNote,
  refreshToolsEnvironment,
  toolAddLock,
  toolRowNote,
  toolsLoading,
  type ToolsEnvironment,
  unreadToolsEnvironments,
} from "@t3tools/client-runtime/tools-matrix";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useEffect, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { batchboxEnvironment } from "../../state/batchbox.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { McpServerIcon } from "../../ui/McpServerIcon.tsx";
import { alert } from "../../ui/uikit.ts";
import { isMcpSignInSheetOpen, openMcpSignInSheet } from "../thread/McpSignInSheet.tsx";
import { ActionRow, Note, SettingsPage, SETTINGS_SECTION_GAP } from "./controls.tsx";
import { EnvironmentMatrix, MatrixListRow } from "./EnvironmentMatrix.tsx";
import { SettingsFilterBar } from "./EnvironmentPicker.tsx";
import { startMcpServerEditor } from "./mcpServerEditor.ts";
import { useTools, useToolsEnvironment } from "./tools.ts";

export const TOOLS_TITLE = msg("Tools");

/**
 * apps/mobile's Settings → Tools: every MCP server once, with its state on each environment, and
 * batchbox until it is set up. A server's page holds what can be done with it.
 */
export function ToolsScreen() {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const { environments, online, rows, projectSelected } = useTools();
  const addable = online.filter(
    (environment) => toolAddLock(environment, projectSelected) === null,
  );
  const addLock =
    addable.length > 0 || online[0] === undefined || online[0].settings === null
      ? null
      : toolAddLock(online[0], projectSelected);
  const open = (serverKey: string, everywhere = false) =>
    navigation.push("ToolsServer", { serverKey, everywhere });
  const onAdded = useAddedServerSignIn(environments, open);
  const footer = [addLock, gatewayOffNote(online)].flatMap((line) => line ?? []);
  return (
    <View layout={{ flex: 1 }}>
      <SettingsFilterBar title={m(TOOLS_TITLE)} />
      <SettingsPage lazy>
        {online.length === 0 ? (
          <Note key="none">
            {m(msg("Use the filter above to select a connected environment."))}
          </Note>
        ) : null}
        {unreadToolsEnvironments(environments).length > 0 ? (
          <UnreadToolsSection key="unread" environments={environments} />
        ) : null}
        {online.length === 0 ? null : (
          <EnvironmentMatrix
            key="servers"
            rows={rows}
            environments={online}
            renderIcon={(row) => <McpServerIcon icon={row.icon} command={row.command} />}
            note={(row) => toolRowNote(row, online)}
            onOpen={(row) => open(row.key)}
            {...(footer.length === 0 ? {} : { footer: footer.map((line) => m(line)).join("\n") })}
          >
            {rows.length > 0 ? null : (
              <MatrixListRow
                key="empty"
                dimmed
                title={
                  toolsLoading(online)
                    ? m(msg("Checking your MCP servers…"))
                    : m(msg("No MCP servers"))
                }
              />
            )}
            <ActionRow
              key="add"
              icon="plus"
              title={m(msg("Add server"))}
              disabled={addable.length === 0}
              onPress={() => {
                startMcpServerEditor({
                  mode: { kind: "add" },
                  environmentIds: addable.map(({ environmentId }) => environmentId),
                  onAdded,
                });
                navigation.navigate("McpServer");
              }}
            />
          </EnvironmentMatrix>
        )}
        {projectSelected || online.length === 0 ? null : (
          <View key="batchbox" layout={{ gap: SETTINGS_SECTION_GAP }}>
            {online.flatMap((environment) => {
              if (!environment.canManage) return [];
              const lock = toolAddLock(environment, projectSelected);
              return (
                <BatchboxOffer
                  key={environment.environmentId}
                  environment={environment}
                  named={online.length > 1}
                  lock={lock === null ? null : m(lock)}
                />
              );
            })}
          </View>
        )}
      </SettingsPage>
    </View>
  );
}

/** Installs, adds or updates batchbox; gone once there is nothing left to do. */
function BatchboxOffer(props: {
  readonly environment: ToolsEnvironment;
  readonly named: boolean;
  readonly lock: string | null;
}) {
  const m = useMessages();
  const { environmentId, label } = props.environment;
  const status = AsyncResult.getOrElse(
    useAtomValue(batchboxEnvironment.status({ environmentId, input: {} })),
    () => null,
  );
  const [installing, setInstalling] = useState(false);
  const action = batchboxOfferAction(status);
  if (status === null || action === null) return null;
  const copy = batchboxOfferCopy(action, status, m);
  const run = async () => {
    setInstalling(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      batchboxEnvironment.install,
      { environmentId, input: {} },
      { reportFailure: false },
    );
    setInstalling(false);
    if (result._tag === "Success") alert(copy.done, "");
    else if (!isAtomCommandInterrupted(result)) {
      alert(copy.failed, batchboxFailureText(squashAtomCommandFailure(result), m));
    }
  };
  return (
    <GroupedSection title={props.named ? label : m(msg("Suggested"))}>
      <MatrixListRow
        title="batchbox"
        note={{
          tone: "muted",
          text: props.lock === null ? copy.description : `${copy.description}\n${props.lock}`,
        }}
        action={installing ? copy.pending : copy.action}
        disabled={installing || props.lock !== null}
        onPress={() => void run()}
      />
    </GroupedSection>
  );
}

/** The environments whose servers couldn't be read, each with a way to try again. */
export function UnreadToolsSection(props: {
  readonly environments: ReadonlyArray<ToolsEnvironment>;
}) {
  const m = useMessages();
  const named = props.environments.length > 1;
  return (
    <GroupedSection separated>
      {unreadToolsEnvironments(props.environments).map(({ environment, error, pending, title }) => (
        <MatrixListRow
          key={environment.environmentId}
          title={named ? environment.label : m(title)}
          note={{
            tone: "muted",
            text: [
              ...(named ? [m(title)] : []),
              errorDisplayMessage(error, m) ?? m(msg("The environment request failed.")),
            ].join("\n"),
          }}
          action={pending ? m(msg("Checking…")) : m(msg("Try again"))}
          disabled={pending}
          onPress={() => refreshToolsEnvironment(appAtomRegistry, serverEnvironment, environment)}
        />
      ))}
    </GroupedSection>
  );
}

/**
 * Signs in to a server that was just added at an address, once its environment reports that it
 * offers one. Added to several, its page opens instead, where each environment signs in by itself.
 * A sign-in the user has open, or a screen they moved on to, is never interrupted.
 */
export function useAddedServerSignIn(
  shown: ReadonlyArray<ToolsEnvironment>,
  openServer: (key: string, everywhere: boolean) => void,
) {
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const [added, setAdded] = useState<{
    readonly name: string;
    readonly environmentId: EnvironmentId;
  } | null>(null);
  const [signIn, setSignIn] = useState<typeof added>(null);
  const environment = useToolsEnvironment(added?.environmentId ?? null);
  const report = added === null ? "waiting" : addedServerReport(environment, added.name);
  if (added !== null && report !== "waiting") {
    setAdded(null);
    if (report === "sign-in") setSignIn(added);
  }
  useEffect(() => {
    if (added === null) return;
    const timer = setTimeout(() => setAdded(null), ADDED_SIGN_IN_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [added]);
  useEffect(() => {
    if (signIn === null || !navigation.isFocused() || isMcpSignInSheetOpen()) return;
    openMcpSignInSheet({
      environmentId: signIn.environmentId,
      target: { gateway: true, server: signIn.name },
    });
  }, [signIn, navigation]);
  return (name: string, environmentIds: ReadonlyArray<EnvironmentId>) => {
    if (environmentIds.length === 1) {
      setAdded({ name, environmentId: environmentIds[0]! });
      return;
    }
    if (!navigation.isFocused()) return;
    openServer(
      name,
      environmentIds.some((id) => !shown.some(({ environmentId }) => environmentId === id)),
    );
  };
}
