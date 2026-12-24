import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  IntegrationError,
  type IntegrationAction,
  type IntegrationActionResult,
} from "@t3tools/contracts/integration";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState } from "react";

import { integrationEnvironment } from "../../state/integrations";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { IntegrationActionDialog, type IntegrationValues } from "./IntegrationActionFields";

interface ActionInput {
  readonly ref?: string;
  readonly text?: string;
  readonly values?: IntegrationValues;
}

interface Asking {
  readonly action: IntegrationAction;
  readonly input: ActionInput;
  readonly settle: (result: IntegrationActionResult | null) => void;
}

const isIntegrationError = Schema.is(IntegrationError);

/**
 * Runs an integration's actions through the method of the scope each one declares, and says what
 * came of it: the integration's own line on success, its refusal or a plain one on failure.
 */
export function useIntegrationAction(environmentId: EnvironmentId, integration: string) {
  const gt = useGT();
  const canOperate = useAtomValue(integrationEnvironment.runOperate.permissionAtom(environmentId));
  const canManage = useAtomValue(integrationEnvironment.runManage.permissionAtom(environmentId));
  const options = { label: "run integration action", reportFailure: false } as const;
  const runRead = useAtomCommand(integrationEnvironment.runRead, options);
  const runOperate = useAtomCommand(integrationEnvironment.runOperate, options);
  const runManage = useAtomCommand(integrationEnvironment.runManage, options);

  /** Whether this connection may run the action; the server decides again when it is run. */
  const allowed = (action: IntegrationAction) =>
    action.scope === "read" || (action.scope === "operate" ? canOperate : canManage);

  const run = async (
    action: IntegrationAction,
    input: ActionInput = {},
  ): Promise<IntegrationActionResult | null> => {
    const command =
      action.scope === "read" ? runRead : action.scope === "operate" ? runOperate : runManage;
    const result = await command({
      environmentId,
      input: { integration, action: action.id, ...input },
    });
    if (result._tag !== "Success") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt({
          context: "an action of an integration failed; {action} is the action's name",
        })`${{ action: action.title }} did not work`,
        description:
          isIntegrationError(error) && error.detail
            ? error.detail
            : gt`The integration did not accept that.`,
      });
      return null;
    }
    if (result.value.message) {
      toastManager.add({
        type: "success",
        title: result.value.message,
        ...(result.value.detail ? { description: result.value.detail } : {}),
      });
    }
    return result.value;
  };

  const [asking, setAsking] = useState<Asking | null>(null);

  /** Runs an action, first asking the person for whatever its fields want. */
  const ask = (
    action: IntegrationAction,
    input: ActionInput = {},
  ): Promise<IntegrationActionResult | null> =>
    (action.fields ?? []).length === 0
      ? run(action, input)
      : new Promise((settle) => setAsking({ action, input, settle }));

  /** The form `ask` opens. Render it once wherever `ask` is used. */
  const form = (
    <IntegrationActionDialog
      action={asking?.action ?? null}
      onCancel={() => {
        asking?.settle(null);
        setAsking(null);
      }}
      onSubmit={(values) => {
        if (asking === null) return;
        setAsking(null);
        void run(asking.action, { ...asking.input, values }).then(asking.settle);
      }}
    />
  );

  return { run, ask, form, allowed };
}
