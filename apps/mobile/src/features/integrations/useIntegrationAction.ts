import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  IntegrationError,
  type EnvironmentId,
  type IntegrationAction,
  type IntegrationActionResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { integrationEnvironment } from "../../state/integrations";
import { useAtomCommand } from "../../state/use-atom-command";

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
    input: { readonly ref?: string; readonly text?: string } = {},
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
      gt("{action} did not work", {
        action: action.title,
        $context: "an action of an integration failed; {action} is the action's name",
      }),
      isIntegrationError(error) && error.detail
        ? error.detail
        : gt("The integration did not accept that."),
    );
    return null;
  };

  return { run, allowed };
}
