import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";

import {
  fetchSource,
  findSkills,
  parseSource,
  planInstall,
  planUpdate,
  type Fetched,
  type Found,
  type Source,
} from "@t3tools/skills/install";
import { commit, lastUndoable, undoLast } from "@t3tools/skills/journal";
import { describeOp, type Plan } from "@t3tools/skills/ops";
import {
  PlanError,
  planDelete,
  planFix,
  planFixAll,
  planNew,
  planShare,
  planToggle,
  planToggleRow,
  type Outcome,
} from "@t3tools/skills/plan";
import { tildify, type Context, type Provider } from "@t3tools/skills/providers";
import {
  needsAttention,
  scan,
  type Cell,
  type CellKind,
  type Inventory,
  type Row,
} from "@t3tools/skills/scan";
import { isValidSkillName, skillTemplate } from "@t3tools/skills/skillFile";
import { fit, fitRight, style, truncate, width, wrap } from "./text.ts";
import type { Key } from "./term.ts";

export interface Io {
  suspend<T>(run: () => T): T;
  quit(): void;
  redraw(): void;
}

type Overlay =
  | { kind: "confirm"; plan: Plan; scroll: number; onYes: () => void }
  | {
      kind: "choose";
      title: string;
      options: ReadonlyArray<{ label: string; run: () => void }>;
      cursor: number;
    }
  | {
      kind: "pick";
      title: string;
      items: Array<{ label: string; detail?: string; checked: boolean }>;
      cursor: number;
      onDone: (checked: boolean[]) => void;
    }
  | { kind: "input"; label: string; value: string; onSubmit: (value: string) => void }
  | { kind: "view"; title: string; lines: string[]; scroll: number }
  | { kind: "help"; scroll: number };

interface Status {
  readonly text: string;
  readonly tone: "info" | "ok" | "error";
}

export interface State {
  inv: Inventory;
  cursor: number;
  column: number;
  scroll: number;
  filter: string;
  filtering: boolean;
  problemsOnly: boolean;
  overlay?: Overlay | undefined;
  status?: Status | undefined;
  busy?: string | undefined;
}

const GLYPH: Record<CellKind, string> = {
  on: style.green("●"),
  own: style.cyan("◆"),
  drift: style.yellow("◆"),
  twice: style.yellow("◎"),
  broken: style.red("✕"),
  off: style.gray("·"),
  denied: style.gray("○"),
};

const LEGEND = `${GLYPH.on} uses the store  ${GLYPH.own} own copy  ${GLYPH.drift} own copy that differs  ${GLYPH.twice} loaded twice  ${GLYPH.broken} broken  ${GLYPH.denied} turned off in config  ${GLYPH.off} off`;

