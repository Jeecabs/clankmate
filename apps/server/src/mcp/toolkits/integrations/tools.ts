import {
  IntegrationActionField,
  IntegrationActionKind,
  IntegrationActionResult,
  IntegrationItem,
  IntegrationItemDetail,
  IntegrationItemInput,
  IntegrationRunInput,
  IntegrationState,
  IntegrationViewInput,
} from "@t3tools/contracts/integration";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as Integrations from "../../../integrations/Integrations.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    Integrations.Integrations,
  ],
};

const IntegrationListTool = Tool.make("t3_integration_list", {
  ...shared,
  description:
    "List this environment's integrations, the outside tools on T3 Code's Integrations page such as Intercom, with each one's state, views and actions.",
  success: Schema.Struct({
    integrations: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        description: Schema.optionalKey(Schema.String),
        state: IntegrationState,
        message: Schema.optionalKey(Schema.String),
        views: Schema.Array(
          Schema.Struct({ id: Schema.String, title: Schema.String, inbox: Schema.Boolean }),
        ),
        actions: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            kind: IntegrationActionKind,
            hint: Schema.optionalKey(Schema.String),
            fields: Schema.optionalKey(Schema.Array(IntegrationActionField)),
          }),
        ),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "List integrations")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const IntegrationViewTool = Tool.make("t3_integration_view", {
  ...shared,
  description: "Read the items in one view of an integration from `t3_integration_list`.",
  parameters: IntegrationViewInput,
  success: Schema.Struct({
    items: Schema.Array(IntegrationItem),
    summary: Schema.optionalKey(Schema.String),
    empty: Schema.optionalKey(Schema.String),
  }),
})
  .annotate(Tool.Title, "Read integration view")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const IntegrationItemTool = Tool.make("t3_integration_item", {
  ...shared,
  description: "Read one integration item by its `ref`: its details and timeline.",
  parameters: IntegrationItemInput,
  success: IntegrationItemDetail,
})
  .annotate(Tool.Title, "Read integration item")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const IntegrationRunTool = Tool.make("t3_integration_run", {
  ...shared,
  description:
    "Run an action from `t3_integration_list`. `ref` names the item it acts on, `text` is what a `reply` says, and `values` answers the action's `fields` by name. An item's `actions` lists the ones that apply to it. Setting up or removing an integration is for a person.",
  parameters: IntegrationRunInput,
  success: IntegrationActionResult,
})
  .annotate(Tool.Title, "Run integration action")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

export const IntegrationsToolkit = Toolkit.make(
  IntegrationListTool,
  IntegrationViewTool,
  IntegrationItemTool,
  IntegrationRunTool,
);
