import { useAtomValue } from "@effect/atom-react";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  DaBrowserActiveSession,
  DaBrowserBackendMode,
  DaBrowserConfigPatch,
  DaBrowserStatus,
} from "@t3tools/contracts/daBrowser";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useState } from "react";
import { Alert } from "react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { daBrowserEnvironment } from "../../state/daBrowser";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import type { SettingsTarget } from "../settings/settings-environment-filter";

const MODE_CHOICES: ReadonlyArray<{
  readonly mode: DaBrowserBackendMode;
  readonly label: Msg | string;
  readonly description: Msg | string;
}> = [
  {
    mode: "preview",
    label: msg("Built-in preview"),
    description: msg("Agents use the in-app preview browser."),
  },
  {
    mode: "da-browser",
    label: msg("da browser"),
    description: msg("Agents drive their own tab in your signed-in Dia or Chromium."),
  },
  {
    mode: "both",
    label: msg("Both"),
    description: msg("Agents get da browser next to the built-in preview."),
  },
];

/** Clankmate: da browser per selected environment, above Preview browser. */
export function DaBrowserSettingsSection(props: {
  readonly environments: readonly SettingsTarget[];
}) {
  const gt = useGT();
  return (
    <>
      {props.environments.map((environment) => (
        <EnvironmentDaBrowser
          key={environment.environmentId}
          environmentId={environment.environmentId}
          title={
            props.environments.length > 1
              ? gt`da browser on ${{ environment: environment.label }}`
              : gt`da browser`
          }
        />
      ))}
    </>
  );
}

function EnvironmentDaBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
}) {
  const query = useEnvironmentQuery(
    daBrowserEnvironment.status({ environmentId: props.environmentId, input: {} }),
  );
  return query.data === null ? null : (
    <DaBrowserPanel environmentId={props.environmentId} title={props.title} status={query.data} />
  );
}

function DaBrowserPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly status: DaBrowserStatus;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, status } = props;
  const canConfigure = useAtomValue(
    daBrowserEnvironment.updateConfig.permissionAtom(environmentId),
  );
  const canInstall = useAtomValue(daBrowserEnvironment.install.permissionAtom(environmentId));
  const canCleanup = useAtomValue(
    daBrowserEnvironment.cleanupSession.permissionAtom(environmentId),
  );
  const updateConfig = useAtomCommand(daBrowserEnvironment.updateConfig, { reportFailure: false });
  const install = useAtomCommand(daBrowserEnvironment.install, { reportFailure: false });
  const installAgentBrowser = useAtomCommand(daBrowserEnvironment.installAgentBrowser, {
    reportFailure: false,
  });
  const syncSkills = useAtomCommand(daBrowserEnvironment.syncSkills, { reportFailure: false });
  const cleanup = useAtomCommand(daBrowserEnvironment.cleanupSession, { reportFailure: false });
  const [failure, setFailure] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const settle = (result: AtomCommandResult<unknown, unknown>) => {
    if (!AsyncResult.isFailure(result)) {
      setFailure(null);
      return;
    }
    const error = squashAtomCommandFailure(result);
    setFailure(error instanceof Error ? error.message : gt`The request failed.`);
  };

  const configure = async (patch: DaBrowserConfigPatch) =>
    settle(await updateConfig({ environmentId, input: patch }));

  const onSyncSkills = async () => {
    setSyncing(true);
    const result = await syncSkills({ environmentId, input: {} });
    setSyncing(false);
    settle(result);
  };

  const confirmCleanup = (session?: DaBrowserActiveSession) =>
    Alert.alert(
      session === undefined ? gt`Clean up every controlled tab?` : gt`Clean up this tab?`,
      gt`Recordings stop and the agent lets go of the tab. It opens a new one when it next browses.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Clean up`,
          style: "destructive",
          onPress: () =>
            void cleanup({
              environmentId,
              input: session === undefined ? {} : { threadId: session.threadId },
            }).then(settle),
        },
      ],
    );

  const { config, repo, agentBrowser, cdp } = status;
  const unsyncedSkills = status.skillsSynced.filter((skill) => !skill.synced);

  return (
    <>
      <SettingsSection title={props.title}>
        {MODE_CHOICES.map((choice, index) => (
          <ListChoiceRow
            key={choice.mode}
            label={m(choice.label)}
            description={m(choice.description)}
            selected={config.mode === choice.mode}
            separated={index > 0}
            disabled={!canConfigure}
            onPress={() => {
              if (config.mode !== choice.mode) void configure({ mode: choice.mode });
            }}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={gt`da browser setup`} footer={failure ?? undefined}>
        <ListActionRow
          icon="arrow.down.circle"
          label={repo.installed ? gt`Update checkout` : gt`Install da browser`}
          description={
            repo.installed
              ? gt`Version ${{ version: repo.version ?? "?" }} at ${{ commit: repo.commit ?? "?" }}`
              : gt`Clankmate keeps its own copy of Jeecabs/da-browser.`
          }
          loading={status.busy === "installing-repo"}
          disabled={!canInstall || status.busy !== undefined}
          onPress={() => void install({ environmentId, input: {} }).then(settle)}
        />
        {agentBrowser.compatible ? (
          <ListRowLayout
            icon="checkmark.circle"
            label="agent-browser"
            description={gt`Version ${{ version: agentBrowser.version ?? "?" }}`}
          />
        ) : (
          <ListActionRow
            icon="arrow.down.circle"
            label={agentBrowser.installed ? gt`Upgrade agent-browser` : gt`Install agent-browser`}
            description={gt`da browser needs ${{ required: agentBrowser.requiredVersion }} or newer.`}
            loading={status.busy === "installing-agent-browser"}
            disabled={!canInstall || status.busy !== undefined}
            onPress={() => void installAgentBrowser({ environmentId, input: {} }).then(settle)}
          />
        )}
        {cdp.listening ? (
          <ListRowLayout
            icon="globe"
            label={gt`Browser connected`}
            description={gt`${{ browser: cdp.browser ?? "Chromium" }} on port ${{ port: String(cdp.port) }}`}
          />
        ) : (
          <ListActionRow
            icon="doc.on.doc"
            label={gt`Copy the browser start command`}
            description={gt`Nothing is listening on port ${{ port: String(cdp.port) }}. Run ${{ command: cdp.relaunchCommand }} on that machine.`}
            onPress={() => copyTextWithHaptic(cdp.relaunchCommand)}
          />
        )}
        {unsyncedSkills.length === 0 ? null : (
          <ListActionRow
            icon="tray.and.arrow.down"
            label={gt`Sync bundled skills`}
            description={unsyncedSkills.map((skill) => skill.name).join(", ")}
            loading={syncing}
            disabled={!canInstall || !repo.installed}
            onPress={() => void onSyncSkills()}
          />
        )}
        <SettingsSwitchRow
          icon="star.fill"
          label={gt`Mark controlled tabs`}
          subtitle={gt`A glow and a Clankmate icon on the tab an agent drives.`}
          value={config.controlBanner}
          disabled={!canConfigure}
          onValueChange={(value) => void configure({ controlBanner: value })}
        />
      </SettingsSection>
      {status.sessions.length === 0 ? null : (
        <SettingsSection title={gt`Controlled tabs`}>
          {status.sessions.map((session) => (
            <ListActionRow
              key={session.threadId}
              icon={session.tabGoneLastUrl === undefined ? "safari" : "exclamationmark.triangle"}
              label={session.threadTitle ?? gt`Thread ${{ id: session.threadId.slice(0, 8) }}`}
              description={sessionSummary(session, gt)}
              disabled={!canCleanup}
              onPress={() => confirmCleanup(session)}
            />
          ))}
          <ListActionRow
            tone="danger"
            label={gt`Clean up all tabs`}
            disabled={!canCleanup}
            onPress={() => confirmCleanup()}
          />
        </SettingsSection>
      )}
    </>
  );
}

function hostOf(url: string | undefined): string {
  if (url === undefined) return "";
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function sessionSummary(session: DaBrowserActiveSession, gt: ReturnType<typeof useGT>): string {
  if (session.tabGoneLastUrl !== undefined) {
    return gt`Tab closed on ${{ site: hostOf(session.tabGoneLastUrl) }}`;
  }
  if (session.recording) return gt`Recording ${{ site: hostOf(session.currentUrl) }}`;
  if (session.currentUrl === undefined) return gt`No page open`;
  return session.engine === "obscura"
    ? gt`${{ site: hostOf(session.currentUrl) }} in Obscura`
    : hostOf(session.currentUrl);
}
