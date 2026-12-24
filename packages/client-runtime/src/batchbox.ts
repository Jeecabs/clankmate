import {
  BatchboxError,
  type BatchboxSavings,
  type BatchboxStatus,
} from "@t3tools/contracts/batchbox";
import { formatCount, formatTokens } from "@t3tools/shared/usageFormat";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { errorDisplayMessage } from "./errors/translatable.ts";
import { formatDataSize } from "./work-log/toolScript.ts";

const isBatchboxError = Schema.is(BatchboxError);

export type BatchboxOfferAction = "install" | "add" | "update";

/** What Settings → Tools can do about batchbox, or null once there is nothing left to do. */
export function batchboxOfferAction(status: BatchboxStatus | null): BatchboxOfferAction | null {
  if (status === null || !status.supported) return null;
  if (status.installed === undefined) return "install";
  // Adding it updates an old copy too.
  if (status.addedAs === undefined) return "add";
  return status.outdated ? "update" : null;
}

/** The offer's row in Settings → Tools, and what its button says before, during and after. */
export function batchboxOfferCopy(
  action: BatchboxOfferAction,
  { installed, availableVersion: version }: BatchboxStatus,
  resolve: M = mSource,
) {
  switch (action) {
    case "install":
      return {
        description: resolve(
          msg`Agents with full access can make several tool calls in one script, and only its result reaches the thread. Installs version ${{ version }} from GitHub.`,
        ),
        action: resolve(msg("Install")),
        pending: resolve(msg("Installing…")),
        done: resolve(msg("batchbox is ready. New threads with full access can use it.")),
        failed: resolve(msg("Couldn't install batchbox")),
      };
    case "add":
      return {
        description: resolve(
          msg(
            "Agents with full access can make several tool calls in one script, and only its result reaches the thread. It's already on this machine.",
          ),
        ),
        action: resolve(msg({ context: "verb, gives agents a tool" })`Add`),
        pending: resolve(msg("Adding…")),
        done: resolve(msg("batchbox is ready. New threads with full access can use it.")),
        failed: resolve(msg("Couldn't add batchbox")),
      };
    case "update":
      return {
        description:
          installed?.version === undefined
            ? resolve(msg`Version ${{ version }} is available.`)
            : resolve(
                msg`Version ${{ version }} is available. This machine has ${{ installed: installed.version }}.`,
              ),
        action: resolve(msg({ context: "verb" })`Update`),
        pending: resolve(msg("Updating…")),
        done: resolve(msg`batchbox ${{ version }} is ready. New threads will use it.`),
        failed: resolve(msg("Couldn't update batchbox")),
      };
  }
}

export function batchboxFailureText(error: unknown, resolve: M = mSource): string {
  if (isBatchboxError(error)) {
    // The installer's last line says what went wrong, such as a failed download.
    const reason = error.output?.trim().split("\n").at(-1);
    if (reason) return reason;
    if (error.reason === "busy") return resolve(msg("It's already being installed."));
  }
  return errorDisplayMessage(error, resolve) ?? resolve(msg("Something went wrong."));
}

/** Two figures are all an estimate can carry: 11,234 tokens reads as 11k. */
export const roundEstimate = (tokens: number) => Number(tokens.toPrecision(2));

/** batchbox's part of the Usage page, which shows even when it comes to a loss. */
export function batchboxUsageCopy(savings: BatchboxSavings, resolve: M = mSource, locale?: string) {
  const tokens = formatTokens(roundEstimate(savings.keptOutTokens), locale);
  return {
    figures: [
      {
        key: "kept-out",
        label: resolve(msg("Tokens kept out")),
        value: resolve(msg`about ${{ tokens }}`),
      },
      {
        key: "scripts",
        label: resolve(msg("Scripts")),
        value: formatCount(savings.scripts, locale),
      },
      {
        key: "calls",
        label: resolve(msg("Calls inside them")),
        value: formatCount(savings.calls, locale),
      },
      {
        key: "read",
        label: resolve(msg({ context: "amount of data scripts read" })`Read`),
        value: formatDataSize(savings.readBytes, resolve, locale),
      },
      {
        key: "returned",
        label: resolve(msg({ context: "amount of data scripts returned" })`Returned`),
        value: formatDataSize(savings.returnedBytes, resolve, locale),
      },
    ],
    note: resolve(
      msg(
        "Tokens kept out is an estimate, less what batchbox itself takes up in each thread that has it.",
      ),
    ),
  };
}
