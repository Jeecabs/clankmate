import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  fetchSource,
  findSkills,
  parseSource,
  planInstall,
  planUpdate,
} from "@t3tools/skills/install";
import { commit, lastUndoable, undoLast } from "@t3tools/skills/journal";
import { describeOp } from "@t3tools/skills/ops";
import {
  PlanError,
  planDelete,
  planFixAll,
  planSet,
  planShare,
  type Outcome,
} from "@t3tools/skills/plan";
import { makeContext, tildify, type Context, type ProviderId } from "@t3tools/skills/providers";
import {
  needsAttention,
  scan,
  type CellKind,
  type Inventory,
  type Row,
} from "@t3tools/skills/scan";

const USAGE = `Manage agent skills across Claude Code, Codex, agy and Pi.

Usage
  t3-skills                        open the manager
  t3-skills list [--json]          show which tool loads which skill
  t3-skills doctor [--fix]         find broken links, duplicates and bad SKILL.md files
  t3-skills on <skill...>          turn skills on for Claude, Codex, agy and Pi (or --for)
  t3-skills off <skill...>         turn skills off everywhere (or --for codex,pi)
  t3-skills share <skill>          keep one copy in ~/.agents/skills and link every tool to it
  t3-skills install <source>       install from owner/repo[/path], a git URL or a folder
  t3-skills update [skill...]      re-fetch skills installed from git
  t3-skills remove <skill>         delete a skill from every tool (it goes to the trash)
  t3-skills undo                   undo the last change

Options
  --for <tools>     claude, codex, agy, pi, gemini, antigravity (comma separated)
  --only <skills>   install only these skills from a source with several
  --prefer <copy>   for share: store, or the tool whose copy should win
  --link            install a local folder as a link instead of a copy
  --yes             run changes that move folders without asking
  --dry-run         print what would change and stop
  --json            machine-readable output for list and doctor
  --home <dir>      treat <dir> as the home folder, to try things on a sandbox
`;

const KIND_MARK: Record<CellKind, string> = {
  on: "●",
  own: "◆",
  drift: "◆!",
  twice: "◎",
  broken: "✕",
  off: "·",
  denied: "○",
};

class UsageError extends Error {}

function findRow(inv: Inventory, name: string): Row {
  const row = inv.rows.find((candidate) => candidate.name === name);
  if (!row) throw new UsageError(`No skill named ${name}. Run t3-skills list to see them.`);
  return row;
}

/** Without --for, turning on targets the main tools; turning off reaches every folder. */
function providerIds(inv: Inventory, value: string | undefined, everywhere = false): ProviderId[] {
  if (!value)
    return inv.providers
      .filter((provider) => everywhere || !provider.optional)
      .map((provider) => provider.id);
  return value.split(",").map((raw) => {
    const id = raw.trim().toLowerCase();
    const match = inv.ctx.providers.find(
      (provider) => provider.id === id || provider.label.toLowerCase() === id,
    );
    if (!match)
      throw new UsageError(
        `Unknown tool ${raw}. Use ${inv.ctx.providers.map((provider) => provider.id).join(", ")}`,
      );
    if (!inv.providers.some((provider) => provider.id === match.id)) {
      throw new UsageError(
        `${match.label} has no skills folder on this machine (${tildify(match.dirs[0] as string, inv.ctx.home)})`,
      );
    }
    return match.id;
  });
}

interface Flags {
  readonly yes: boolean;
  readonly dryRun: boolean;
}

/** Prints the plan, then applies it unless it needs a --yes the caller did not give. */
function execute(
  ctx: Context,
  outcome: Outcome,
  flags: Flags,
  out: (line: string) => void,
): number {
  switch (outcome.kind) {
    case "noop":
      out(outcome.message);
      return 0;
    case "needs-share":
      out(`${outcome.message} Run: t3-skills share <skill>`);
      return 1;
    case "choose":
      out(outcome.title);
      for (const option of outcome.options) out(`  --prefer ${option.id}   ${option.label}`);
      return 1;
    case "plan": {
      const { plan } = outcome;
      out(plan.title);
      for (const note of plan.notes) out(`  ! ${note}`);
      for (const op of plan.ops) out(`  ${describeOp(op, ctx.home)}`);
      if (flags.dryRun) return 0;
      if (plan.confirm && !flags.yes) {
        out("This moves folders or rewrites several files. Run again with --yes to do it.");
        return 1;
      }
      commit(plan, ctx.dataDir);
      out("Done. t3-skills undo reverses it.");
      return 0;
    }
  }
}

function listRows(inv: Inventory, out: (line: string) => void): void {
  const nameWidth = Math.min(36, Math.max(5, ...inv.rows.map((row) => row.name.length)));
  const widths = inv.providers.map((provider) => Math.max(provider.label.length, 2));
  out(
    `${"Skill".padEnd(nameWidth)}  ${inv.providers.map((provider, index) => provider.label.padEnd(widths[index] as number)).join("  ")}`,
  );
  for (const row of inv.rows) {
    const cells = inv.providers.map((provider, index) =>
      KIND_MARK[row.cells.get(provider.id)?.kind ?? "off"].padEnd(widths[index] as number),
    );
    out(
      `${row.name.slice(0, nameWidth).padEnd(nameWidth)}  ${cells.join("  ")}${needsAttention(row) ? "  !" : ""}`,
    );
  }
  out("");
  out(
    "● uses the store  ◆ own copy  ◆! own copy that differs  ◎ loaded twice  ✕ broken  ○ turned off in config  · off",
  );
}

