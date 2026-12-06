import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import {
  analyzeDiffForLoosening,
  checkNoLoosening,
  LOOSENING_EVIDENCE_BEGIN,
  LOOSENING_EVIDENCE_END,
  validateLooseningEvidence,
} from "./check-no-loosening.mjs";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  const res = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  return res.stdout.trim();
}

async function createRepo() {
  const dir = await mkdtemp(join(tmpdir(), "kgr-no-loosening-test-"));
  tempDirs.push(dir);
  git(dir, ["init"]);
  git(dir, ["config", "user.email", "test@example.test"]);
  git(dir, ["config", "user.name", "Test"]);
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "tests"), { recursive: true });
  await mkdir(join(dir, ".github/workflows"), { recursive: true });
  await writeFile(
    join(dir, "tests/app.test.ts"),
    [
      'test("adds", () => {',
      "  expect(1 + 1).toBe(2);",
      "  expect(2 + 2).toBe(4);",
      "});",
      "",
    ].join("\n"),
  );
  await writeFile(
    join(dir, "src/app.ts"),
    "export const timeoutMs = 5000;\nexport const value = 1;\n",
  );
  await writeFile(
    join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true } }, null, 2) + "\n",
  );
  await writeFile(
    join(dir, "biome.json"),
    JSON.stringify({ linter: { rules: { suspicious: { noExplicitAny: "error" } } } }, null, 2) + "\n",
  );
  await writeFile(
    join(dir, ".github/workflows/ci.yml"),
    "name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n      - run: bun test\n",
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
  const baseSha = git(dir, ["rev-parse", "HEAD"]);
  return { dir, baseSha };
}

function evidenceBlock(body: string): string {
  return `${LOOSENING_EVIDENCE_BEGIN}\n${body}\n${LOOSENING_EVIDENCE_END}`;
}

