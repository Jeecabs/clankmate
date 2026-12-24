import { useAtomValue } from "@effect/atom-react";
import { placeIntegrationActions } from "@t3tools/client-runtime/state/integrations-logic";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IntegrationAction,
  IntegrationSetupStep,
  IntegrationSummary,
} from "@t3tools/contracts/integration";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { integrationEnvironment } from "../../state/integrations";
import { useAtomCommand } from "../../state/use-atom-command";
import { useIntegrationAction } from "./useIntegrationAction";

/**
 * What an integration needs before it works, and the buttons that get it there: fetching its
 * program when that is missing, then whatever setup the program itself asks for.
 */
export function IntegrationSetupSection({
  environmentId,
  summary,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
  readonly title?: string;
}) {
  const gt = useGT();
  const canManage = useAtomValue(integrationEnvironment.install.permissionAtom(environmentId));
  const install = useAtomCommand(integrationEnvironment.install, {
    label: "install integration",
    reportFailure: false,
  });
  const { ask: runWithFields, form } = useIntegrationAction(environmentId, summary.id);
  // Covers the moment between a press and the first progress the server pushes.
  const [starting, setStarting] = useState(false);
  const places = placeIntegrationActions(summary.actions);
  const stepping = summary.steps.some(
    (step) => step.state === "running" || step.state === "queued",
  );
  const busy = starting || summary.install?.running === true || stepping;
  // Its program is not running, so the only thing to do is fetch it.
  const needsProgram = summary.state === "missing" || summary.state === "failed";

  const runInstall = async () => {
    setStarting(true);
    await install({ environmentId, input: { integration: summary.id } });
    setStarting(false);
  };
  const runAction = async (action: IntegrationAction) => {
    setStarting(true);
    await runWithFields(action);
    setStarting(false);
  };
  const ask = (action: IntegrationAction) => {
    // An action with fields shows its warning in the form that asks for them.
    if (!action.confirm || (action.fields ?? []).length > 0) {
      void runAction(action);
      return;
    }
    Dialog.confirm({
      title: action.title,
      message: action.confirm,
      confirmText: action.title,
      destructive: action.kind === "remove",
      onConfirm: () => void runAction(action),
    });
  };

  return (
    <View className="gap-3">
      {summary.steps.length > 0 ? (
        <ListSection title={title}>
          {summary.steps.map((step, index) => (
            <StepRow key={step.id} step={step} first={index === 0} />
          ))}
        </ListSection>
      ) : null}
      {summary.install && !summary.install.running && summary.install.command ? (
        <FailedCommand command={summary.install.command} output={summary.install.output} />
      ) : null}
      {!canManage ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>This connection is not allowed to install software on this machine.</T>
        </Text>
      ) : (
        <View className="flex-row flex-wrap items-center gap-2">
          {needsProgram && summary.installable ? (
            <Button
              tone="primary"
              loading={busy}
              label={
                summary.state === "failed"
                  ? gt({ context: "button: install software again" })`Reinstall`
                  : gt({ context: "button: install software" })`Install`
              }
              onPress={() => void runInstall()}
            />
          ) : null}
          {!needsProgram && places.setup ? (
            <Button
              tone="primary"
              loading={busy}
              label={places.setup.title}
              onPress={() => ask(places.setup!)}
            />
          ) : null}
          {!needsProgram && places.remove ? (
            <Button
              tone="danger"
              disabled={busy}
              label={places.remove.title}
              onPress={() => ask(places.remove!)}
            />
          ) : null}
        </View>
      )}
      {form}
      {needsProgram && !summary.installable ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          <T>
            Its program is not on this machine and its manifest does not say how to get it. Install
            it yourself; it is picked up within a minute.
          </T>
        </Text>
      ) : null}
    </View>
  );
}

function StepRow({
  step,
  first,
}: {
  readonly step: IntegrationSetupStep;
  readonly first: boolean;
}) {
  const gt = useGT();
  const note =
    step.state === "running"
      ? gt({ context: "a setup step that is in progress" })`Working…`
      : step.state === "queued"
        ? gt({ context: "a setup step that has not started" })`Queued`
        : step.state === "failed"
          ? gt({ context: "a setup step" })`Failed`
          : step.note;
  return (
    <View className={first ? "gap-2 px-4 py-3" : "gap-2 border-t border-border-subtle px-4 py-3"}>
      <View className="flex-row items-start gap-3">
        <View className="size-6 items-center justify-center">
          {step.state === "running" ? (
            <AppActivityIndicator />
          ) : step.state === "failed" ? (
            <SymbolView
              name="xmark.circle.fill"
              size={18}
              tintColorClassName="accent-danger-foreground"
            />
          ) : step.state === "done" ? (
            <SymbolView name="checkmark" size={18} tintColorClassName="accent-icon" />
          ) : step.state === "unavailable" ? (
            <SymbolView name="minus" size={18} tintColorClassName="accent-foreground-muted" />
          ) : (
            <SymbolView
              name="circle.dashed"
              size={18}
              tintColorClassName="accent-foreground-muted"
            />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="text-foreground">
            {step.title}
          </Text>
          {step.description ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {step.description}
            </Text>
          ) : null}
          {note ? (
            <Text
              textRole="footnote"
              className={
                step.state === "failed" ? "text-danger-foreground" : "text-foreground-muted"
              }
            >
              {note}
            </Text>
          ) : null}
        </View>
      </View>
      {step.state === "failed" ? (
        <FailedCommand command={step.command} output={step.output} />
      ) : null}
    </View>
  );
}

function FailedCommand({
  command,
  output,
}: {
  readonly command: string | undefined;
  readonly output: string | undefined;
}) {
  return (
    <View className="gap-1.5 px-2">
      {command ? (
        <Text selectable textRole="footnote" className="text-foreground-muted">
          <T>
            This command failed. Run it in a terminal to see why, then try again:{" "}
            <Text selectable textRole="footnote" className="font-mono text-foreground">
              <Var>{command}</Var>
            </Text>
          </T>
        </Text>
      ) : (
        <Text textRole="footnote" className="text-foreground-muted">
          <T>The commands ran, but the setup did not take effect.</T>
        </Text>
      )}
      {output ? (
        <Text
          selectable
          textRole="label"
          numberOfLines={12}
          className="rounded-xl bg-subtle p-2 font-mono text-foreground-muted"
        >
          {output}
        </Text>
      ) : null}
    </View>
  );
}
