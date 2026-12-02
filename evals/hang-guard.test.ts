import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { hangGuardMs } from "./hang-guard.ts";

test("every bun test run in the gate gives each test twice the hang guard", async () => {
  const scripts = (await Bun.file(resolve(import.meta.dir, "../package.json")).json()).scripts as Record<string, string>;
  const runs = scripts.test!.split("&&").map((part) => part.trim());
  expect(runs.length).toBeGreaterThan(0);
  for (const run of runs) {
    expect(run.startsWith("bun test")).toBeTrue();
    expect(`${run} ${/--timeout (\d+)/.exec(run)?.[1]}`).toBe(`${run} ${2 * hangGuardMs}`);
  }
  expect(scripts.check).toContain("bun run test");
});
