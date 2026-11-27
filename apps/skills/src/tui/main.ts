import type { Context } from "@t3tools/skills/providers";
import { createApp, render } from "./app.ts";
import { startTerminal, type Terminal } from "./term.ts";

export function runTui(ctx: Context, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let terminal: Terminal | undefined;
    let done = false;
    const finish = (error?: unknown) => {
      if (done) return;
      done = true;
      terminal?.stop();
      if (error) reject(error);
      else resolve();
    };
    const redraw = () => {
      if (!terminal || done) return;
      try {
        terminal.draw(render(app.state, terminal.columns(), terminal.rows()));
      } catch (error) {
        finish(error);
      }
    };
    const app = createApp(
      ctx,
      {
        suspend: (run) => (terminal ? terminal.suspend(run) : run()),
        quit: () => finish(),
        redraw,
      },
      cwd,
    );
    try {
      terminal = startTerminal(
        (key) => {
          try {
            app.onKey(key);
          } catch (error) {
            finish(error);
          }
        },
        () => {
          terminal?.draw([]);
          redraw();
        },
      );
    } catch (error) {
      reject(error);
      return;
    }
    process.once("SIGTERM", () => finish());
    redraw();
  });
}
