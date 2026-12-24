import { useAtomValue } from "@effect/atom-react";
import {
  runAtomCommand,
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, type Msg } from "gt-i18n";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { daBrowserEnvironment } from "../../state/daBrowser.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { confirmAction, copyText } from "../../ui/uikit.ts";
import { ChoiceRow, Note, ToggleRow } from "./controls.tsx";
import type { SettingsTarget } from "./EnvironmentPicker.tsx";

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

const failureText = (result: AtomCommandResult<unknown, unknown>): string | null => {
  if (result._tag === "Success") return null;
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : mNow(msg("The request failed."));
};

/** Clankmate: da browser per selected environment, above Preview browser. */
export function DaBrowserSettingsSection(props: {
  readonly environments: ReadonlyArray<SettingsTarget>;
}) {
  const m = useMessages();
  return (
    <>
      {props.environments.map((environment) => (
        <EnvironmentDaBrowser
          key={environment.environmentId}
          environmentId={environment.environmentId}
          title={
            props.environments.length > 1
              ? m(msg`da browser on ${{ environment: environment.label }}`)
              : m(msg("da browser"))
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
  const atom = daBrowserEnvironment.status({ environmentId: props.environmentId, input: {} });
  const status = AsyncResult.getOrElse(useAtomValue(atom), () => null);
  return status === null ? null : (
    <DaBrowserPanel environmentId={props.environmentId} title={props.title} status={status} />
  );
}

function DaBrowserPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly status: DaBrowserStatus;
}) {
  const m = useMessages();
  const { environmentId, status } = props;
  const canConfigure = useAtomValue(
    daBrowserEnvironment.updateConfig.permissionAtom(environmentId),
  );
  const canInstall = useAtomValue(daBrowserEnvironment.install.permissionAtom(environmentId));
  const canCleanup = useAtomValue(
    daBrowserEnvironment.cleanupSession.permissionAtom(environmentId),
  );
  const [failure, setFailure] = useState<string | null>(null);

  const run = <W, A, E>(
    command: Parameters<typeof runAtomCommand<W, A, E>>[1],
    input: W,
    label: string,
  ) =>
    void runAtomCommand(appAtomRegistry, command, input, { label, reportFailure: false }).then(
      (result) => setFailure(failureText(result)),
    );

  const configure = (patch: DaBrowserConfigPatch) =>
    run(daBrowserEnvironment.updateConfig, { environmentId, input: patch }, "save da browser");

  const cleanUp = (session?: DaBrowserActiveSession) =>
    void confirmAction({
      title:
        session === undefined
          ? m(msg("Clean up every controlled tab?"))
          : m(msg("Clean up this tab?")),
      message: m(
        msg(
          "Recordings stop and the agent lets go of the tab. It opens a new one when it next browses.",
        ),
      ),
      actionTitle: m(msg("Clean up")),
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      run(
        daBrowserEnvironment.cleanupSession,
        { environmentId, input: session === undefined ? {} : { threadId: session.threadId } },
        "clean up da browser tab",
      );
    });

  const { config, repo, agentBrowser, cdp } = status;
  const unsyncedSkills = status.skillsSynced.filter((skill) => !skill.synced);

  return (
    <>
      <GroupedSection title={props.title}>
        {MODE_CHOICES.map((choice) => (
          <ChoiceRow
            key={choice.mode}
            title={m(choice.label)}
            description={m(choice.description)}
            selected={config.mode === choice.mode}
            disabled={!canConfigure}
            onPress={() => {
              if (config.mode !== choice.mode) configure({ mode: choice.mode });
            }}
          />
        ))}
      </GroupedSection>
      <GroupedSection title={m(msg("da browser setup"))}>
        <GroupedRow
          icon="arrow.down.circle"
          title={repo.installed ? m(msg("Update checkout")) : m(msg("Install da browser"))}
          subtitle={
            repo.installed
              ? m(
                  msg`Version ${{ version: repo.version ?? "?" }} at ${{ commit: repo.commit ?? "?" }}`,
                )
              : m(msg("Clankmate keeps its own copy of Jeecabs/da-browser."))
          }
          disabled={!canInstall || status.busy !== undefined}
          onPress={() =>
            run(daBrowserEnvironment.install, { environmentId, input: {} }, "install da browser")
          }
        />
        <GroupedRow
          icon={agentBrowser.compatible ? "checkmark.circle" : "arrow.down.circle"}
          title={
            agentBrowser.compatible
              ? "agent-browser"
              : agentBrowser.installed
                ? m(msg("Upgrade agent-browser"))
                : m(msg("Install agent-browser"))
          }
          subtitle={
            agentBrowser.compatible
              ? m(msg`Version ${{ version: agentBrowser.version ?? "?" }}`)
              : m(msg`da browser needs ${{ required: agentBrowser.requiredVersion }} or newer.`)
          }
          disabled={agentBrowser.compatible || !canInstall || status.busy !== undefined}
          {...(agentBrowser.compatible
            ? {}
            : {
                onPress: () =>
                  run(
                    daBrowserEnvironment.installAgentBrowser,
                    { environmentId, input: {} },
                    "install agent-browser",
                  ),
              })}
        />
        <GroupedRow
          icon={cdp.listening ? "globe" : "doc.on.doc"}
          title={
            cdp.listening ? m(msg("Browser connected")) : m(msg("Copy the browser start command"))
          }
          subtitle={
            cdp.listening
              ? m(
                  msg`${{ browser: cdp.browser ?? "Chromium" }} on port ${{ port: String(cdp.port) }}`,
                )
              : m(
                  msg`Nothing is listening on port ${{ port: String(cdp.port) }}. Run ${{ command: cdp.relaunchCommand }} on that machine.`,
                )
          }
          {...(cdp.listening ? {} : { onPress: () => copyText(cdp.relaunchCommand) })}
        />
        {unsyncedSkills.length === 0 ? null : (
          <GroupedRow
            icon="arrow.down.circle"
            title={m(msg("Sync bundled skills"))}
            subtitle={unsyncedSkills.map((skill) => skill.name).join(", ")}
            disabled={!canInstall || !repo.installed}
            onPress={() =>
              run(daBrowserEnvironment.syncSkills, { environmentId, input: {} }, "sync skills")
            }
          />
        )}
        <ToggleRow
          title={m(msg("Mark controlled tabs"))}
          description={m(msg("A glow and a Clankmate icon on the tab an agent drives."))}
          value={config.controlBanner}
          disabled={!canConfigure}
          onChange={(value) => configure({ controlBanner: value })}
        />
      </GroupedSection>
      {status.sessions.length === 0 ? null : (
        <GroupedSection title={m(msg("Controlled tabs"))}>
          {status.sessions.map((session) => (
            <GroupedRow
              key={session.threadId}
              icon={session.tabGoneLastUrl === undefined ? "safari" : "exclamationmark.triangle"}
              title={session.threadTitle ?? m(msg`Thread ${{ id: session.threadId.slice(0, 8) }}`)}
              subtitle={sessionSummary(session, m)}
              disabled={!canCleanup}
              onPress={() => cleanUp(session)}
            />
          ))}
          <GroupedRow
            title={m(msg("Clean up all tabs"))}
            disabled={!canCleanup}
            onPress={() => cleanUp()}
          />
        </GroupedSection>
      )}
      {failure === null ? null : <Note tone="danger">{failure}</Note>}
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

function sessionSummary(
  session: DaBrowserActiveSession,
  m: ReturnType<typeof useMessages>,
): string {
  if (session.tabGoneLastUrl !== undefined) {
    return m(msg`Tab closed on ${{ site: hostOf(session.tabGoneLastUrl) }}`);
  }
  if (session.recording) return m(msg`Recording ${{ site: hostOf(session.currentUrl) }}`);
  if (session.currentUrl === undefined) return m(msg("No page open"));
  return session.engine === "obscura"
    ? m(msg`${{ site: hostOf(session.currentUrl) }} in Obscura`)
    : hostOf(session.currentUrl);
}
