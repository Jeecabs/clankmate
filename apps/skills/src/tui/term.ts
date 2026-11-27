import * as NodeReadline from "node:readline";

export interface Key {
  readonly name: string;
  readonly char: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
}

export interface Terminal {
  readonly columns: () => number;
  readonly rows: () => number;
  draw(lines: readonly string[]): void;
  /** Hands the real terminal to a child process, such as $EDITOR, then takes it back. */
  suspend<T>(run: () => T): T;
  stop(): void;
}

const ENTER = "\x1b[?1049h\x1b[?25l\x1b[?7l";
const LEAVE = "\x1b[?7h\x1b[?25h\x1b[?1049l";

export function startTerminal(onKey: (key: Key) => void, onResize: () => void): Terminal {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY)
    throw new Error("The skills manager needs an interactive terminal; try `t3-skills list`");
  NodeReadline.emitKeypressEvents(stdin);
  const listener = (char: string | undefined, key: NodeReadline.Key | undefined) => {
    onKey({
      name: key?.name ?? char ?? "",
      char: char ?? "",
      ctrl: key?.ctrl ?? false,
      shift: key?.shift ?? false,
    });
  };
  const attach = () => {
    stdin.setRawMode(true);
    stdin.resume();
    stdout.write(ENTER);
  };
  const detach = () => {
    stdout.write(LEAVE);
    stdin.setRawMode(false);
    stdin.pause();
  };
  attach();
  stdin.on("keypress", listener);
  stdout.on("resize", onResize);
  let last: readonly string[] = [];
  return {
    columns: () => stdout.columns || 80,
    rows: () => stdout.rows || 24,
    draw(lines) {
      // Rewriting only the lines that changed keeps repaints cheap over SSH.
      let out = "";
      for (let index = 0; index < lines.length; index++) {
        if (lines[index] !== last[index]) out += `\x1b[${index + 1};1H${lines[index]}\x1b[0m\x1b[K`;
      }
      for (let index = lines.length; index < last.length; index++)
        out += `\x1b[${index + 1};1H\x1b[K`;
      last = [...lines];
      if (out) stdout.write(out);
    },
    suspend(run) {
      stdin.off("keypress", listener);
      detach();
      try {
        return run();
      } finally {
        attach();
        stdin.on("keypress", listener);
        last = [];
      }
    },
    stop() {
      stdin.off("keypress", listener);
      stdout.off("resize", onResize);
      detach();
    },
  };
}