describe("check-no-loosening", () => {
  test("passes cleanly when a diff adds tests and tightens checks", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(
      join(dir, "tests/app.test.ts"),
      [
        'test("adds", () => {',
        "  expect(1 + 1).toBe(2);",
        "  expect(2 + 2).toBe(4);",
        "  expect(3 + 3).toBe(6);",
        "});",
        "",
      ].join("\n"),
    );
    await writeFile(
      join(dir, "src/app.ts"),
      "export const timeoutMs = 2000;\nexport const value = 2;\n",
    );
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "tighten timeout and add assertion"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const res = checkNoLoosening({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: "## What changed\nTightened timeout and added an assertion.",
    });
    expect(res.ok, res.errors.join("; ")).toBe(true);
    expect(res.findings).toEqual([]);
  });

  test("flags all five loosening categories", async () => {
    const { dir, baseSha } = await createRepo();
    const skipCall = ["test", ".skip"].join("");
    const eslintComment = ["// ", "eslint-", "disable-next-line no-console"].join("");
    const weakMatcher = ["expect(1 + 1).", "toBeTruthy", "();"].join("");

    await writeFile(
      join(dir, "tests/app.test.ts"),
      [
        `${skipCall}("adds", () => {`,
        `  ${weakMatcher}`,
        "});",
        "",
      ].join("\n"),
    );
    await writeFile(
      join(dir, "src/app.ts"),
      `${eslintComment}\nexport const timeoutMs = 60000;\nexport const value = 1;\n`,
    );
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: false } }, null, 2) + "\n",
    );
    await writeFile(
      join(dir, "biome.json"),
      JSON.stringify({ linter: { rules: { suspicious: { noExplicitAny: "off" } } } }, null, 2) + "\n",
    );
    await writeFile(
      join(dir, ".github/workflows/ci.yml"),
      "name: CI\non: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    timeout-minutes: 30\n    steps:\n      - run: bun test\n        continue-on-error: true\n",
    );
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "loosen everything"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const res = checkNoLoosening({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: "## What changed\nSee #123.",
    });
    expect(res.ok).toBe(false);
    const categories = new Set(res.findings.map((f) => f.category));
    expect(categories.has("skip-or-only")).toBe(true);
    expect(categories.has("deleted-or-weakened-assertions")).toBe(true);
    expect(categories.has("raised-timeout-or-threshold")).toBe(true);
    expect(categories.has("disabled-lint-or-flag")).toBe(true);
    expect(categories.has("relaxed-config")).toBe(true);
  });

  test("rejects bare issue links and uncited pre-existing claims, and accepts concrete evidence", () => {
    expect(validateLooseningEvidence("See #123")).toHaveLength(1);
    expect(
      validateLooseningEvidence(
        evidenceBlock(
          "Tracked in #412 and https://github.com/frostney/known-good-route/issues/413.",
        ),
      ),
    ).toEqual([
      expect.stringContaining("linked issue alone does not pass"),
    ]);

    const uncitedPreExisting = validateLooseningEvidence(
      evidenceBlock(
        "The timeout test is pre-existing and flaky in CI; raising the limit works around the slow runner.",
      ),
    );
    expect(
      uncitedPreExisting.some((e) => e.includes("default branch's latest CI run")),
    ).toBe(true);

    const citedPreExisting = validateLooseningEvidence(
      evidenceBlock(
        "The timeout test is pre-existing on main (failed in https://github.com/frostney/known-good-route/actions/runs/9876543210 on the same case) because the check assumed a 10ms clock tick on a 50ms timer.",
      ),
    );
    expect(citedPreExisting).toEqual([]);

    const checkItselfWrong = validateLooseningEvidence(
      evidenceBlock(
        "The assertion in tests/app.test.ts asserted an internal timestamp string that RFC 3339 permits with either Z or +00:00, so the check itself contradicted the specification.",
      ),
    );
    expect(checkItselfWrong).toEqual([]);
  });

  test("skips pure Markdown documentation diffs and detects lowered coverage thresholds", () => {
    const mdOnly = [
      "diff --git a/README.md b/README.md",
      "+++ b/README.md",
      "@@ -1 +1 @@",
      "-old",
      `+${["test", ".skip("].join("")}"doc example")`,
    ].join("\n");
    expect(analyzeDiffForLoosening(mdOnly)).toEqual([]);

    const coverageDrop = [
      "diff --git a/vitest.config.ts b/vitest.config.ts",
      "+++ b/vitest.config.ts",
      "@@ -10 +10 @@",
      "-  lines: 90,",
      "+  lines: 70,",
    ].join("\n");
    const findings = analyzeDiffForLoosening(coverageDrop);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.category).toBe("raised-timeout-or-threshold");
  });

  test("CLI entrypoint exits 1 without evidence and 0 with valid evidence", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(
      join(dir, "src/app.ts"),
      "export const timeoutMs = 15000;\nexport const value = 1;\n",
    );
    git(dir, ["add", "src/app.ts"]);
    git(dir, ["commit", "-m", "raise timeout"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);
    const script = resolve(import.meta.dir, "check-no-loosening.mjs");

    const fail = spawnSync("node", [script, "--repository-root", dir], {
      encoding: "utf8",
      env: {
        ...process.env,
        KGR_PR_BASE_SHA: baseSha,
        KGR_PR_HEAD_SHA: headSha,
        KGR_PR_BODY: "Closes #99",
      },
    });
    expect(fail.status).toBe(1);
    expect(fail.stderr).toContain("::error::");

    const pass = spawnSync("node", [script, "--repository-root", dir], {
      encoding: "utf8",
      env: {
        ...process.env,
        KGR_PR_BASE_SHA: baseSha,
        KGR_PR_HEAD_SHA: headSha,
        KGR_PR_BODY: evidenceBlock(
          "The 5000ms timeout check itself contradicted the upstream API SLA of 12000ms documented in docs/sla.md; raising it to 15000ms aligns the check with the spec.",
        ),
      },
    });
    expect(pass.status, pass.stderr).toBe(0);
    expect(pass.stdout).toContain("justified by PR check-loosening evidence");
  });

  test("workflow contract keeps full-SHA pins, read-only permissions, explicit non-PR failure, and actionlint entry", async () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    for (const file of [
      ".github/workflows/check-no-loosening.yml",
      ".github/workflows/no-loosening.yml",
    ]) {
      const raw = await readFile(join(repoRoot, file), "utf8");
      const parsed = parse(raw);
      expect(parsed.permissions).toEqual({
        contents: "read",
        "pull-requests": "read",
      });
      const allUses = [...raw.matchAll(/^\s*uses:\s+([^\s#]+)/gm)].map(
        (m) => m[1]!,
      );
      const externalUses = allUses.filter(
        (ref) => !ref.startsWith("./") && !ref.startsWith("$/"),
      );
      expect(externalUses.length).toBeGreaterThan(0);
      for (const ref of externalUses) {
        expect(ref).toMatch(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+@[a-f0-9]{40}$/);
      }
    }
    const reusable = parse(
      await readFile(
        join(repoRoot, ".github/workflows/check-no-loosening.yml"),
        "utf8",
      ),
    );
    expect(reusable.jobs["check-no-loosening"].if).toBeUndefined();
    const guardStep = reusable.jobs["check-no-loosening"].steps[0];
    expect(guardStep.if).toBe("github.event_name != 'pull_request'");
    expect(guardStep.run).toContain("exit 1");

    const actionlint = parse(
      await readFile(join(repoRoot, ".github/actionlint.yaml"), "utf8"),
    );
    expect(
      actionlint.paths[".github/workflows/check-no-loosening.yml"].ignore,
    ).toEqual([
      'specifying action "\\$/\\.github/actions/check-no-loosening" in invalid format because ref is missing',
    ]);
  });
});
