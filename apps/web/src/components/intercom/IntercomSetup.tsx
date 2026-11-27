import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  IntercomError,
  type EnvironmentId,
  type IntercomComponent,
  type IntercomJobStep,
  type IntercomSnapshot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, CircleDashedIcon, CircleXIcon, MinusIcon } from "lucide-react";
import { useState } from "react";

import { intercomEnvironment } from "../../state/intercom";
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
import { toastManager } from "../ui/toast";
import { intercomSetupState } from "./intercom.logic";

const isIntercomError = Schema.is(IntercomError);

/**
 * What is installed, and the one button that installs the rest. The same panel is the whole page
 * before agent-intercom exists on the machine and the setup dialog after.
 */
export function IntercomSetup({
  environmentId,
  snapshot,
}: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: IntercomSnapshot;
}) {
  const gt = useGT();
  const canInstall = useAtomValue(intercomEnvironment.install.permissionAtom(environmentId));
  const install = useAtomCommand(intercomEnvironment.install, {
    label: "install agent-intercom",
    reportFailure: false,
  });
  const remove = useAtomCommand(intercomEnvironment.remove, {
    label: "remove agent-intercom",
    reportFailure: false,
  });
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // Covers the moment between the click and the first progress snapshot from the server.
  const [starting, setStarting] = useState(false);
  const job = snapshot.job;
  const busy = starting || job?.running === true;
  const state = intercomSetupState(snapshot.components);
  const anyInstalled = snapshot.components.some((component) => component.installed);

  const settle = async (
    kind: "install" | "remove",
    result: Awaited<ReturnType<typeof install>>,
  ) => {
    setStarting(false);
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: kind === "install" ? gt("Intercom not installed") : gt("Intercom not removed"),
        description: isIntercomError(error)
          ? error.detail
          : gt("The server could not run the install commands."),
      });
      return;
    }
    const failed = result.value.job?.steps.some((step) => step.status === "failed") ?? false;
    if (failed) return;
    toastManager.add({
      type: "success",
      title: kind === "install" ? gt("Intercom is installed") : gt("Intercom removed"),
      ...(kind === "install"
        ? { description: gt("Agent sessions that are already open join after a restart.") }
        : {}),
    });
  };

  const runInstall = async () => {
    setStarting(true);
    await settle("install", await install({ environmentId, input: { components: [] } }));
  };
  const runRemove = async () => {
    setConfirmingRemove(false);
    setStarting(true);
    await settle("remove", await remove({ environmentId, input: {} }));
  };

  return (
    <div className="grid gap-4">
      <ul className="grid divide-y rounded-lg border bg-card">
        {snapshot.components.map((component) => (
          <ComponentRow
            key={component.id}
            component={component}
            step={job?.steps.find((step) => step.component === component.id)}
            jobKind={job?.kind}
          />
        ))}
      </ul>
      {canInstall ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy} onClick={() => void runInstall()}>
            {busy && job?.kind !== "remove" ? <Spinner /> : null}
            {state === "missing" ? (
              <T>Install agent-intercom</T>
            ) : state === "partial" ? (
              <T>Finish setup</T>
            ) : (
              <T context="button: update installed software">Update</T>
            )}
          </Button>
          {anyInstalled ? (
            <Button
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => setConfirmingRemove(true)}
            >
              <T context="button: uninstall software">Remove</T>
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>This connection is not allowed to install software on this machine.</T>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        <T>
          Agent sessions that are already open join after a restart. The first time Codex starts
          with the plugin it asks to trust its hooks; choose “Trust all and continue”.
        </T>
      </p>
      <AlertDialog open={confirmingRemove} onOpenChange={setConfirmingRemove}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Remove agent-intercom?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This uninstalls the command line tool and the Claude Code and Codex plugins, and
                stops the broker. Your agents keep working; they just stop seeing each other.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button variant="destructive" onClick={() => void runRemove()}>
              <T context="button: uninstall software">Remove</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function ComponentRow({
  component,
  step,
  jobKind,
}: {
  readonly component: IntercomComponent;
  readonly step: IntercomJobStep | undefined;
  readonly jobKind: "install" | "remove" | undefined;
}) {
  const gt = useGT();
  const name =
    component.id === "cli"
      ? gt("Command line tool and broker")
      : component.id === "claude"
        ? gt("Claude Code plugin")
        : gt("Codex plugin");
  const what =
    component.id === "cli"
      ? gt("Carries the messages and keeps the list of sessions.")
      : component.id === "claude"
        ? gt("Connects every Claude Code session, including the ones this app runs.")
        : gt("Connects every Codex session, including the ones this app runs.");
  const working = step?.status === "running" || step?.status === "pending";
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          {step?.status === "running" ? (
            <Spinner />
          ) : step?.status === "failed" ? (
            <CircleXIcon className="size-4 text-destructive-foreground" />
          ) : component.installed ? (
            <CheckIcon className="size-4 text-success-foreground" />
          ) : component.available ? (
            <CircleDashedIcon className="size-4 text-muted-foreground" />
          ) : (
            <MinusIcon className="size-4 text-muted-foreground/60" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{name}</p>
          <p className="text-sm text-muted-foreground">{what}</p>
        </div>
        <p className="shrink-0 text-sm text-muted-foreground">
          {working ? (
            jobKind === "remove" ? (
              <T>Removing…</T>
            ) : step?.status === "pending" ? (
              <T context="an install step that has not started">Queued</T>
            ) : (
              <T>Installing…</T>
            )
          ) : step?.status === "failed" ? (
            <T context="an install step">Failed</T>
          ) : component.installed ? (
            component.version ? (
              <T>
                Installed, <Var>{component.version}</Var>
              </T>
            ) : (
              <T context="software state">Installed</T>
            )
          ) : component.available ? (
            <T context="software state">Not installed</T>
          ) : component.id === "claude" ? (
            <T>Claude Code is not on this machine</T>
          ) : (
            <T>Codex is not on this machine</T>
          )}
        </p>
      </div>
      {step?.status === "failed" ? (
        <div className="ml-7 grid gap-1.5 text-sm">
          {step.command ? (
            <p className="text-muted-foreground">
              <T>
                This command failed. Run it in a terminal to see why, then try again:{" "}
                <code className="select-all rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
                  <Var>{step.command}</Var>
                </code>
              </T>
            </p>
          ) : (
            <p className="text-muted-foreground">
              <T>The commands ran, but the install did not take effect.</T>
            </p>
          )}
          {step.detail ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-xs text-muted-foreground">
              {step.detail}
            </pre>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
