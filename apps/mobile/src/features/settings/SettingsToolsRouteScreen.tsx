import {
  batchboxFailureText,
  batchboxOfferAction,
  batchboxOfferCopy,
} from "@t3tools/client-runtime/batchbox";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ADDED_SIGN_IN_LIMIT_MS,
  addedServerReport,
  gatewayOffNote,
  toolAddLock,
  toolRowNote,
  toolsLoading,
  type ToolsEnvironment,
} from "@t3tools/client-runtime/tools-matrix";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { McpServerIcon } from "../../components/McpServerIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { batchboxEnvironment } from "../../state/batchbox";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { McpSignInSheet, type McpSignInTarget } from "../threads/McpSignInSheet";
import { EnvironmentMatrix, MatrixListRow } from "./components/EnvironmentMatrix";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { type McpServerForm, McpServerSheet } from "./McpServerSheet";
import { pushSettingsPage } from "./settings-navigation";
import { useTools, useToolsEnvironment } from "./tools";
import { UnreadToolsSection } from "./UnreadToolsSection";

/**
 * Settings → Tools: every MCP server once, with its state on each environment, and batchbox until
 * it is set up. A server's page holds what can be done with it.
 */
export function SettingsToolsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { environments, online, rows, projectSelected } = useTools();
  const [form, setForm] = useState<McpServerForm | null>(null);
  const addable = online.filter(
    (environment) => toolAddLock(environment, projectSelected) === null,
  );
  const addLock =
    addable.length > 0 || online[0] === undefined || online[0].settings === null
      ? null
      : toolAddLock(online[0], projectSelected);
  const footer = [addLock, gatewayOffNote(online)].flatMap((line) => line ?? []);
  const open = (serverKey: string, everywhere = false) =>
    pushSettingsPage(navigation, "SettingsToolsServer", { serverKey, everywhere });
  const signIn = useAddedServerSignIn(environments, form !== null, open);
  return (
    <SettingsScreen title={gt`Tools`} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {online.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            {gt`Use the filter above to select a connected environment.`}
          </Text>
        ) : (
          <>
            <UnreadToolsSection environments={environments} />
            <EnvironmentMatrix
              rows={rows}
              environments={online}
              renderIcon={(row) => <McpServerIcon icon={row.icon} command={row.command} />}
              note={(row) => toolRowNote(row, online)}
              onOpen={(row) => open(row.key)}
              {...(footer.length === 0 ? {} : { footer: footer.map((line) => m(line)).join("\n") })}
            >
              {rows.length > 0 ? null : toolsLoading(online) ? (
                <View
                  accessibilityRole="progressbar"
                  className="min-h-14 flex-row items-center gap-3 px-4 py-3"
                >
                  <AppActivityIndicator size="small" />
                  <Text textRole="body" className="flex-1 text-foreground-muted">
                    {gt`Checking your MCP servers…`}
                  </Text>
                </View>
              ) : (
                <Text textRole="body" className="px-4 py-3 text-foreground-muted">
                  {gt`No MCP servers`}
                </Text>
              )}
              <ListActionRow
                icon="plus"
                label={gt`Add server`}
                disabled={addable.length === 0}
                onPress={() =>
                  setForm({
                    mode: { kind: "add" },
                    environmentIds: addable.map(({ environmentId }) => environmentId),
                  })
                }
              />
            </EnvironmentMatrix>
            {projectSelected
              ? null
              : online.flatMap((environment) => {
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
          </>
        )}
      </ScrollView>
      {form === null ? null : (
        <McpServerSheet form={form} onAdded={signIn.added} onClose={() => setForm(null)} />
      )}
      {signIn.sheet}
    </SettingsScreen>
  );
}

/** Installs, adds or updates batchbox; gone once there is nothing left to do. */
function BatchboxOffer(props: {
  readonly environment: ToolsEnvironment;
  readonly named: boolean;
  readonly lock: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, label } = props.environment;
  const status = useEnvironmentQuery(batchboxEnvironment.status({ environmentId, input: {} })).data;
  const install = useAtomCommand(batchboxEnvironment.install, { reportFailure: false });
  const [installing, setInstalling] = useState(false);
  const action = batchboxOfferAction(status);
  if (status === null || action === null) return null;
  const copy = batchboxOfferCopy(action, status, m);
  const run = async () => {
    setInstalling(true);
    const result = await install({ environmentId, input: {} });
    setInstalling(false);
    if (result._tag === "Success") Dialog.alert(copy.done);
    else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(copy.failed, batchboxFailureText(squashAtomCommandFailure(result), m));
    }
  };
  return (
    <SettingsSection title={props.named ? label : gt`Suggested`}>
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
    </SettingsSection>
  );
}

/**
 * Signs in to a server that was just added at an address, once its environment reports that it
 * offers one. Added to several, its page opens instead, where each environment signs in by itself.
 * A sign-in the user has open, or a screen they moved on to, is never interrupted.
 */
export function useAddedServerSignIn(
  shown: ReadonlyArray<ToolsEnvironment>,
  formOpen: boolean,
  openServer: (key: string, everywhere: boolean) => void,
) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const [added, setAdded] = useState<{
    readonly name: string;
    readonly environmentId: EnvironmentId;
  } | null>(null);
  const [signingIn, setSigningIn] = useState<{
    readonly environmentId: EnvironmentId;
    readonly target: McpSignInTarget;
    /** A new sheet for each request, so one that never appeared can't hold up the next. */
    readonly request: number;
    readonly shown: boolean;
  } | null>(null);
  const environment = useToolsEnvironment(added?.environmentId ?? null);
  const report = added === null ? "waiting" : addedServerReport(environment, added.name);
  // Kept until the form has left the screen, and until an opening sign-in turns out to be there.
  const settled = !formOpen && (signingIn === null || signingIn.shown);
  if (added !== null && (report === "none" || (report === "sign-in" && settled))) {
    setAdded(null);
    if (report === "sign-in" && signingIn === null && focused) {
      setSigningIn({
        environmentId: added.environmentId,
        target: { gateway: true, server: added.name },
        request: 0,
        shown: false,
      });
    }
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends a request no report answers
  useEffect(() => {
    if (added === null) return;
    const timer = setTimeout(() => setAdded(null), ADDED_SIGN_IN_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [added]);
  const unshown = signingIn !== null && !signingIn.shown ? signingIn.request : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sheet the system never presented reports nothing, so a timer gives up on it
  useEffect(() => {
    if (unshown === null) return;
    const timer = setTimeout(() => setSigningIn(null), ADDED_SIGN_IN_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [unshown]);
  return {
    added: (name: string, environmentIds: ReadonlyArray<EnvironmentId>) => {
      if (environmentIds.length === 1) {
        setAdded({ name, environmentId: environmentIds[0]! });
        return;
      }
      // Read now: a save can finish long after the render it started in.
      if (!navigation.isFocused()) return;
      openServer(
        name,
        environmentIds.some((id) => !shown.some(({ environmentId }) => environmentId === id)),
      );
    },
    start: (environmentId: EnvironmentId, target: McpSignInTarget) =>
      setSigningIn((current) => ({
        environmentId,
        target,
        request: (current?.request ?? 0) + 1,
        shown: false,
      })),
    sheet:
      signingIn === null || formOpen ? null : (
        <McpSignInSheet
          // Its page and pasted address belong to one environment's sign-in.
          key={signingIn.request}
          environmentId={signingIn.environmentId}
          target={signingIn.target}
          onShown={() => setSigningIn((current) => current && { ...current, shown: true })}
          onClose={() => setSigningIn(null)}
        />
      ),
  };
}
