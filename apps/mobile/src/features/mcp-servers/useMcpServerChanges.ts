import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  McpServerAction,
  McpServerInventory,
  McpServerPreview,
  McpServerRow,
} from "@t3tools/contracts/mcpServers";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { mcpServersEnvironment } from "../../state/mcpServers";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  mcpActionLabel,
  mcpAppliedMessage,
  mcpCallFailureMessage,
  mcpChangeVerb,
  mcpConfirmTitle,
  mcpPlanLines,
  mcpRefusalMessage,
  mcpToolLabel,
  mcpUndoMessage,
} from "./mcpServersCopy";

export const mcpActionKey = (action: McpServerAction) =>
  action.kind === "remove-everywhere"
    ? action.kind
    : action.kind === "enable" && action.from !== undefined
      ? `${action.kind}:${action.tool}:${action.from}`
      : `${action.kind}:${action.tool}`;

const confirm = (request: Omit<Dialog.ConfirmDialogRequest, "onConfirm" | "onCancel">) =>
  new Promise<boolean>((settle) =>
    Dialog.confirm({ ...request, onConfirm: () => settle(true), onCancel: () => settle(false) }),
  );

/**
 * Every MCP server change goes preview, confirm, apply. A plan whose files moved before apply is
 * previewed again and confirmed again. The outcome is said in `notice`, and a failure in an alert.
 */
export function useMcpServerChanges(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const canManage = useAtomValue(mcpServersEnvironment.apply.permissionAtom(environmentId));
  const options = { reportFailure: false } as const;
  const preview = useAtomCommand(mcpServersEnvironment.preview, options);
  const apply = useAtomCommand(mcpServersEnvironment.apply, options);
  const undo = useAtomCommand(mcpServersEnvironment.undo, options);
  // The action whose call is in flight, so its button can show it; dialogs are not counted.
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const change = async (
    inventory: McpServerInventory,
    row: McpServerRow,
    action: McpServerAction,
    again = false,
  ): Promise<void> => {
    const verb = mcpChangeVerb(row, action);
    const tool =
      action.kind === "remove-everywhere" ? "" : mcpToolLabel(inventory.tools, action.tool);
    const source =
      action.kind === "enable" && action.from !== undefined
        ? mcpToolLabel(inventory.tools, action.from)
        : undefined;
    const title = mcpConfirmTitle(verb, row.name, tool, m, source);
    const failed = gt`${{ server: row.name }} was not changed`;

    // Says why a preview is not a plan; true when it is one, worth confirming.
    const explain = (
      result: McpServerPreview,
    ): result is Extract<McpServerPreview, { kind: "plan" }> => {
      if (result.kind === "noop") {
        Dialog.alert(gt`Nothing to change`, gt`It is already set up that way.`);
        return false;
      }
      if (result.kind === "refused") {
        Dialog.alert(
          failed,
          mcpRefusalMessage(result.reason, mcpToolLabel(inventory.tools, result.tool), m),
        );
        return false;
      }
      return true;
    };

    setNotice(null);
    setPending(mcpActionKey(action));
    const previewed = await preview({ environmentId, input: action });
    setPending(null);
    if (previewed._tag !== "Success") {
      Dialog.alert(failed, mcpCallFailureMessage(previewed.cause, m));
      return;
    }
    const plan = previewed.value;
    if (!explain(plan)) return;
    const lines = mcpPlanLines(plan, inventory.tools, m).join("\n");
    const confirmed = await confirm({
      title,
      message: again
        ? `${gt`A config file changed since the last look. This is the new plan.`}\n\n${lines}`
        : lines,
      confirmText: mcpActionLabel(verb, m),
      destructive: verb === "remove" || verb === "remove-everywhere",
    });
    if (!confirmed) return;

    setPending(mcpActionKey(action));
    const applied = await apply({
      environmentId,
      input: { action, fingerprint: plan.fingerprint },
    });
    setPending(null);
    if (applied._tag !== "Success") {
      Dialog.alert(failed, mcpCallFailureMessage(applied.cause, m));
      return;
    }
    const outcome = applied.value;
    if (outcome.kind === "applied") {
      setNotice(mcpAppliedMessage(verb, row.name, tool, m));
    } else if (outcome.kind === "changed" || explain(outcome.preview)) {
      await change(inventory, row, action, true);
    }
  };

  const undoLast = async (lastChange: NonNullable<McpServerInventory["lastChange"]>) => {
    const confirmed = await confirm({
      title: gt`Undo the last change?`,
      message: lastChange.title,
      confirmText: gt({ context: "button: reverse the last MCP server change" })`Undo`,
    });
    if (!confirmed) return;
    setPending("undo");
    const result = await undo({ environmentId, input: {} });
    setPending(null);
    if (result._tag === "Success") setNotice(mcpUndoMessage(result.value, m));
    else Dialog.alert(gt`Nothing was undone`, mcpCallFailureMessage(result.cause, m));
  };

  return {
    canManage,
    pending,
    notice,
    dismissNotice: () => setNotice(null),
    change: (inventory: McpServerInventory, row: McpServerRow, action: McpServerAction) =>
      void change(inventory, row, action),
    undoLast: (lastChange: NonNullable<McpServerInventory["lastChange"]>) =>
      void undoLast(lastChange),
  };
}
