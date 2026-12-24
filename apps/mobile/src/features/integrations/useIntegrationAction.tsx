import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  IntegrationError,
  type IntegrationAction,
  type IntegrationActionResult,
} from "@t3tools/contracts/integration";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { integrationEnvironment } from "../../state/integrations";
import { useAtomCommand } from "../../state/use-atom-command";
import { IntegrationActionForm, type IntegrationValues } from "./IntegrationActionFields";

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
 * Runs an integration's actions through the method of the scope each one declares. A failure is
 * said in an alert, with the integration's own reason when it gave one.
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
    if (result._tag === "Success") return result.value;
    const error = squashAtomCommandFailure(result);
    Dialog.alert(
      gt({
        context: "an action of an integration failed; {action} is the action's name",
      })`${{ action: action.title }} did not work`,
      isIntegrationError(error) && error.detail
        ? error.detail
        : gt`The integration did not accept that.`,
    );
    return null;
  };

  const [asking, setAsking] = useState<Asking | null>(null);

  /** Runs an action, first asking the person for whatever its fields want. */
  const ask = (
    action: IntegrationAction,
    input: ActionInput = {},
  ): Promise<IntegrationActionResult | null> =>
    (action.fields ?? []).length === 0
      ? run(action, input)
      : new Promise((settle) => {
          // A second form replaces the first, which is then answered as cancelled.
          asking?.settle(null);
          setAsking({ action, input, settle });
        });

  /** The form `ask` opens, or null. Render it under the buttons that call `ask`. */
  const form =
    asking === null ? null : (
      <IntegrationActionForm
        key={asking.action.id}
        action={asking.action}
        onCancel={() => {
          asking.settle(null);
          setAsking(null);
        }}
        onSubmit={(values) => {
          setAsking(null);
          void run(asking.action, { ...asking.input, values }).then(asking.settle);
        }}
      />
    );

  return { run, ask, form, allowed };
}
