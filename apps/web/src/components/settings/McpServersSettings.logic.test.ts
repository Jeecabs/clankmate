import { describe, expect, it } from "vite-plus/test";

import { matrixFit, runBounded } from "./McpServersSettings.logic";

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe("runBounded", () => {
  it("starts every item in order and never runs more than the limit at once", async () => {
    const items = [1, 2, 3, 4, 5];
    const started = new Map(items.map((item) => [item, deferred()]));
    const finish = new Map(items.map((item) => [item, deferred()]));
    const order: number[] = [];
    let running = 0;
    let peak = 0;
    const done = runBounded(items, 2, async (item) => {
      order.push(item);
      running++;
      peak = Math.max(peak, running);
      started.get(item)!.resolve();
      await finish.get(item)!.promise;
      running--;
    });

    await started.get(2)!.promise;
    expect(order).toEqual([1, 2]);
    finish.get(2)!.resolve();
    await started.get(3)!.promise;
    finish.get(1)!.resolve();
    await started.get(4)!.promise;
    finish.get(3)!.resolve();
    await started.get(5)!.promise;
    finish.get(4)!.resolve();
    finish.get(5)!.resolve();
    await done;

    expect(order).toEqual(items);
    expect(peak).toBe(2);
  });

  it("settles at once with nothing to do", async () => {
    await expect(runBounded([], 3, () => Promise.resolve())).resolves.toBeUndefined();
  });
});

describe("matrixFit", () => {
  it.each([
    [["Claude Code", "Codex"], "xl"],
    [["Claude Code", "Codex", "Cursor", "OpenCode", "Antigravity"], "2xl"],
    [["Claude Code", "Codex", "Cursor", "OpenCode", "Antigravity", "Kiro", "Pi"], "3xl"],
    [["Claude Code", "Codex", "Cursor", "OpenCode", "Antigravity", "Kiro", "Pi", "fx"], "never"],
  ] as const)("fits %j at %s", (labels, fit) => {
    expect(matrixFit(labels)).toBe(fit);
  });
});
