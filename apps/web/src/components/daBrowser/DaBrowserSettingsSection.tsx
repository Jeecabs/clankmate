import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  DaBrowserBackendMode,
  DaBrowserInputMode,
  type DaBrowserActiveSession,
  type DaBrowserConfigPatch,
  type DaBrowserStatus,
} from "@t3tools/contracts/daBrowser";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { daBrowserEnvironment } from "../../state/daBrowser";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { AdvancedSettings } from "../settings/AdvancedSettings";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { RefreshIcon } from "../ui/refresh-icon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Skeleton } from "../ui/skeleton";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

const MODE_LABELS: Record<DaBrowserBackendMode, Msg | string> = {
  preview: msg("Built-in preview"),
  "da-browser": msg("da browser"),
  both: msg("Both"),
};

const INPUT_MODE_LABELS: Record<DaBrowserInputMode, Msg | string> = {
  human: msg("Human"),
  smooth: msg("Smooth"),
  instant: msg("Instant"),
};

/** Clankmate: da browser setup and live Controlled Tabs, at the top of Settings → Browser. */
export function DaBrowserSettingsSection() {
  const { environment: scoped } = useSettingsScope();
  const primary = usePrimaryEnvironment();
  const environment = scoped ?? primary;
  if (environment?.connection.phase !== "connected") return null;
  return (
    <EnvironmentDaBrowser
      key={environment.environmentId}
      environmentId={environment.environmentId}
    />
  );
}

