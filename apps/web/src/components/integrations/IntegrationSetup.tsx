import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  IntegrationAction,
  IntegrationSetupStep,
  IntegrationSummary,
} from "@t3tools/contracts/integration";
import { T, Var } from "gt-react";
import { CheckIcon, CircleDashedIcon, CircleXIcon, MinusIcon } from "lucide-react";
import { useState } from "react";

import { integrationEnvironment } from "../../state/integrations";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { placeIntegrationActions } from "@t3tools/client-runtime/state/integrations-logic";
import { useIntegrationAction } from "./useIntegrationAction";

/**
 * What an integration needs before it works, and the buttons that get it there: fetching its
 * program when that is missing, then whatever setup the program itself asks for.
 */
export function IntegrationSetup({
  environmentId,
  summary,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: IntegrationSummary;
}) {
  const canManage = useAtomValue(integrationEnvironment.install.permissionAtom(environmentId));
  const install = useAtomCommand(integrationEnvironment.install, {
    label: "install integration",
    reportFailure: false,
  });
  const { ask: runWithFields, form } = useIntegrationAction(environmentId, summary.id);
  const [confirming, setConfirming] = useState<IntegrationAction | null>(null);
  // Covers the moment between a click and the first progress the server pushes.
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
    setConfirming(null);
    setStarting(true);
    await runWithFields(action);
    setStarting(false);
  };
  // An action with fields shows its warning in the form that asks for them.
  const ask = (action: IntegrationAction) =>
    action.confirm && (action.fields ?? []).length === 0
      ? setConfirming(action)
      : void runAction(action);

  return (
    <div className="grid gap-4">
      {summary.steps.length > 0 ? (
        <ul className="grid divide-y rounded-lg border bg-card">
          {summary.steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
        </ul>
      ) : null}
      {summary.install && !summary.install.running && summary.install.command ? (
        <FailedCommand command={summary.install.command} output={summary.install.output} />
      ) : null}
      {!canManage ? (
        <p className="text-sm text-muted-foreground">
          <T>This connection is not allowed to install software on this machine.</T>
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {needsProgram && summary.installable ? (
            <Button disabled={busy} onClick={() => void runInstall()}>
              {busy ? <Spinner /> : null}
              {summary.state === "failed" ? (
                <T context="button: install software again">Reinstall</T>
              ) : (
                <T context="button: install software">Install</T>
              )}
            </Button>
          ) : null}
          {!needsProgram && places.setup ? (
            <Button disabled={busy} onClick={() => ask(places.setup!)}>
              {busy ? <Spinner /> : null}
              {places.setup.title}
            </Button>
          ) : null}
          {!needsProgram && places.remove ? (
            <Button variant="ghost-destructive" disabled={busy} onClick={() => ask(places.remove!)}>
              {places.remove.title}
            </Button>
          ) : null}
        </div>
      )}
      {needsProgram && !summary.installable ? (
        <p className="text-sm text-muted-foreground">
          <T>
            Its program is not on this machine and its manifest does not say how to get it. Install
            it yourself; it is picked up within a minute.
          </T>
        </p>
      ) : null}
      {form}
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => (open ? undefined : setConfirming(null))}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirming?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirming?.confirm}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant={confirming?.kind === "remove" ? "destructive" : "default"}
              onClick={() => (confirming ? void runAction(confirming) : undefined)}
            >
              {confirming?.title}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function StepRow({ step }: { readonly step: IntegrationSetupStep }) {
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          {step.state === "running" ? (
            <Spinner />
          ) : step.state === "failed" ? (
            <CircleXIcon className="size-4 text-destructive-foreground" />
          ) : step.state === "done" ? (
            <CheckIcon className="size-4 text-success-foreground" />
          ) : step.state === "unavailable" ? (
            <MinusIcon className="size-4 text-muted-foreground/60" />
          ) : (
            <CircleDashedIcon className="size-4 text-muted-foreground" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{step.title}</p>
          {step.description ? (
            <p className="text-sm text-muted-foreground">{step.description}</p>
          ) : null}
        </div>
        <p className="shrink-0 text-sm text-muted-foreground">
          {step.state === "running" ? (
            <T context="a setup step that is in progress">Working…</T>
          ) : step.state === "queued" ? (
            <T context="a setup step that has not started">Queued</T>
          ) : step.state === "failed" ? (
            <T context="a setup step">Failed</T>
          ) : (
            step.note
          )}
        </p>
      </div>
      {step.state === "failed" ? (
        <div className="ml-7">
          <FailedCommand command={step.command} output={step.output} />
        </div>
      ) : null}
    </li>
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
    <div className="grid gap-1.5 text-sm">
      {command ? (
        <p className="text-muted-foreground">
          <T>
            This command failed. Run it in a terminal to see why, then try again:{" "}
            <code className="select-all rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
              <Var>{command}</Var>
            </code>
          </T>
        </p>
      ) : (
        <p className="text-muted-foreground">
          <T>The commands ran, but the setup did not take effect.</T>
        </p>
      )}
      {output ? (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-xs text-muted-foreground">
          {output}
        </pre>
      ) : null}
    </div>
  );
}
