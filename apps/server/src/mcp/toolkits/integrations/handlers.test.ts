import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type IntegrationActionScope,
  IntegrationError,
  type IntegrationRunInput,
  type IntegrationSummary,
} from "@t3tools/contracts/integration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Integrations } from "../../../integrations/Integrations.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as IntegrationsHandlers from "./handlers.ts";
import { IntegrationsToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:integrations");
const threadId = ThreadId.make("thread:integrations");

const RADIO = {
  id: "radio",
  name: "Radio",
  state: "ready",
  steps: [],
  installable: true,
  views: [
    { id: "sessions", title: "Sessions", layout: "list", inbox: false },
    { id: "map", title: "Map", layout: "custom", inbox: false },
  ],
  actions: [
    { id: "send", title: "Send", kind: "reply", scope: "operate", hint: "Wakes the session." },
    { id: "brief", title: "Start a thread", kind: "starter", scope: "read" },
    { id: "install", title: "Set up", kind: "setup", scope: "manage" },
  ],
  inbox: [],
} satisfies IntegrationSummary;

const scopeOf = (
  client: McpInvocationContext.McpInvocationContext["Service"]["client"],
): McpInvocationContext.McpInvocationContext["Service"] => ({
  environmentId,
  requestNamespace: "provider:integrations",
  thread:
    client === undefined
      ? {
          threadId,
          providerSessionId: "provider:integrations",
          providerInstanceId: ProviderInstanceId.make("codex"),
        }
      : undefined,
  client,
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
});

const last = <A, E, R, E2, R2>(
  stream: Effect.Effect<Stream.Stream<{ readonly result: A }, E2, R2>, E, R>,
) =>
  stream.pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );

const list = Effect.gen(function* () {
  const toolkit = yield* IntegrationsToolkit;
  return yield* last(toolkit.handle("t3_integration_list", {}));
});

const view = (id: string) =>
  Effect.gen(function* () {
    const toolkit = yield* IntegrationsToolkit;
    return yield* last(toolkit.handle("t3_integration_view", { integration: "radio", view: id }));
  });

const run = (input: IntegrationRunInput) =>
  Effect.gen(function* () {
    const toolkit = yield* IntegrationsToolkit;
    return yield* last(toolkit.handle("t3_integration_run", input));
  });

const provided = (
  scope: McpInvocationContext.McpInvocationContext["Service"],
  ran: Array<readonly [IntegrationActionScope, IntegrationRunInput]>,
) =>
  Effect.provide(
    McpToolAccess.HandlersLayer.layer(IntegrationsHandlers.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
          }),
          Layer.mock(Integrations)({
            snapshot: Effect.succeed({ integrations: [RADIO] }),
            view: (input) =>
              input.view === "sessions"
                ? Effect.succeed({
                    items: [{ ref: "s1", title: "api-worker" }],
                    summary: "1 session",
                    data: { hidden: true },
                  })
                : Effect.fail(
                    new IntegrationError({
                      integration: input.integration,
                      reason: "unknown-tool",
                    }),
                  ),
            run: (scope, input) =>
              Effect.sync(() => {
                ran.push([scope, input]);
                return { message: "Sent." };
              }),
          }),
        ),
      ),
    ),
  );

it.effect("lists what an agent can read and run, and reads a view without its page data", () => {
  const ran: Array<readonly [IntegrationActionScope, IntegrationRunInput]> = [];
  return Effect.gen(function* () {
    expect(yield* list).toEqual({
      integrations: [
        {
          id: "radio",
          name: "Radio",
          state: "ready",
          views: [{ id: "sessions", title: "Sessions", inbox: false }],
          actions: [
            { id: "send", title: "Send", kind: "reply", hint: "Wakes the session." },
            { id: "brief", title: "Start a thread", kind: "starter" },
          ],
        },
      ],
    });
    expect(yield* view("sessions")).toEqual({
      items: [{ ref: "s1", title: "api-worker" }],
      summary: "1 session",
    });
    expect(yield* view("map")).toMatchObject({ code: "invalid_request" });
  }).pipe(provided(scopeOf(undefined), ran));
});

it.effect("runs an action under the scope it declares and never a manage action", () => {
  const ran: Array<readonly [IntegrationActionScope, IntegrationRunInput]> = [];
  return Effect.gen(function* () {
    const send = { integration: "radio", action: "send", ref: "s1", text: "hello" };
    expect(yield* run(send)).toEqual({ message: "Sent." });
    yield* run({ integration: "radio", action: "brief", ref: "s1" });
    expect(yield* run({ integration: "radio", action: "install" })).toMatchObject({
      code: "capability_denied",
    });
    expect(ran).toEqual([
      ["operate", send],
      ["read", { integration: "radio", action: "brief", ref: "s1" }],
    ]);
  }).pipe(provided(scopeOf(undefined), ran));
});

it.effect("lets a read-only client look but not run", () => {
  const ran: Array<readonly [IntegrationActionScope, IntegrationRunInput]> = [];
  const client = { access: "read-only" } as NonNullable<
    McpInvocationContext.McpInvocationContext["Service"]["client"]
  >;
  return Effect.gen(function* () {
    expect(yield* list).toMatchObject({ integrations: [{ id: "radio" }] });
    expect(
      yield* run({ integration: "radio", action: "send", ref: "s1", text: "hello" }),
    ).toMatchObject({ code: "capability_denied" });
    expect(ran).toEqual([]);
  }).pipe(provided(scopeOf(client), ran));
});