function EnvironmentDaBrowser({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const query = useEnvironmentQuery(daBrowserEnvironment.status({ environmentId, input: {} }));
  const status = query.data;
  if (status === null) {
    if (query.error === null) {
      return (
        <SettingsSection id="da-browser" title={gt`da browser`}>
          <div className="space-y-3 px-4 py-3">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-72" />
          </div>
        </SettingsSection>
      );
    }
    return (
      <SettingsSection id="da-browser" title={gt`da browser`}>
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {gt`This server does not support da browser yet.`}
        </p>
      </SettingsSection>
    );
  }
  return <DaBrowserPanel environmentId={environmentId} status={status} />;
}

function DaBrowserPanel({
  environmentId,
  status,
}: {
  readonly environmentId: EnvironmentId;
  readonly status: DaBrowserStatus;
}) {
  const gt = useGT();
  const m = useMessages();
  const canConfigure = useAtomValue(
    daBrowserEnvironment.updateConfig.permissionAtom(environmentId),
  );
  const canInstall = useAtomValue(daBrowserEnvironment.install.permissionAtom(environmentId));
  const canCleanup = useAtomValue(
    daBrowserEnvironment.cleanupSession.permissionAtom(environmentId),
  );
  const refresh = useAtomCommand(daBrowserEnvironment.refresh, { reportFailure: false });
  const updateConfig = useAtomCommand(daBrowserEnvironment.updateConfig, { reportFailure: false });
  const install = useAtomCommand(daBrowserEnvironment.install, { reportFailure: false });
  const installAgentBrowser = useAtomCommand(daBrowserEnvironment.installAgentBrowser, {
    reportFailure: false,
  });
  const syncSkills = useAtomCommand(daBrowserEnvironment.syncSkills, { reportFailure: false });
  const cleanup = useAtomCommand(daBrowserEnvironment.cleanupSession, { reportFailure: false });
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();

  const report = (title: string, result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title,
      description: error instanceof Error ? error.message : gt`Something went wrong.`,
    });
  };

  const configure = async (patch: DaBrowserConfigPatch) => {
    const result = await updateConfig({ environmentId, input: patch });
    if (result._tag !== "Success") report(gt`Could not save da browser settings`, result);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    const result = await refresh({ environmentId, input: {} });
    setRefreshing(false);
    if (result._tag !== "Success") report(gt`Could not check da browser`, result);
  };

  const onInstall = async () => {
    const wasInstalled = status.repo.installed;
    const result = await install({ environmentId, input: {} });
    if (result._tag !== "Success") {
      report(gt`Could not install da browser`, result);
      return;
    }
    toastManager.add({
      type: "success",
      title: wasInstalled ? gt`Updated da browser` : gt`Installed da browser`,
    });
  };

  const onInstallAgentBrowser = async () => {
    const wasInstalled = status.agentBrowser.installed;
    const result = await installAgentBrowser({ environmentId, input: {} });
    if (result._tag !== "Success") {
      report(gt`Could not install agent-browser`, result);
      return;
    }
    toastManager.add({
      type: "success",
      title: wasInstalled ? gt`Upgraded agent-browser` : gt`Installed agent-browser`,
    });
  };

  const onSyncSkills = async () => {
    setSyncing(true);
    const result = await syncSkills({ environmentId, input: {} });
    setSyncing(false);
    if (result._tag !== "Success") {
      report(gt`Could not sync skills`, result);
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Synced da browser skills to ~/.agents/skills`,
    });
  };

  const onCleanup = async (session?: DaBrowserActiveSession) => {
    const result = await cleanup({
      environmentId,
      input: session === undefined ? {} : { threadId: session.threadId },
    });
    if (result._tag !== "Success") report(gt`Could not clean up`, result);
  };

  const { config, repo, agentBrowser, cdp } = status;
  const installingRepo = status.busy === "installing-repo";
  const installingAgentBrowser = status.busy === "installing-agent-browser";
  const claude = status.nativeProviders.find((entry) => entry.provider === "claudeAgent");
  const pi = status.nativeProviders.find((entry) => entry.provider === "pi");
  const unsyncedSkills = status.skillsSynced.filter((skill) => !skill.synced);

  const hasAnyDaBrowser = repo.installed || claude?.detected === true || pi?.detected === true;

  return (
    <>
      <SettingsSection
        id="da-browser"
        title={gt`da browser`}
        description={gt`Lets agents drive their own pinned tab in your signed-in Arc, Dia, or Chromium. Built-in preview stays available as a fallback.`}
        titleAction={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Check da browser again`}
            disabled={refreshing}
            onClick={() => void onRefresh()}
          >
            <RefreshIcon refreshing={refreshing} />
          </Button>
        }
      >
        <SettingsRow
          title={gt`Browser for agents`}
          description={
            config.mode === "da-browser"
              ? hasAnyDaBrowser
                ? gt`Agents get da browser's browser tools and no longer see the built-in preview tools.`
                : gt`Install da browser below to activate it. Agents fall back to built-in preview until then.`
              : config.mode === "both"
                ? gt`Agents get da browser's browser tools next to the built-in preview tools.`
                : gt`Agents use the built-in preview.`
          }
          control={
            <Select
              value={config.mode}
              disabled={!canConfigure}
              onValueChange={(value) => {
                const mode = DaBrowserBackendMode.literals.find((literal) => literal === value);
                if (mode !== undefined && mode !== config.mode) void configure({ mode });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-44"
                aria-label={gt`Browser for agents`}
              >
                <SelectValue>{m(MODE_LABELS[config.mode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {DaBrowserBackendMode.literals.map((literal) => (
                  <SelectItem hideIndicator key={literal} value={literal}>
                    {m(MODE_LABELS[literal])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title={gt`Checkout`}
          description={
            repo.installed
              ? repo.version === undefined
                ? repo.path
                : gt`Version ${{ version: repo.version }} at ${{ commit: repo.commit ?? "?" }}`
              : gt`Not installed. Clankmate keeps its own copy of Jeecabs/da-browser.`
          }
          status={
            <Badge variant={repo.installed ? "success" : "outline"}>
              {repo.installed ? gt`Installed` : gt`Not installed`}
            </Badge>
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={!canInstall || status.busy !== undefined}
              onClick={() => void onInstall()}
            >
              {installingRepo ? <Spinner /> : null}
              {repo.installed ? gt`Update` : gt`Install`}
            </Button>
          }
        />
        <SettingsRow
          title="agent-browser"
          description={
            agentBrowser.installed
              ? agentBrowser.compatible
                ? gt`Version ${{ version: agentBrowser.version ?? "?" }}`
                : gt`Version ${{ version: agentBrowser.version ?? "?" }} is older than the ${{ required: agentBrowser.requiredVersion }} da browser needs.`
              : gt`Not installed. da browser needs ${{ required: agentBrowser.requiredVersion }} or newer.`
          }
          status={
            <Badge
              variant={
                agentBrowser.compatible ? "success" : agentBrowser.installed ? "warning" : "outline"
              }
            >
              {agentBrowser.compatible
                ? gt`Ready`
                : agentBrowser.installed
                  ? gt`Outdated`
                  : gt`Not installed`}
            </Badge>
          }
          control={
            agentBrowser.compatible ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={!canInstall || status.busy !== undefined}
                onClick={() => void onInstallAgentBrowser()}
              >
                {installingAgentBrowser ? <Spinner /> : null}
                {agentBrowser.installed ? gt`Upgrade` : gt`Install`}
              </Button>
            )
          }
        />
        <SettingsRow
          title={gt`Browser connection`}
          description={
            cdp.listening ? (
              gt`${{ browser: cdp.browser ?? "Chromium" }} on port ${{ port: String(cdp.port) }}, ${{ tabs: String(cdp.pageTargets) }} tabs open.`
            ) : (
              <>
                {gt`Nothing is listening on port ${{ port: String(cdp.port) }}. Start your browser with remote debugging:`}
                <code className="mt-1 block font-mono text-xs break-all text-foreground">
                  {cdp.relaunchCommand}
                </code>
              </>
            )
          }
          status={
            <Badge variant={cdp.listening ? "success" : "warning"}>
              {cdp.listening ? gt`Listening` : gt`Not listening`}
            </Badge>
          }
          control={
            cdp.listening ? null : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyToClipboard(cdp.relaunchCommand, undefined)}
              >
                <CopyIcon />
                {isCopied ? gt`Copied` : gt`Copy`}
              </Button>
            )
          }
        />
        <SettingsRow
          title={gt`Native plugins`}
          description={
            claude?.detected === true && pi?.detected === true
              ? gt`Pi loads its own da browser. Clankmate adds it to every other agent and turns off Claude Code's own plugin in its threads.`
              : claude?.detected === true
                ? gt`Clankmate adds da browser to every agent except Pi, which needs its own package. Claude Code's own plugin is turned off in Clankmate threads.`
                : pi?.detected === true
                  ? gt`Pi loads its own da browser. Clankmate adds it to every other agent.`
                  : gt`Clankmate adds da browser to every agent except Pi, which needs its own package.`
          }
        />
        {status.skillsSynced.length > 0 ? (
          <SettingsRow
            title={gt`Bundled skills`}
            description={status.skillsSynced.map((skill) => skill.name).join(", ")}
            status={
              <Badge variant={unsyncedSkills.length === 0 ? "success" : "outline"}>
                {unsyncedSkills.length === 0 ? gt`In ~/.agents/skills` : gt`Not synced`}
              </Badge>
            }
            control={
              unsyncedSkills.length === 0 ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canInstall || syncing || !repo.installed}
                  onClick={() => void onSyncSkills()}
                >
                  {syncing ? <Spinner /> : null}
                  {gt`Sync`}
                </Button>
              )
            }
          />
        ) : null}
        <AdvancedSettings
          targetIds={[
            "da-browser-port",
            "da-browser-input-mode",
            "da-browser-mark-tabs",
            "da-browser-local-checkout",
          ]}
        >
          <SettingsRow
            id="da-browser-port"
            title={gt`Debugging port`}
            description={gt`The port your browser was started with.`}
            control={
              <DraftInput
                nativeInput
                size="sm"
                className="w-full sm:w-24"
                inputMode="numeric"
                aria-label={gt`Debugging port`}
                disabled={!canConfigure}
                value={String(config.port)}
                onCommit={(next) => {
                  const port = Number(next.trim());
                  if (
                    Number.isInteger(port) &&
                    port >= 1 &&
                    port <= 65535 &&
                    port !== config.port
                  ) {
                    void configure({ port });
                  }
                }}
              />
            }
          />
          <SettingsRow
            id="da-browser-input-mode"
            title={gt`Pointer movement`}
            description={gt`How the agent's pointer moves between clicks.`}
            control={
              <Select
                value={config.inputMode}
                disabled={!canConfigure}
                onValueChange={(value) => {
                  const inputMode = DaBrowserInputMode.literals.find(
                    (literal) => literal === value,
                  );
                  if (inputMode !== undefined && inputMode !== config.inputMode) {
                    void configure({ inputMode });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-32"
                  aria-label={gt`Pointer movement`}
                >
                  <SelectValue>{m(INPUT_MODE_LABELS[config.inputMode])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {DaBrowserInputMode.literals.map((literal) => (
                    <SelectItem hideIndicator key={literal} value={literal}>
                      {m(INPUT_MODE_LABELS[literal])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            id="da-browser-mark-tabs"
            title={gt`Mark controlled tabs`}
            description={gt`A glow and a Clankmate icon on the tab an agent drives.`}
            control={
              <Switch
                disabled={!canConfigure}
                checked={config.controlBanner}
                aria-label={gt`Mark controlled tabs`}
                onCheckedChange={(checked) => void configure({ controlBanner: Boolean(checked) })}
              />
            }
          />
          <SettingsRow
            id="da-browser-local-checkout"
            title={gt`Local checkout`}
            description={
              repo.customPath
                ? gt`Agents use your own checkout. Clear it to go back to Clankmate's copy.`
                : gt`Point at your own da-browser checkout instead of Clankmate's copy.`
            }
            control={
              <div className="flex w-full items-center gap-2 sm:w-72">
                <DraftInput
                  nativeInput
                  size="sm"
                  className="min-w-0 flex-1"
                  aria-label={gt`Local checkout`}
                  placeholder="~/code/da-browser"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={!canConfigure}
                  value={config.repoPath ?? ""}
                  onCommit={(next) => {
                    const trimmed = next.trim();
                    if (trimmed !== (config.repoPath ?? "")) {
                      void configure({ repoPath: trimmed.length === 0 ? null : trimmed });
                    }
                  }}
                />
                {repo.customPath ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!canConfigure}
                    onClick={() => void configure({ repoPath: null })}
                  >
                    {gt`Clear`}
                  </Button>
                ) : null}
              </div>
            }
          />
        </AdvancedSettings>
      </SettingsSection>
      {status.sessions.length > 0 ? (
        <SettingsSection
          id="da-browser-tabs"
          title={gt`Controlled tabs`}
          titleAction={
            <Button
              size="sm"
              variant="ghost"
              disabled={!canCleanup}
              onClick={() => void onCleanup()}
            >
              {gt`Clean up all`}
            </Button>
          }
        >
          {status.sessions.map((session) => (
            <ControlledTabRow
              key={session.threadId}
              environmentId={environmentId}
              session={session}
              canCleanup={canCleanup}
              onCleanup={() => void onCleanup(session)}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

const OBSCURA = "Obscura";

function hostOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function ControlledTabRow({
  environmentId,
  session,
  canCleanup,
  onCleanup,
}: {
  readonly environmentId: EnvironmentId;
  readonly session: DaBrowserActiveSession;
  readonly canCleanup: boolean;
  readonly onCleanup: () => void;
}) {
  const gt = useGT();
  const capturing = session.recording
    ? gt`Recording`
    : session.tracing
      ? gt`Tracing`
      : session.har
        ? gt`Capturing HAR`
        : null;
  const site = hostOf(session.currentUrl);
  const tabGone = session.tabGoneLastUrl !== undefined;
  return (
    <SettingsRow
      title={
        <Link
          to="/$environmentId/$threadId"
          params={{ environmentId, threadId: session.threadId }}
          className="truncate underline-offset-2 hover:underline"
        >
          {session.threadTitle ?? gt`Thread ${{ id: session.threadId.slice(0, 8) }}`}
        </Link>
      }
      description={
        <>
          {tabGone
            ? gt`The tab closed while on ${{ site: hostOf(session.tabGoneLastUrl) ?? "" }}. The agent reopens one when it next browses.`
            : site === undefined
              ? gt`No page open.`
              : site}
          {session.lastError === undefined ? null : (
            <span className="mt-1 block text-destructive">{session.lastError}</span>
          )}
        </>
      }
      status={
        <span className="flex flex-wrap gap-1.5">
          <Badge variant="outline">
            {session.engine === "obscura" ? OBSCURA : gt`Your browser`}
          </Badge>
          {tabGone ? (
            <Badge variant="warning">{gt`Tab closed`}</Badge>
          ) : (
            <Badge variant={session.connected ? "success" : "outline"}>
              {session.connected ? gt`Connected` : gt`Idle`}
            </Badge>
          )}
          {capturing === null ? null : <Badge variant="info">{capturing}</Badge>}
        </span>
      }
      control={
        <Button size="sm" variant="outline" disabled={!canCleanup} onClick={onCleanup}>
          {gt`Clean up`}
        </Button>
      }
    />
  );
}
