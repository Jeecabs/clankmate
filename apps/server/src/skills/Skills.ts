/**
 * The skills manager for this machine: every skill in ~/.agents/skills and each agent tool's own
 * skill folder, and the links and config entries that decide which tool loads which skill. The
 * filesystem work lives in @t3tools/skills, which the `t3-skills` CLI shares, so both keep one
 * journal and either can undo the other's last change.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import {
  SkillsError,
  type SkillAction,
  type SkillApplyInput,
  type SkillApplyResult,
  type SkillFile,
  type SkillFileInput,
  type SkillInventory,
  type SkillPreview,
  type SkillSourceContents,
  type SkillSourceInput,
  type SkillUndoResult,
} from "@t3tools/contracts/skills";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { applyAction, inspectSource, planAction, undoLastChange } from "@t3tools/skills/actions";
import { PlanError } from "@t3tools/skills/plan";
import { makeContext, tildify } from "@t3tools/skills/providers";
import { scan } from "@t3tools/skills/scan";
import { inventoryView, outcomeView, readSkillFile } from "@t3tools/skills/view";

export class Skills extends Context.Service<
  Skills,
  {
    /** Every skill and what each agent tool loads for it, scanned afresh. */
    readonly list: Effect.Effect<SkillInventory, SkillsError>;
    readonly readFile: (input: SkillFileInput) => Effect.Effect<SkillFile, SkillsError>;
    /** What an action would change; nothing on disk moves. */
    readonly preview: (action: SkillAction) => Effect.Effect<SkillPreview, SkillsError>;
    /** Plans the action again and applies it unless it no longer matches `fingerprint`. */
    readonly apply: (input: SkillApplyInput) => Effect.Effect<SkillApplyResult, SkillsError>;
    readonly undo: Effect.Effect<SkillUndoResult, SkillsError>;
    /** Lists the skills a GitHub repo, git URL or folder holds, for choosing what to install. */
    readonly inspectSource: (
      input: SkillSourceInput,
    ) => Effect.Effect<SkillSourceContents, SkillsError>;
  }
>()("t3/skills/Skills") {}

type Operation = SkillsError["operation"];

function failure(operation: Operation) {
  return (cause: unknown) =>
    cause instanceof PlanError
      ? new SkillsError({
          operation,
          reason: cause.message.startsWith("No skill named") ? "not-found" : "refused",
          detail: cause.message,
          cause,
        })
      : new SkillsError({
          operation,
          reason: "failed",
          detail: "The skill folders could not be read or changed.",
          cause,
        });
}

const make = Effect.gen(function* () {
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  // Changes run one at a time so a plan is never built from a scan another change just staled.
  const writeLock = yield* Semaphore.make(1);
  const context = () => makeContext({ home, env: environment });

  const list = Effect.fn("Skills.list")(function* () {
    return yield* Effect.try({
      try: () => inventoryView(scan(context())),
      catch: failure("list"),
    });
  });

  const readFile = Effect.fn("Skills.readFile")(function* (input: SkillFileInput) {
    const file = yield* Effect.try({
      try: () => {
        const inv = scan(context());
        const row = inv.rows.find((candidate) => candidate.name === input.name);
        const text = readSkillFile(inv, input.name);
        return row?.metaPath && text !== undefined
          ? { path: tildify(row.metaPath, home), text }
          : undefined;
      },
      catch: failure("read"),
    });
    if (file) return file;
    return yield* new SkillsError({
      operation: "read",
      reason: "not-found",
      detail: `${input.name} has no readable SKILL.md`,
    });
  });

  const preview = Effect.fn("Skills.preview")(function* (action: SkillAction) {
    return yield* Effect.tryPromise({
      try: async () => {
        const planned = await planAction(context(), action, home);
        try {
          return outcomeView(planned.outcome, home);
        } finally {
          planned.cleanup();
        }
      },
      catch: failure("preview"),
    });
  });

  const apply = Effect.fn("Skills.apply")(function* (input: SkillApplyInput) {
    const result = yield* Effect.tryPromise({
      try: () => applyAction(context(), input.action, home, input.fingerprint),
      catch: failure("apply"),
    });
    if (result.kind !== "not-a-plan") return result;
    return { kind: "not-a-plan" as const, preview: outcomeView(result.outcome, home) };
  }, writeLock.withPermits(1));

  const undo = Effect.fn("Skills.undo")(function* () {
    const entry = yield* Effect.try({
      try: () => undoLastChange(context()),
      catch: failure("undo"),
    });
    return entry ? { title: entry.title.replace(/^Undo: /, "") } : {};
  }, writeLock.withPermits(1));

  const inspect = Effect.fn("Skills.inspectSource")(function* (input: SkillSourceInput) {
    return yield* Effect.tryPromise({
      try: () => inspectSource(context(), input.source, home),
      catch: failure("inspect"),
    });
  });

  return Skills.of({
    list: list(),
    readFile,
    preview,
    apply,
    undo: undo(),
    inspectSource: inspect,
  });
});

export const layer = Layer.effect(Skills, make);
