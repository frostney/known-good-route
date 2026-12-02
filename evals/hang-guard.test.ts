import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { hangGuardMs } from "./hang-guard.ts";

test("every bun test run in any package script gives each test twice the hang guard", async () => {
  const scripts = (await Bun.file(resolve(import.meta.dir, "../package.json")).json()).scripts as Record<string, string>;
  const runs = Object.entries(scripts).flatMap(([name, script]) =>
    [...script.matchAll(/\bbun\s+test\b[^&|;\n]*/g)].map((run) => `${name}: ${run[0].trim()}`),
  );
  expect(runs.length).toBeGreaterThanOrEqual(2);
  for (const run of runs) expect(run).toMatch(new RegExp(`--timeout[= ]${2 * hangGuardMs}(\\s|$)`));
  // The gate runs them.
  expect(scripts.check!.split("&&").map((part) => part.trim())).toContain("bun run test");
});