function rowJson(inv: Inventory, row: Row) {
  return {
    name: row.name,
    description: row.meta.description ?? null,
    store: row.store?.path ?? null,
    source: row.source ?? null,
    tools: Object.fromEntries(
      inv.providers.map((provider) => {
        const cell = row.cells.get(provider.id);
        return [provider.id, { state: cell?.kind ?? "off", loads: cell?.loads ?? [] }];
      }),
    ),
    issues: row.issues.map((issue) => ({
      level: issue.level,
      text: issue.text,
      ...(issue.provider ? { tool: issue.provider } : {}),
      ...(issue.remedy ? { remedy: issue.remedy } : {}),
    })),
  };
}

export async function runCli(
  argv: readonly string[],
  out: (line: string) => void = console.log,
): Promise<number> {
  const { values, positionals } = NodeUtil.parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      for: { type: "string" },
      only: { type: "string" },
      prefer: { type: "string" },
      link: { type: "boolean", default: false },
      fix: { type: "boolean", default: false },
      yes: { type: "boolean", short: "y", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      home: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command = "tui", ...args] = positionals;
  if (values.help || command === "help") {
    out(USAGE);
    return 0;
  }
  const home = values.home ? NodePath.resolve(values.home) : NodeOS.homedir();
  const ctx = makeContext({ home, env: values.home ? {} : process.env });
  const flags = { yes: values.yes, dryRun: values["dry-run"] };
  try {
    if (command === "tui") {
      const { runTui } = await import("./tui/main.ts");
      await runTui(ctx, process.cwd());
      return 0;
    }
    const inv = scan(ctx);
    switch (command) {
      case "list":
      case "ls":
        if (values.json)
          out(
            JSON.stringify(
              inv.rows.map((row) => rowJson(inv, row)),
              null,
              2,
            ),
          );
        else listRows(inv, out);
        return 0;
      case "doctor": {
        const problems = inv.rows.filter(needsAttention);
        if (values.json) {
          out(
            JSON.stringify(
              {
                problems: problems.map((row) => rowJson(inv, row)),
                configErrors: inv.configErrors,
                staleDenies: inv.staleDenies,
              },
              null,
              2,
            ),
          );
        } else {
          for (const error of inv.configErrors) out(`✕ ${error}`);
          for (const stale of inv.staleDenies)
            out(`! ${stale.provider} config turns off ${stale.name}, which no longer exists`);
          for (const row of problems) {
            out(row.name);
            for (const issue of row.issues) {
              if (issue.level === "info") continue;
              const remedy =
                issue.remedy === "fix"
                  ? "  (doctor --fix)"
                  : issue.remedy === "share"
                    ? `  (share ${row.name})`
                    : "";
              out(`  ${issue.level === "error" ? "✕" : "!"} ${issue.text}${remedy}`);
            }
          }
          if (
            problems.length === 0 &&
            inv.configErrors.length === 0 &&
            inv.staleDenies.length === 0
          )
            out("Every skill looks healthy.");
        }
        if (!values.fix) return problems.length > 0 ? 1 : 0;
        return execute(ctx, planFixAll(inv), flags, out);
      }
      case "on":
      case "off": {
        if (args.length === 0)
          throw new UsageError(`Name at least one skill: t3-skills ${command} <skill>`);
        const ids = providerIds(inv, values.for, command === "off");
        let status = 0;
        for (const name of args) {
          status = Math.max(
            status,
            execute(
              ctx,
              planSet(scan(ctx), findRow(scan(ctx), name), ids, command === "on"),
              flags,
              out,
            ),
          );
        }
        return status;
      }
      case "share": {
        const name = args[0];
        if (!name) throw new UsageError("Name the skill to share");
        const prefer = values.prefer as ProviderId | "store" | undefined;
        return execute(ctx, planShare(inv, findRow(inv, name), prefer), flags, out);
      }
      case "remove":
      case "rm": {
        const name = args[0];
        if (!name) throw new UsageError("Name the skill to remove");
        return execute(ctx, planDelete(inv, findRow(inv, name)), flags, out);
      }
      case "install":
      case "add": {
        const input = args[0];
        if (!input) throw new UsageError("Give a source: owner/repo, a git URL or a folder");
        const source = parseSource(input, process.cwd(), home);
        const fetched = await fetchSource(source);
        try {
          let found = findSkills(fetched.root, source.subpath);
          if (values.only) {
            const only = new Set(values.only.split(",").map((name) => name.trim()));
            found = found.filter((skill) => only.has(skill.name));
          }
          if (found.length === 0) throw new UsageError(`No SKILL.md found in ${input}`);
          return execute(
            ctx,
            planInstall(inv, source, fetched, found, providerIds(inv, values.for), {
              link: values.link,
            }),
            flags,
            out,
          );
        } finally {
          fetched.cleanup();
        }
      }
      case "update": {
        const names =
          args.length > 0 ? args : inv.rows.filter((row) => row.source).map((row) => row.name);
        if (names.length === 0) {
          out("No skills were installed from git, so there is nothing to update.");
          return 0;
        }
        const { outcome, checks, cleanup } = await planUpdate(inv, names);
        try {
          for (const check of checks)
            out(`${check.name}: ${check.status}${check.detail ? ` (${check.detail})` : ""}`);
          return execute(ctx, outcome, flags, out);
        } finally {
          cleanup();
        }
      }
      case "undo": {
        const last = lastUndoable(ctx.dataDir);
        if (!last) {
          out("Nothing to undo.");
          return 0;
        }
        undoLast(ctx.dataDir);
        out(`Undid: ${last.title}`);
        return 0;
      }
      default:
        throw new UsageError(`Unknown command ${command}\n\n${USAGE}`);
    }
  } catch (error) {
    if (error instanceof UsageError || error instanceof PlanError) {
      out(error.message);
      return 2;
    }
    throw error;
  }
}