export function visibleRows(state: State): Row[] {
  const words = state.filter.toLowerCase().split(/\s+/).filter(Boolean);
  return state.inv.rows.filter((row) => {
    if (state.problemsOnly && !needsAttention(row)) return false;
    const haystack = `${row.name} ${row.meta.description ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

function cellPhrase(inv: Inventory, provider: Provider, row: Row, cell: Cell): string {
  const t = (value: string) => tildify(value, inv.ctx.home);
  const own = cell.entries.find((entry) => !entry.broken);
  const configName = provider.deny ? NodePath.basename(provider.deny.file) : "config";
  switch (cell.kind) {
    case "on":
      if (own) return `linked at ${t(own.path)}`;
      return "reads ~/.agents/skills";
    case "own":
      return own?.isLink
        ? `links to ${t(own.realPath ?? "")}`
        : `own copy at ${t(own?.path ?? "")}`;
    case "drift":
      return own?.isLink
        ? `links to ${t(own.realPath ?? "")}, which differs from the store`
        : `own copy at ${t(own?.path ?? "")}, differs from the store`;
    case "twice": {
      const places = cell.entries.filter((entry) => !entry.broken).map((entry) => t(entry.path));
      if (provider.readsStore && row.store && !cell.denied) places.push(t(inv.ctx.storeDir));
      return `loads it twice, from ${places.join(" and ")}`;
    }
    case "broken":
      return `broken link at ${t(cell.entries.find((entry) => entry.broken)?.path ?? "")}`;
    case "denied":
      return `turned off in ${configName}`;
    case "off":
      return row.store || provider.readsStore ? "off" : "off (not in the store yet)";
  }
}

function selectedRow(state: State): Row | undefined {
  return visibleRows(state)[state.cursor];
}

function renderDetail(
  state: State,
  row: Row | undefined,
  columns: number,
  height: number,
): string[] {
  const lines: string[] = [];
  if (!row) {
    lines.push(style.dim(state.filter ? "  No skill matches the filter" : "  No skills found"));
    return lines;
  }
  const inv = state.inv;
  const inner = columns - 4;
  const source = row.source ? style.dim(`  from ${row.source.source}`) : "";
  lines.push(`  ${style.bold(row.name)}${source}`);
  const description = row.meta.description;
  if (description)
    for (const line of wrap(description, inner).slice(0, 2)) lines.push(`  ${style.dim(line)}`);
  else lines.push(`  ${style.red("No description")}`);
  const labelWidth = Math.max(...inv.providers.map((provider) => width(provider.label)), 5) + 2;
  lines.push(
    `  ${fit("Store", labelWidth)}${row.store ? tildify(row.store.path, inv.ctx.home) : style.yellow("not in ~/.agents/skills")}`,
  );
  for (const provider of inv.providers) {
    const cell = row.cells.get(provider.id);
    if (!cell) continue;
    const glyph = GLYPH[cell.kind];
    lines.push(
      `  ${fit(provider.label, labelWidth)}${glyph} ${truncate(cellPhrase(inv, provider, row, cell), inner - labelWidth - 2)}`,
    );
  }
  if (row.issues.length > 0) lines.push("");
  for (const issue of row.issues) {
    const mark =
      issue.level === "error"
        ? style.red("✕")
        : issue.level === "warn"
          ? style.yellow("!")
          : style.blue("i");
    const hint =
      issue.remedy === "fix"
        ? style.dim("  f fixes it")
        : issue.remedy === "share"
          ? style.dim("  m shares it")
          : "";
    lines.push(`  ${mark} ${truncate(issue.text, inner - 16)}${hint}`);
  }
  if (lines.length > height) {
    const kept = lines.slice(0, height - 1);
    kept.push(style.dim(`  … ${lines.length - height + 1} more`));
    return kept;
  }
  return lines;
}

const HINTS = [
  ["space", "toggle"],
  ["a", "all tools"],
  ["f", "fix"],
  ["m", "share"],
  ["enter", "read"],
  ["e", "edit"],
  ["i", "install"],
  ["/", "filter"],
  ["u", "undo"],
  ["?", "help"],
  ["q", "quit"],
] as const;

function footer(state: State, columns: number): string {
  if (state.busy) return style.yellow(` ${state.busy}`);
  if (state.filtering)
    return ` ${style.bold("/")}${state.filter}${style.inverse(" ")}  ${style.dim("enter keeps it  esc clears it")}`;
  if (state.status) {
    const tone =
      state.status.tone === "error"
        ? style.red
        : state.status.tone === "ok"
          ? style.green
          : (text: string) => text;
    return ` ${tone(truncate(state.status.text, columns - 2))}`;
  }
  let out = "";
  let used = 1;
  for (const [key, label] of HINTS) {
    const size = width(key) + width(label) + 3;
    if (used + size > columns) break;
    out += ` ${style.bold(key)} ${style.dim(label)} `;
    used += size;
  }
  return " " + out.trimStart();
}

function renderList(state: State, columns: number, height: number): string[] {
  const inv = state.inv;
  const rows = visibleRows(state);
  const cellWidth = (provider: Provider) => Math.max(width(provider.label), 3) + 2;
  const cellsWidth = inv.providers.reduce((sum, provider) => sum + cellWidth(provider), 0);
  const nameWidth = Math.min(32, Math.max(12, ...rows.map((row) => width(row.name) + 2)));
  const descWidth = Math.max(0, columns - 2 - nameWidth - cellsWidth - 1);
  const header =
    "  " +
    fit(style.bold("Skill"), nameWidth) +
    fit(descWidth >= 12 ? style.bold("Description") : "", descWidth) +
    " " +
    inv.providers
      .map((provider, index) => {
        const label = fitRight(provider.label, cellWidth(provider) - 1) + " ";
        return index === state.column
          ? style.underline(style.bold(label.trimEnd())) + " "
          : style.dim(label);
      })
      .join("");
  const lines = [header];
  if (state.cursor < state.scroll) state.scroll = state.cursor;
  if (state.cursor >= state.scroll + height - 1) state.scroll = state.cursor - height + 2;
  state.scroll = Math.max(0, Math.min(state.scroll, Math.max(0, rows.length - height + 1)));
  for (const [offset, row] of rows.slice(state.scroll, state.scroll + height - 1).entries()) {
    const index = state.scroll + offset;
    const selected = index === state.cursor;
    const attention = needsAttention(row);
    const marker = selected ? style.bold("›") : attention ? style.yellow("!") : " ";
    const name = fit(row.name, nameWidth);
    const description =
      descWidth >= 12 ? fit(row.meta.description ?? "", descWidth) : " ".repeat(descWidth);
    const cells = inv.providers
      .map((provider, column) => {
        const cell = row.cells.get(provider.id);
        const glyph = cell ? GLYPH[cell.kind] : " ";
        const size = cellWidth(provider);
        const padded =
          " ".repeat(size - 3) +
          (selected && column === state.column ? style.inverse(` ${glyph} `) : ` ${glyph} `);
        return padded;
      })
      .join("");
    const body = `${marker} ${selected ? style.bold(name) : name}${style.dim(description)} ${cells}`;
    lines.push(selected ? style.selected(body) : body);
  }
  while (lines.length < height) lines.push("");
  return lines;
}

function box(
  title: string,
  body: readonly string[],
  columns: number,
  rows: number,
  footerText: string,
): string[] {
  const boxWidth = Math.min(columns - 4, 96);
  const left = " ".repeat(Math.max(0, Math.floor((columns - boxWidth) / 2)));
  const inner = boxWidth - 4;
  const room = Math.max(3, rows - 9);
  const shown =
    body.length > room
      ? [...body.slice(0, room - 1), style.dim(`… ${body.length - room + 1} more, j scrolls`)]
      : body;
  const out = [
    left + style.gray("╭" + "─".repeat(boxWidth - 2) + "╮"),
    left + style.gray("│ ") + fit(style.bold(truncate(title, inner)), inner) + style.gray(" │"),
    left + style.gray("│ ") + " ".repeat(inner) + style.gray(" │"),
    ...shown.map((line) => left + style.gray("│ ") + fit(line, inner) + style.gray(" │")),
    left + style.gray("│ ") + " ".repeat(inner) + style.gray(" │"),
    left + style.gray("│ ") + fit(style.dim(footerText), inner) + style.gray(" │"),
    left + style.gray("╰" + "─".repeat(boxWidth - 2) + "╯"),
  ];
  return out;
}

function fitAnsi(line: string, size: number): string {
  return width(line) > size ? truncate(line, size) : line;
}

const HELP = [
  ["↑ ↓  j k", "move between skills (g and G jump to the ends)"],
  ["← →  h l  tab", "choose a tool column"],
  ["space", "turn the skill on or off for the chosen tool"],
  ["1 to 6", "turn the skill on or off for that column"],
  ["a", "turn the skill on everywhere, or off everywhere if it already is"],
  ["f  F", "fix this skill, or every skill (broken links, duplicates, identical copies)"],
  ["m", "share: one copy in ~/.agents/skills that every tool links to"],
  ["enter", "read SKILL.md"],
  ["e", "edit SKILL.md in $EDITOR"],
  ["o", "open the skill's folder"],
  ["i", "install from GitHub (owner/repo), a git URL or a folder"],
  ["U", "update skills installed from git"],
  ["n", "create a new skill"],
  ["d", "delete the skill from every tool (it goes to the trash)"],
  ["u", "undo the last change, even from an earlier session"],
  ["/", "filter by name or description"],
  ["p", "show only skills that need attention"],
  ["r", "rescan"],
  ["q", "quit"],
] as const;

export function render(state: State, columns: number, rows: number): string[] {
  const inv = state.inv;
  const attention = inv.rows.filter(needsAttention).length;
  const title = ` ${style.bold("Skills")}  ${style.dim(tildify(inv.ctx.storeDir, inv.ctx.home))}`;
  const counts = `${inv.rows.length} skills${attention ? `  ${style.yellow(`${attention} need attention`)}` : ""}${
    state.problemsOnly ? style.dim("  showing problems") : ""
  }${state.filter && !state.filtering ? style.dim(`  filter "${state.filter}"`) : ""} `;
  const header = title + " ".repeat(Math.max(1, columns - width(title) - width(counts))) + counts;
  const detailHeight = Math.max(6, Math.min(inv.providers.length + 9, Math.floor(rows * 0.42)));
  const listHeight = Math.max(3, rows - detailHeight - 4);
  const lines = [header, ""];
  lines.push(...renderList(state, columns, listHeight));
  lines.push(style.gray("─".repeat(columns)));
  const detail = renderDetail(state, selectedRow(state), columns, detailHeight - 1);
  while (detail.length < detailHeight - 1) detail.push("");
  lines.push(...detail, `  ${style.dim("")}${fitAnsi(LEGEND, columns - 2)}`);
  lines.push(footer(state, columns));
  const overlay = state.overlay;
  if (overlay) {
    const panel = renderOverlay(state, overlay, columns, rows);
    if (overlay.kind === "view") return panel;
    const top = Math.max(1, Math.floor((rows - panel.length) / 2));
    for (const [index, line] of panel.entries()) if (top + index < rows) lines[top + index] = line;
  }
  return lines.slice(0, rows).map((line) => fitAnsi(line, columns));
}

function renderOverlay(state: State, overlay: Overlay, columns: number, rows: number): string[] {
  const home = state.inv.ctx.home;
  switch (overlay.kind) {
    case "confirm": {
      const body = [
        ...overlay.plan.notes.map((note) => style.yellow(note)),
        ...(overlay.plan.notes.length ? [""] : []),
        ...overlay.plan.ops.map((op) => `${style.dim("•")} ${describeOp(op, home)}`),
      ].slice(overlay.scroll);
      return box(
        overlay.plan.title,
        body,
        columns,
        rows,
        "y or enter runs it  n or esc cancels  u undoes it later",
      );
    }
    case "choose":
      return box(
        overlay.title,
        overlay.options.map((option, index) =>
          index === overlay.cursor ? style.inverse(` ${option.label} `) : ` ${option.label}`,
        ),
        columns,
        rows,
        "enter chooses  esc cancels",
      );
    case "pick": {
      const room = Math.max(3, rows - 9);
      const start = Math.max(
        0,
        Math.min(overlay.cursor - Math.floor(room / 2), overlay.items.length - room),
      );
      const body = overlay.items.slice(start, start + room).map((item, offset) => {
        const index = start + offset;
        const mark = item.checked ? style.green("[x]") : style.dim("[ ]");
        const text = `${mark} ${item.label}${item.detail ? style.dim("  " + item.detail) : ""}`;
        return index === overlay.cursor ? style.selected(text) : text;
      });
      return box(
        overlay.title,
        body,
        columns,
        rows,
        "space checks  a checks all  enter continues  esc cancels",
      );
    }
    case "input":
      return box(
        overlay.label,
        [`${overlay.value}${style.inverse(" ")}`],
        columns,
        rows,
        "enter continues  esc cancels",
      );
    case "help": {
      const body = [
        ...HELP.map(([key, text]) => `${fit(style.bold(key), 16)}${text}`),
        "",
        LEGEND,
        "",
        style.dim("Claude and agy get a link to ~/.agents/skills. Codex and Pi read that folder"),
        style.dim(
          "themselves, so turning a skill off for them writes to config.toml or settings.json.",
        ),
        style.dim(`Removed folders go to ${tildify(state.inv.ctx.dataDir, home)}/trash.`),
      ].slice(overlay.scroll);
      return box("Skills manager", body, columns, rows, "j k scroll  esc closes");
    }
    case "view": {
      const out = [` ${style.bold(overlay.title)}`, style.gray("─".repeat(columns))];
      const room = rows - 3;
      for (const line of overlay.lines.slice(overlay.scroll, overlay.scroll + room))
        out.push(" " + truncate(line, columns - 2));
      while (out.length < rows - 1) out.push("");
      const percent =
        overlay.lines.length <= room
          ? 100
          : Math.round(((overlay.scroll + room) / overlay.lines.length) * 100);
      out.push(style.dim(` j k scroll  space pages  q closes  ${Math.min(100, percent)}%`));
      return out;
    }
  }
}

export function createApp(
  ctx: Context,
  io: Io,
  cwd: string,
): { state: State; onKey: (key: Key) => void } {
  const state: State = {
    inv: scan(ctx),
    cursor: 0,
    column: 0,
    scroll: 0,
    filter: "",
    filtering: false,
    problemsOnly: false,
  };
  if (state.inv.configErrors.length > 0)
    state.status = { text: state.inv.configErrors.join("; "), tone: "error" };

  const say = (text: string, tone: Status["tone"] = "info") => {
    state.status = { text, tone };
  };

  const rescan = (keep?: string) => {
    const name = keep ?? selectedRow(state)?.name;
    state.inv = scan(ctx);
    const rows = visibleRows(state);
    const index = name ? rows.findIndex((row) => row.name === name) : -1;
    state.cursor = index >= 0 ? index : Math.min(state.cursor, Math.max(0, rows.length - 1));
  };

  const apply = (plan: Plan, after?: () => void) => {
    try {
      commit(plan, ctx.dataDir);
      say(`${plan.title}. u undoes it`, "ok");
    } catch (error) {
      say((error as Error).message, "error");
    }
    rescan();
    after?.();
  };

  interface RunOptions {
    /** Runs after the plan applies. */
    readonly after?: () => void;
    /** Runs once a share that the action needed first has applied. */
    readonly retry?: () => void;
    readonly confirm?: boolean;
  }

  const run = (outcome: () => Outcome, options: RunOptions = {}) => {
    const { after, retry } = options;
    let result: Outcome;
    try {
      result = outcome();
    } catch (error) {
      say((error as Error).message, "error");
      return;
    }
    switch (result.kind) {
      case "noop":
        say(result.message);
        return;
      case "plan":
        if (result.plan.confirm || options.confirm) {
          const plan = result.plan;
          state.overlay = { kind: "confirm", plan, scroll: 0, onYes: () => apply(plan, after) };
        } else apply(result.plan, after);
        return;
      case "choose":
        state.overlay = {
          kind: "choose",
          title: result.title,
          cursor: 0,
          options: result.options.map((option) => ({
            label: option.label,
            run: () => {
              const row = selectedRow(state);
              if (row)
                run(() => planShare(state.inv, row, option.id), {
                  after: () => (after ?? retry)?.(),
                });
            },
          })),
        };
        return;
      case "needs-share": {
        const row = selectedRow(state);
        if (!row) return;
        say(result.message);
        run(() => planShare(state.inv, row), { after: () => retry?.() });
        return;
      }
    }
  };

  const withRow = (action: (row: Row) => void) => {
    const row = selectedRow(state);
    if (row) action(row);
  };

  const toggle = (column: number) =>
    withRow((row) => {
      const provider = state.inv.providers[column];
      if (!provider) return;
      const name = row.name;
      const again = () => {
        const fresh = state.inv.rows.find((candidate) => candidate.name === name);
        if (fresh && (fresh.cells.get(provider.id)?.loads.length ?? 0) === 0)
          run(() => planToggle(state.inv, fresh, provider.id));
      };
      run(() => planToggle(state.inv, row, provider.id), { retry: again });
    });

  const openEditor = (file: string) => {
    const editor = process.env.VISUAL || process.env.EDITOR || "vi";
    io.suspend(() =>
      NodeChildProcess.spawnSync(`${editor} ${JSON.stringify(file)}`, {
        shell: true,
        stdio: "inherit",
      }),
    );
    rescan();
  };

  const view = (row: Row) => {
    if (!row.metaPath) return say("This skill has no readable SKILL.md", "error");
    const text = NodeFS.readFileSync(row.metaPath, "utf8");
    state.overlay = {
      kind: "view",
      title: tildify(row.metaPath, ctx.home),
      lines: text.split("\n"),
      scroll: 0,
    };
  };

  const openFolder = (row: Row) => {
    const target =
      row.store?.realPath ??
      [...row.cells.values()].flatMap((cell) => cell.entries).find((entry) => entry.realPath)
        ?.realPath;
    if (!target) return;
    // oxlint-disable-next-line t3code/no-global-process-runtime -- plain node CLI with no Effect runtime to inject
    const opener = NodeOS.platform() === "darwin" ? "open" : "xdg-open";
    NodeChildProcess.spawn(opener, [target], { stdio: "ignore", detached: true }).unref();
    say(`Opened ${tildify(target, ctx.home)}`);
  };

  const installFlow = (input: string) => {
    let source: Source;
    try {
      source = parseSource(input, cwd, ctx.home);
    } catch (error) {
      return say((error as Error).message, "error");
    }
    state.busy = source.local ? `Reading ${input}…` : `Fetching ${input}…`;
    io.redraw();
    fetchSource(source).then(
      (fetched) => {
        state.busy = undefined;
        let found: Found[];
        try {
          found = findSkills(fetched.root, source.subpath);
        } catch (error) {
          fetched.cleanup();
          say((error as Error).message, "error");
          return io.redraw();
        }
        if (found.length === 0) {
          fetched.cleanup();
          say(`No SKILL.md found in ${input}`, "error");
          return io.redraw();
        }
        chooseSkills(source, fetched, found);
        io.redraw();
      },
      (error: Error) => {
        state.busy = undefined;
        say(error.message, "error");
        io.redraw();
      },
    );
  };

  const chooseSkills = (source: Source, fetched: Fetched, found: Found[]) => {
    const exists = new Set(state.inv.rows.filter((row) => row.store).map((row) => row.name));
    state.overlay = {
      kind: "pick",
      title: `Skills in ${source.display}`,
      cursor: 0,
      items: found.map((skill) => ({
        label: skill.name,
        detail: exists.has(skill.name)
          ? "replaces the store copy"
          : truncate(skill.meta.description ?? "", 60),
        checked: found.length <= 12 || !exists.has(skill.name),
      })),
      onDone: (checked) => {
        const chosen = found.filter((_, index) => checked[index]);
        if (chosen.length === 0) {
          fetched.cleanup();
          return say("Nothing installed");
        }
        chooseProviders(source, fetched, chosen);
      },
    };
  };

  const chooseProviders = (source: Source, fetched: Fetched, chosen: Found[]) => {
    const providers = state.inv.providers;
    state.overlay = {
      kind: "pick",
      title: "Turn them on for",
      cursor: 0,
      items: providers.map((provider) => ({ label: provider.label, checked: !provider.optional })),
      onDone: (checked) => {
        const ids = providers.filter((_, index) => checked[index]).map((provider) => provider.id);
        const finish = (link: boolean) =>
          run(() => planInstall(state.inv, source, fetched, chosen, ids, { link }), {
            after: () => fetched.cleanup(),
            confirm: true,
          });
        if (!source.local) return finish(false);
        state.overlay = {
          kind: "choose",
          title: `Copy ${source.display} into the store, or link to it so edits there show up live?`,
          cursor: 0,
          options: [
            { label: "Copy it into ~/.agents/skills", run: () => finish(false) },
            { label: "Link to the folder", run: () => finish(true) },
          ],
        };
      },
    };
  };

  const updateFlow = () => {
    const names = state.inv.rows.filter((row) => row.source).map((row) => row.name);
    if (names.length === 0)
      return say("No skills were installed from git here, so there is nothing to update");
    state.busy = `Checking ${names.length} skill${names.length === 1 ? "" : "s"} for updates…`;
    io.redraw();
    planUpdate(state.inv, names).then(
      ({ outcome, checks, cleanup }) => {
        state.busy = undefined;
        const failed = checks.filter((check) => check.status === "failed");
        run(() => outcome, { after: cleanup, confirm: true });
        if (outcome.kind === "noop") cleanup();
        if (failed.length > 0 && !state.overlay)
          say(
            `${failed.length} failed: ${failed.map((check) => `${check.name} (${check.detail})`).join(", ")}`,
            "error",
          );
        io.redraw();
      },
      (error: Error) => {
        state.busy = undefined;
        say(error.message, "error");
        io.redraw();
      },
    );
  };

  const newFlow = (name: string) => {
    if (!isValidSkillName(name))
      return say("Use lowercase letters, numbers and single hyphens, up to 64 characters", "error");
    run(() => planNew(state.inv, name, skillTemplate(name)), {
      after: () => {
        const file = NodePath.join(ctx.storeDir, name, "SKILL.md");
        if (NodeFS.existsSync(file)) {
          rescan(name);
          openEditor(file);
        }
      },
    });
  };

  const onOverlayKey = (overlay: Overlay, key: Key) => {
    const close = () => {
      state.overlay = undefined;
    };
    const down = key.name === "down" || key.char === "j";
    const up = key.name === "up" || key.char === "k";
    switch (overlay.kind) {
      case "confirm":
        if (key.char === "y" || key.name === "return") {
          close();
          overlay.onYes();
        } else if (key.char === "n" || key.name === "escape" || key.char === "q") {
          close();
          say("Cancelled");
        } else if (down) overlay.scroll++;
        else if (up) overlay.scroll = Math.max(0, overlay.scroll - 1);
        return;
      case "choose":
        if (down) overlay.cursor = Math.min(overlay.options.length - 1, overlay.cursor + 1);
        else if (up) overlay.cursor = Math.max(0, overlay.cursor - 1);
        else if (key.name === "return") {
          close();
          overlay.options[overlay.cursor]?.run();
        } else if (key.name === "escape" || key.char === "q") {
          close();
          say("Cancelled");
        }
        return;
      case "pick":
        if (down) overlay.cursor = Math.min(overlay.items.length - 1, overlay.cursor + 1);
        else if (up) overlay.cursor = Math.max(0, overlay.cursor - 1);
        else if (key.name === "space") {
          const item = overlay.items[overlay.cursor];
          if (item) item.checked = !item.checked;
        } else if (key.char === "a") {
          const all = overlay.items.every((item) => item.checked);
          for (const item of overlay.items) item.checked = !all;
        } else if (key.name === "return") {
          close();
          overlay.onDone(overlay.items.map((item) => item.checked));
        } else if (key.name === "escape") {
          close();
          say("Cancelled");
        }
        return;
      case "input":
        if (key.name === "return") {
          close();
          overlay.onSubmit(overlay.value.trim());
        } else if (key.name === "escape") close();
        else if (key.name === "backspace") overlay.value = overlay.value.slice(0, -1);
        else if (key.ctrl && key.name === "u") overlay.value = "";
        else if (key.char && !key.ctrl && key.char >= " ") overlay.value += key.char;
        return;
      case "view": {
        const page = 20;
        if (key.char === "q" || key.name === "escape" || key.name === "return") close();
        else if (down)
          overlay.scroll = Math.min(Math.max(0, overlay.lines.length - 5), overlay.scroll + 1);
        else if (up) overlay.scroll = Math.max(0, overlay.scroll - 1);
        else if (key.name === "space" || key.name === "pagedown")
          overlay.scroll = Math.min(Math.max(0, overlay.lines.length - 5), overlay.scroll + page);
        else if (key.name === "pageup" || key.char === "b")
          overlay.scroll = Math.max(0, overlay.scroll - page);
        else if (key.char === "e" && overlay.title) {
          close();
          withRow((row) => row.metaPath && openEditor(row.metaPath));
        }
        return;
      }
      case "help":
        if (down) overlay.scroll++;
        else if (up) overlay.scroll = Math.max(0, overlay.scroll - 1);
        else close();
        return;
    }
  };

  const onKey = (key: Key) => {
    if (key.ctrl && key.name === "c") return io.quit();
    if (state.busy) return;
    if (state.overlay) {
      onOverlayKey(state.overlay, key);
      return io.redraw();
    }
    if (state.filtering) {
      if (key.name === "return") state.filtering = false;
      else if (key.name === "escape") {
        state.filtering = false;
        state.filter = "";
      } else if (key.name === "backspace") state.filter = state.filter.slice(0, -1);
      else if (key.char && !key.ctrl && key.char >= " ") state.filter += key.char;
      state.cursor = 0;
      return io.redraw();
    }
    state.status = undefined;
    const count = visibleRows(state).length;
    const providers = state.inv.providers.length;
    const move = (to: number) => {
      state.cursor = Math.max(0, Math.min(count - 1, to));
    };
    const digit = /^[1-9]$/.test(key.char) ? Number(key.char) - 1 : -1;
    if (digit >= 0 && digit < providers) {
      state.column = digit;
      toggle(digit);
      return io.redraw();
    }
    switch (key.name === "space" ? "space" : key.char || key.name) {
      case "q":
        return io.quit();
      case "j":
      case "down":
        move(state.cursor + 1);
        break;
      case "k":
      case "up":
        move(state.cursor - 1);
        break;
      case "pagedown":
        move(state.cursor + 10);
        break;
      case "pageup":
        move(state.cursor - 10);
        break;
      case "g":
      case "home":
        move(0);
        break;
      case "G":
      case "end":
        move(count - 1);
        break;
      case "h":
      case "left":
        state.column = (state.column + providers - 1) % providers;
        break;
      case "l":
      case "right":
      case "\t":
      case "tab":
        state.column = (state.column + 1) % providers;
        break;
      case "space":
        toggle(state.column);
        break;
      case "a":
        withRow((row) => {
          const name = row.name;
          const again = () => {
            const fresh = state.inv.rows.find((candidate) => candidate.name === name);
            if (fresh) run(() => planToggleRow(state.inv, fresh));
          };
          run(() => planToggleRow(state.inv, row), { retry: again });
        });
        break;
      case "f":
        withRow((row) => run(() => planFix(state.inv, row)));
        break;
      case "F":
        run(() => planFixAll(state.inv));
        break;
      case "m":
        withRow((row) => run(() => planShare(state.inv, row)));
        break;
      case "d":
        withRow((row) => run(() => planDelete(state.inv, row)));
        break;
      case "\r":
      case "return":
      case "v":
        withRow(view);
        break;
      case "e":
        withRow((row) =>
          row.metaPath ? openEditor(row.metaPath) : say("No SKILL.md to edit", "error"),
        );
        break;
      case "o":
        withRow(openFolder);
        break;
      case "i":
        state.overlay = {
          kind: "input",
          label: "Install from GitHub (owner/repo or owner/repo/path), a git URL or a folder",
          value: "",
          onSubmit: installFlow,
        };
        break;
      case "U":
        updateFlow();
        break;
      case "n":
        state.overlay = {
          kind: "input",
          label: "Name for the new skill",
          value: "",
          onSubmit: newFlow,
        };
        break;
      case "u": {
        const last = lastUndoable(ctx.dataDir);
        if (!last) {
          say("Nothing to undo");
          break;
        }
        try {
          undoLast(ctx.dataDir);
          say(`Undid: ${last.title}`, "ok");
        } catch (error) {
          say(`Couldn't undo ${last.title}: ${(error as Error).message}`, "error");
        }
        rescan();
        break;
      }
      case "/":
        state.filtering = true;
        break;
      case "p":
        state.problemsOnly = !state.problemsOnly;
        state.cursor = 0;
        break;
      case "escape":
        state.filter = "";
        break;
      case "r":
        rescan();
        say("Rescanned");
        break;
      case "?":
        state.overlay = { kind: "help", scroll: 0 };
        break;
    }
    io.redraw();
  };

  return { state, onKey };
}

export { PlanError };
