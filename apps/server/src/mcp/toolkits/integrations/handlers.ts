import type { IntegrationError } from "@t3tools/contracts/integration";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as Integrations from "../../../integrations/Integrations.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { IntegrationsToolkit } from "./tools.ts";

const CALLER_MISTAKES: ReadonlySet<IntegrationError["reason"]> = new Set([
  "unknown-integration",
  "unknown-tool",
  "wrong-scope",
]);

const failure = (error: IntegrationError) =>
  new OrchestratorMcpFailure({
    code: CALLER_MISTAKES.has(error.reason) ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(IntegrationsToolkit, {
  t3_integration_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const integrations = yield* Integrations.Integrations;
      const snapshot = yield* integrations.snapshot;
      return {
        integrations: snapshot.integrations.map((integration) => ({
          id: integration.id,
          name: integration.name,
          ...(integration.description === undefined
            ? {}
            : { description: integration.description }),
          state: integration.state,
          ...(integration.message === undefined ? {} : { message: integration.message }),
          // A custom view is a page for a person; an agent cannot read it.
          views: integration.views
            .filter((view) => view.layout === "list")
            .map(({ id, title, inbox }) => ({ id, title, inbox })),
          actions: integration.actions
            .filter((action) => action.scope !== "manage")
            .map(({ id, title, kind, hint, fields }) => ({
              id,
              title,
              kind,
              ...(hint === undefined ? {} : { hint }),
              ...(fields === undefined ? {} : { fields }),
            })),
        })),
      };
    }),
  ),
  t3_integration_view: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const integrations = yield* Integrations.Integrations;
      const { items, summary, empty } = yield* integrations
        .view(input)
        .pipe(Effect.mapError(failure));
      return {
        items,
        ...(summary === undefined ? {} : { summary }),
        ...(empty === undefined ? {} : { empty }),
      };
    }),
  ),
  t3_integration_item: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const integrations = yield* Integrations.Integrations;
      return yield* integrations.item(input).pipe(Effect.mapError(failure));
    }),
  ),
  t3_integration_run: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      const integrations = yield* Integrations.Integrations;
      const snapshot = yield* integrations.snapshot;
      const action = snapshot.integrations
        .find((integration) => integration.id === input.integration)
        ?.actions.find((known) => known.id === input.action);
      // Manage actions change what is installed on the machine, which only a person may ask for.
      if (action?.scope === "manage") {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "Setting up or removing an integration is for a person, on T3 Code's Integrations page.",
        });
      }
      // The service refuses an action whose scope has changed since the snapshot.
      return yield* integrations
        .run(action?.scope === "read" ? "read" : "operate", input)
        .pipe(Effect.mapError(failure));
    }),
  ),
});
