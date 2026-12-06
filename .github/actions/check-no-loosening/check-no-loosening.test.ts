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
  parseUnifiedDiff,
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
    JSON.stringify(
      { linter: { rules: { suspicious: { noExplicitAny: "error" } } } },
      null,
      2,
    ) + "\n",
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

  test("table-driven analyzer pins exact category, file, and line for loosening and non-loosening diffs", () => {
    const skipIfCall = ["test", ".skipIf(isCi)"].join("");
    const onlyCall = ["test", ".only"].join("");
    const eslintComment = ["// ", "eslint-", "disable-next-line no-console"].join("");
    const weakMatcher = ["expect(res).", "toBeDefined", "();"].join("");
    const continueOnError = ["continue-on-error: ", "true"].join("");
    const ifFalseLine = ["if: ", "false"].join("");
    const orTrueLine = ["bun test ", "|| ", "true"].join("");

    const cases: Array<{
      name: string;
      diff: string;
      expected: Array<{ category: string; file: string; line: number }>;
    }> = [
      {
        name: "deleted test file with assertions",
        diff: [
          "diff --git a/tests/deleted.test.ts b/tests/deleted.test.ts",
          "deleted file mode 100644",
          "--- a/tests/deleted.test.ts",
          "+++ /dev/null",
          "@@ -1,3 +0,0 @@",
          '-test("works", () => {',
          "-  expect(1).toBe(1);",
          "-});",
        ].join("\n"),
        expected: [
          {
            category: "deleted-or-weakened-assertions",
            file: "tests/deleted.test.ts",
            line: 2,
          },
        ],
      },
      {
        name: "hunk weakens exact matcher to toBeDefined without net assertion drop",
        diff: [
          "diff --git a/tests/api.test.ts b/tests/api.test.ts",
          "--- a/tests/api.test.ts",
          "+++ b/tests/api.test.ts",
          "@@ -5 +5 @@",
          "-  expect(res).toEqual({ ok: true });",
          `+  ${weakMatcher}`,
        ].join("\n"),
        expected: [
          {
            category: "deleted-or-weakened-assertions",
            file: "tests/api.test.ts",
            line: 5,
          },
        ],
      },
      {
        name: "moving assertions between test files is not flagged",
        diff: [
          "diff --git a/tests/a.test.ts b/tests/a.test.ts",
          "--- a/tests/a.test.ts",
          "+++ b/tests/a.test.ts",
          "@@ -2 +2,0 @@",
          "-  expect(1).toBe(1);",
          "diff --git a/tests/b.test.ts b/tests/b.test.ts",
          "--- a/tests/b.test.ts",
          "+++ b/tests/b.test.ts",
          "@@ -2,0 +2 @@",
          "+  expect(1).toBe(1);",
        ].join("\n"),
        expected: [],
      },
      {
        name: "skipIf conditional skip is flagged",
        diff: [
          "diff --git a/tests/skipif.test.ts b/tests/skipif.test.ts",
          "--- a/tests/skipif.test.ts",
          "+++ b/tests/skipif.test.ts",
          "@@ -1 +1 @@",
          '-test("slow", () => {});',
          `+${skipIfCall}("slow", () => {});`,
        ].join("\n"),
        expected: [
          { category: "skip-or-only", file: "tests/skipif.test.ts", line: 1 },
        ],
      },
      {
        name: "model.fit() in non-test code is not flagged",
        diff: [
          "diff --git a/src/train.py b/src/train.py",
          "--- a/src/train.py",
          "+++ b/src/train.py",
          "@@ -1,0 +1 @@",
          "+model.fit(X, y)",
        ].join("\n"),
        expected: [],
      },
      {
        name: "test file path with space and trailing git tab is parsed cleanly",
        diff: [
          "diff --git a/tests/with space.test.ts b/tests/with space.test.ts",
          "--- a/tests/with space.test.ts\t",
          "+++ b/tests/with space.test.ts\t",
          "@@ -3 +3 @@",
          "-expect(a).toBe(1);",
          `+${onlyCall}("x", () => { expect(a).toBe(1); });`,
        ].join("\n"),
        expected: [
          {
            category: "skip-or-only",
            file: "tests/with space.test.ts",
            line: 3,
          },
        ],
      },
      {
        name: "EXPORT_TIMEOUT_MS and numeric separators and jest.setTimeout",
        diff: [
          "diff --git a/src/export.ts b/src/export.ts",
          "--- a/src/export.ts",
          "+++ b/src/export.ts",
          "@@ -10,2 +10,2 @@",
          "-const EXPORT_TIMEOUT_MS = 5_000;",
          "-jest.setTimeout(5_000);",
          "+const EXPORT_TIMEOUT_MS = 60_000;",
          "+jest.setTimeout(30_000);",
        ].join("\n"),
        expected: [
          {
            category: "raised-timeout-or-threshold",
            file: "src/export.ts",
            line: 10,
          },
          {
            category: "raised-timeout-or-threshold",
            file: "src/export.ts",
            line: 11,
          },
        ],
      },
      {
        name: "tsconfig incremental false is allowed; skipLibCheck true and deleted strict true are flagged",
        diff: [
          "diff --git a/tsconfig.json b/tsconfig.json",
          "--- a/tsconfig.json",
          "+++ b/tsconfig.json",
          "@@ -2,3 +2,2 @@",
          '-    "incremental": true,',
          '-    "strict": true,',
          '-    "skipLibCheck": false',
          '+    "incremental": false,',
          '+    "skipLibCheck": true',
        ].join("\n"),
        expected: [
          { category: "relaxed-config", file: "tsconfig.json", line: 3 },
          { category: "relaxed-config", file: "tsconfig.json", line: 3 },
        ],
      },
      {
        name: "single-quoted eslint.config.js and YAML .eslintrc rule downgrades",
        diff: [
          "diff --git a/eslint.config.js b/eslint.config.js",
          "--- a/eslint.config.js",
          "+++ b/eslint.config.js",
          "@@ -4 +4 @@",
          "-  'no-console': 'error',",
          "+  'no-console': 'warn',",
          "diff --git a/.eslintrc.yml b/.eslintrc.yml",
          "--- a/.eslintrc.yml",
          "+++ b/.eslintrc.yml",
          "@@ -8 +8 @@",
          "-  no-unused-vars: error",
          "+  no-unused-vars: off",
        ].join("\n"),
        expected: [
          { category: "relaxed-config", file: "eslint.config.js", line: 4 },
          { category: "relaxed-config", file: ".eslintrc.yml", line: 8 },
        ],
      },
      {
        name: "workflow removed check step, continue-on-error, if: false, and || true",
        diff: [
          "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml",
          "--- a/.github/workflows/ci.yml",
          "+++ b/.github/workflows/ci.yml",
          "@@ -5,2 +5,4 @@",
          "-      - run: bun run lint",
          "-      - run: bun test",
          `+      - ${ifFalseLine}`,
          `+        ${continueOnError}`,
          `+        run: ${orTrueLine}`,
        ].join("\n"),
        expected: [
          { category: "relaxed-config", file: ".github/workflows/ci.yml", line: 5 },
          { category: "relaxed-config", file: ".github/workflows/ci.yml", line: 6 },
          { category: "relaxed-config", file: ".github/workflows/ci.yml", line: 7 },
          { category: "relaxed-config", file: ".github/workflows/ci.yml", line: 5 },
          { category: "relaxed-config", file: ".github/workflows/ci.yml", line: 6 },
        ],
      },
      {
        name: "workflow action SHA bump and fetch-depth: 0 are not flagged",
        diff: [
          "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml",
          "--- a/.github/workflows/ci.yml",
          "+++ b/.github/workflows/ci.yml",
          "@@ -5,2 +5,3 @@",
          "-      - uses: owner/check-lint@1111111111111111111111111111111111111111",
          "+      - uses: owner/check-lint@2222222222222222222222222222222222222222",
          "+        with:",
          "+          fetch-depth: 0",
        ].join("\n"),
        expected: [],
      },
      {
        name: "disabled lint directive and lowered coverage threshold",
        diff: [
          "diff --git a/src/app.ts b/src/app.ts",
          "--- a/src/app.ts",
          "+++ b/src/app.ts",
          "@@ -2,0 +2 @@",
          `+${eslintComment}`,
          "diff --git a/vitest.config.ts b/vitest.config.ts",
          "--- a/vitest.config.ts",
          "+++ b/vitest.config.ts",
          "@@ -10 +10 @@",
          "-  lines: 90,",
          "+  lines: 70,",
        ].join("\n"),
        expected: [
          { category: "disabled-lint-or-flag", file: "src/app.ts", line: 2 },
          {
            category: "raised-timeout-or-threshold",
            file: "vitest.config.ts",
            line: 10,
          },
        ],
      },
      {
        name: "skips Markdown diffs even with space in filename",
        diff: [
          "diff --git a/docs/my guide.md b/docs/my guide.md",
          "--- a/docs/my guide.md\t",
          "+++ b/docs/my guide.md\t",
          "@@ -1 +1 @@",
          "-old",
          `+${onlyCall}("doc example")`,
        ].join("\n"),
        expected: [],
      },
    ];

    for (const tc of cases) {
      const actual = analyzeDiffForLoosening(tc.diff).map((f) => ({
        category: f.category,
        file: f.file,
        line: f.line,
      }));
      expect(actual, tc.name).toEqual(tc.expected);
    }
  });

  test("parseUnifiedDiff handles C-quoted paths and hunk lines starting with -- or ++ b/", () => {
    const diff = [
      'diff --git "a/tests/caf\\303\\251.test.ts" "b/tests/caf\\303\\251.test.ts"',
      '--- "a/tests/caf\\303\\251.test.ts"',
      '+++ "b/tests/caf\\303\\251.test.ts"',
      "@@ -1,2 +1,2 @@",
      "--- comment line removed",
      "+++ b/not-a-header-line",
    ].join("\n");
    const parsed = parseUnifiedDiff(diff);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.path).toBe("tests/café.test.ts");
    expect(parsed[0]!.hunks[0]!.removed).toEqual([
      { line: 1, text: "-- comment line removed" },
    ]);
    expect(parsed[0]!.hunks[0]!.added).toEqual([
      { line: 1, text: "++ b/not-a-header-line" },
    ]);
  });

  test("validates markers, issue-only text, pre-existing scope, and repo-scoped CI URLs", () => {
    expect(validateLooseningEvidence("See #123")).toHaveLength(1);
    expect(
      validateLooseningEvidence(
        `${LOOSENING_EVIDENCE_BEGIN}\nFirst\n${LOOSENING_EVIDENCE_END}\n${LOOSENING_EVIDENCE_BEGIN}\nSecond\n${LOOSENING_EVIDENCE_END}`,
      ),
    ).toEqual([expect.stringContaining("more than one")]);
    expect(
      validateLooseningEvidence(`${LOOSENING_EVIDENCE_BEGIN}\nUnclosed`),
    ).toEqual([expect.stringContaining("without a closing")]);

    expect(
      validateLooseningEvidence(
        evidenceBlock(
          "Tracked in #412 and https://github.com/frostney/known-good-route/issues/413.",
        ),
      ),
    ).toEqual([expect.stringContaining("linked issue alone does not pass")]);

    const bodyPreExistingOutsideBlock = [
      "## What changed",
      "Fixes a pre-existing bug in timestamp parsing.",
      evidenceBlock(
        "The assertion in tests/app.test.ts required literal Z timestamps even though RFC 3339 allows +00:00.",
      ),
    ].join("\n\n");
    expect(validateLooseningEvidence(bodyPreExistingOutsideBlock)).toEqual([]);

    const uncitedPreExisting = validateLooseningEvidence(
      evidenceBlock(
        "The timeout test is pre-existing and flaky in CI; raising the limit works around the slow runner.",
      ),
    );
    expect(
      uncitedPreExisting.some((e) => e.includes("default branch's latest CI run")),
    ).toBe(true);

    const wrongRepoUrl = validateLooseningEvidence(
      evidenceBlock(
        "The timeout test is pre-existing on main (failed in https://github.com/actions/checkout/actions/runs/123456789 on the same case) because the check assumed a 10ms clock tick.",
      ),
      { repository: "frostney/known-good-route" },
    );
    expect(
      wrongRepoUrl.some((e) => e.includes("for frostney/known-good-route")),
    ).toBe(true);

    const sameRepoUrl = validateLooseningEvidence(
      evidenceBlock(
        "The timeout test is pre-existing on main (failed in https://github.com/frostney/known-good-route/actions/runs/9876543210 on the same case) because the check assumed a 10ms clock tick.",
      ),
      { repository: "frostney/known-good-route" },
    );
    expect(sameRepoUrl).toEqual([]);
  });

  test("rejects invalid SHAs and unrelated histories without silently falling back to two-dot diff", async () => {
    const { dir, baseSha } = await createRepo();
    const invalid = checkNoLoosening({
      repositoryRoot: dir,
      baseSha: "abc123",
      headSha: baseSha,
      prBody: "",
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors[0]).toContain("full 40-character commit SHAs");

    git(dir, ["checkout", "--orphan", "unrelated"]);
    git(dir, ["rm", "-rf", "."]);
    await writeFile(join(dir, "README.md"), "orphan\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "orphan"]);
    const orphanSha = git(dir, ["rev-parse", "HEAD"]);

    const noMergeBase = checkNoLoosening({
      repositoryRoot: dir,
      baseSha,
      headSha: orphanSha,
      prBody: "",
    });
    expect(noMergeBase.ok).toBe(false);
    expect(noMergeBase.errors[0]).toContain("fetch-depth: 0");
  });

  test("CLI supports --help, rejects unknown flags, and reads --pr-body-file", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(
      join(dir, "src/app.ts"),
      "export const timeoutMs = 15000;\nexport const value = 1;\n",
    );
    git(dir, ["add", "src/app.ts"]);
    git(dir, ["commit", "-m", "raise timeout"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);
    const script = resolve(import.meta.dir, "check-no-loosening.mjs");

    const help = spawnSync("node", [script, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage: check-no-loosening.mjs");

    const unknown = spawnSync("node", [script, "--unknown-flag"], {
      encoding: "utf8",
    });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("Unknown option: --unknown-flag");

    const bodyFile = join(dir, "pr-body.md");
    await writeFile(
      bodyFile,
      evidenceBlock(
        "The 5000ms timeout check itself contradicted the upstream API SLA of 12000ms documented in docs/sla.md; raising it to 15000ms aligns the check with the spec.",
      ),
    );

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

    const pass = spawnSync(
      "node",
      [
        script,
        "--repository-root",
        dir,
        "--base-sha",
        baseSha,
        "--head-sha",
        headSha,
        "--pr-body-file",
        bodyFile,
      ],
      { encoding: "utf8" },
    );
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
