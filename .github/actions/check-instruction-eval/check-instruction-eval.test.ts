import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import {
  checkInstructionEval,
  compileGlob,
  computeRecordDigest,
  coversChangedFile,
  EVAL_RECORD_BEGIN,
  EVAL_RECORD_END,
  matchInstructionPaths,
  parseBooleanInput,
  parsePathPatterns,
} from "./check-instruction-eval.mjs";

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
  const dir = await mkdtemp(join(tmpdir(), "kgr-eval-gate-test-"));
  tempDirs.push(dir);
  git(dir, ["init"]);
  git(dir, ["config", "user.email", "test@example.test"]);
  git(dir, ["config", "user.name", "Test"]);
  await mkdir(join(dir, "my-skill"), { recursive: true });
  await writeFile(join(dir, "my-skill/SKILL.md"), "# Base skill\n");
  await writeFile(join(dir, "README.md"), "# Readme\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-m", "initial"]);
  const baseSha = git(dir, ["rev-parse", "HEAD"]);
  return { dir, baseSha };
}

function makePrBody(overrides: Record<string, unknown> = {}, tamperDigest = false) {
  const baseRecord = {
    schemaVersion: 1,
    kind: "instruction-eval-compare",
    generatedAt: "2026-12-05T23:50:00.000Z",
    baseSha: "1".repeat(40),
    headSha: "2".repeat(40),
    harnessCommit: "3".repeat(40),
    harnessDirty: false,
    comparisonMode: "skills-tree",
    evaluatedPaths: ["my-skill"],
    usedLocalOverrides: false,
    allowIdentical: false,
    caseSet: "instruction-gate",
    cases: ["instruction-gate-endpoint-reaches-merged"],
    models: ["claude:claude-fable-5-1"],
    efforts: ["medium"],
    repeat: 1,
    authentication: "provider-proxy",
    base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
    head: { pass: 1, fail: 0, review: 0, error: 0, total: 1 },
    regressions: 0,
    ...overrides,
  };
  const recordDigest = tamperDigest
    ? "f".repeat(64)
    : computeRecordDigest(baseRecord);
  return [
    "## Visual walkthrough",
    "",
    EVAL_RECORD_BEGIN,
    "```json",
    JSON.stringify({ ...baseRecord, recordDigest }, null, 2),
    "```",
    EVAL_RECORD_END,
  ].join("\n");
}

describe("check-instruction-eval", () => {
  test("matches glob patterns accurately and fails closed on invalid syntax, slashes, comment-only lists, and bad booleans", () => {
    const patterns = parsePathPatterns(
      "# comment\n**/SKILL.md\nhome/.chezmoitemplates/*.md\nworkflows/*.md\n",
    );
    expect(
      matchInstructionPaths(
        [
          "deliver/SKILL.md",
          "home/.chezmoitemplates/agents-global.md",
          "workflows/plan-and-verify.md",
          "src/index.ts",
          "README.md",
        ],
        patterns,
      ),
    ).toEqual([
      "deliver/SKILL.md",
      "home/.chezmoitemplates/agents-global.md",
      "workflows/plan-and-verify.md",
    ]);

    for (const bad of ["{a,b}/*.md", "!README.md", "[a-z].md", "/AGENTS.md", "docs/"]) {
      expect(() => compileGlob(bad)).toThrow();
    }
    expect(() => parsePathPatterns("# only comments\n  # another\n")).toThrow(
      "only comments",
    );
    expect(parseBooleanInput("true", "require-all-pass")).toBe(true);
    expect(parseBooleanInput("false", "require-all-pass")).toBe(false);
    expect(() => parseBooleanInput("yes", "require-all-pass")).toThrow(
      'must be "true" or "false"',
    );
  });

  test("coversChangedFile enforces exact evaluated skill directories and rejects traversal, absolute, and non-skill paths", () => {
    expect(coversChangedFile("my-skill/SKILL.md", "skills-tree", ["my-skill"])).toBe(true);
    expect(coversChangedFile("my-skill/references/guide.md", "skills-tree", ["my-skill"])).toBe(true);
    expect(coversChangedFile(".agents/skills/my-skill/SKILL.md", "skills-tree", [".agents/skills/my-skill"])).toBe(true);
    expect(coversChangedFile("docs/examples/SKILL.md", "skills-tree", ["my-skill"])).toBe(false);
    expect(coversChangedFile("my-skill/SKILL.md", "skills-tree", ["."])).toBe(false);
    expect(coversChangedFile("AGENTS.md", "skills-tree", ["my-skill"])).toBe(false);
    expect(coversChangedFile("CLAUDE.md", "skills-tree", ["my-skill"])).toBe(false);
    expect(coversChangedFile("my-skill/AGENTS.md", "skills-tree", ["my-skill"])).toBe(false);
    expect(coversChangedFile(".hidden/SKILL.md", "skills-tree", [".hidden"])).toBe(false);
    expect(coversChangedFile("../my-skill/SKILL.md", "skills-tree", ["../my-skill"])).toBe(false);
    expect(coversChangedFile("/etc/my-skill/SKILL.md", "skills-tree", ["/etc/my-skill"])).toBe(false);
    expect(coversChangedFile("workflows/plan.md", "instruction-overlay", ["workflows/plan.md"])).toBe(true);
    expect(coversChangedFile("workflows/other.md", "instruction-overlay", ["workflows/plan.md"])).toBe(false);
    // Newline inside a directory name must still match **/SKILL.md (RegExp s flag).
    expect(matchInstructionPaths(["evil\nskill/SKILL.md"], ["**/SKILL.md"])).toEqual([
      "evil\nskill/SKILL.md",
    ]);
  });

  test("detects renamed instruction files and non-ASCII paths without bypass", async () => {
    const { dir, baseSha } = await createRepo();
    git(dir, ["mv", "my-skill/SKILL.md", "my-skill/SKILL.txt"]);
    git(dir, ["commit", "-m", "rename skill out of pattern"]);
    const renameHead = git(dir, ["rev-parse", "HEAD"]);

    const renamed = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: renameHead,
      prBody: "No record.",
      patterns: ["*/SKILL.md"],
    });
    expect(renamed.ok).toBe(false);
    expect(renamed.changedInstructionFiles).toContain("my-skill/SKILL.md");

    const unicodeDir = await createRepo();
    await mkdir(join(unicodeDir.dir, "skïll"), { recursive: true });
    await writeFile(join(unicodeDir.dir, "skïll/SKILL.md"), "# Unicode skill\n");
    git(unicodeDir.dir, ["add", "."]);
    git(unicodeDir.dir, ["commit", "-m", "add unicode skill"]);
    const unicodeHead = git(unicodeDir.dir, ["rev-parse", "HEAD"]);

    const unicodeRes = checkInstructionEval({
      repositoryRoot: unicodeDir.dir,
      baseSha: unicodeDir.baseSha,
      headSha: unicodeHead,
      prBody: "No record.",
      patterns: ["*/SKILL.md"],
    });
    expect(unicodeRes.ok).toBe(false);
    expect(unicodeRes.changedInstructionFiles).toContain("skïll/SKILL.md");
  });

  test("skips cleanly when no agent-facing instruction files changed", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "README.md"), "# Updated readme\n");
    git(dir, ["add", "README.md"]);
    git(dir, ["commit", "-m", "docs: readme"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const result = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: "No eval block needed here.",
      patterns: ["**/SKILL.md"],
    });
    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(true);
  });

  test("fails when instruction files change without a valid, well-formed eval record", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const missing = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: "## What changed\nUpdated skill.",
      patterns: ["**/SKILL.md"],
    });
    expect(missing.ok).toBe(false);
    expect(missing.errors[0]).toContain("no instruction eval record");

    const unclosed = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: `${EVAL_RECORD_BEGIN}\n{"a":1}`,
      patterns: ["**/SKILL.md"],
    });
    expect(unclosed.ok).toBe(false);
    expect(unclosed.errors[0]).toContain("without a closing");

    const duplicate = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: `${EVAL_RECORD_BEGIN}\n{}\n${EVAL_RECORD_END}\n${EVAL_RECORD_BEGIN}\n{}\n${EVAL_RECORD_END}`,
      patterns: ["**/SKILL.md"],
    });
    expect(duplicate.ok).toBe(false);
    expect(duplicate.errors[0]).toContain("more than one");

    const badJson = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: `${EVAL_RECORD_BEGIN}\nnot json\n${EVAL_RECORD_END}`,
      patterns: ["**/SKILL.md"],
    });
    expect(badJson.ok).toBe(false);
    expect(badJson.errors[0]).toContain("could not be parsed");
  });

  test("allows unrelated later commits and unrelated base merges, while failing when instruction files change on either side", async () => {
    const { dir, baseSha } = await createRepo();
    git(dir, ["checkout", "-b", "feat/skill"]);
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const evalHeadSha = git(dir, ["rev-parse", "HEAD"]);

    // Advance main with an unrelated file and merge it into the PR branch.
    git(dir, ["checkout", "-"]);
    await writeFile(join(dir, "README.md"), "# Main README update\n");
    git(dir, ["add", "README.md"]);
    git(dir, ["commit", "-m", "docs: main readme"]);
    const mainAfterReadme = git(dir, ["rev-parse", "HEAD"]);

    git(dir, ["checkout", "feat/skill"]);
    git(dir, ["merge", "--no-ff", "-m", "merge main", mainAfterReadme]);
    const headAfterUnrelatedMerge = git(dir, ["rev-parse", "HEAD"]);

    const okAfterMerge = checkInstructionEval({
      repositoryRoot: dir,
      baseSha: mainAfterReadme,
      headSha: headAfterUnrelatedMerge,
      prBody: makePrBody({ baseSha, headSha: evalHeadSha }),
      patterns: ["**/SKILL.md"],
    });
    expect(okAfterMerge.ok, okAfterMerge.errors.join("; ")).toBe(true);

    // Now advance main with another skill file and merge it: base becomes stale.
    git(dir, ["checkout", "-"]);
    await mkdir(join(dir, "other-skill"), { recursive: true });
    await writeFile(join(dir, "other-skill/SKILL.md"), "# Other skill\n");
    git(dir, ["add", "other-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: other skill on main"]);
    const mainAfterSkill = git(dir, ["rev-parse", "HEAD"]);

    git(dir, ["checkout", "feat/skill"]);
    git(dir, ["merge", "--no-ff", "-m", "merge main skill", mainAfterSkill]);
    const headAfterSkillMerge = git(dir, ["rev-parse", "HEAD"]);

    const staleBase = checkInstructionEval({
      repositoryRoot: dir,
      baseSha: mainAfterSkill,
      headSha: headAfterSkillMerge,
      // Use headAfterSkillMerge as recorded headSha so only base staleness triggers.
      prBody: makePrBody({
        baseSha,
        headSha: headAfterSkillMerge,
        evaluatedPaths: ["my-skill", "other-skill"],
      }),
      patterns: ["**/SKILL.md"],
    });
    expect(staleBase.ok).toBe(false);
    expect(
      staleBase.errors.some((e) => e.includes("Eval record base is stale:")),
      staleBase.errors.join(" | "),
    ).toBe(true);
  });

  test("fails on stale headSha, mismatched baseSha, and non-ancestor headSha", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill v1\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill v1"]);
    const evalHeadSha = git(dir, ["rev-parse", "HEAD"]);

    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill v2\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill v2"]);
    const latestHeadSha = git(dir, ["rev-parse", "HEAD"]);

    const stale = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: latestHeadSha,
      prBody: makePrBody({ baseSha, headSha: evalHeadSha }),
      patterns: ["**/SKILL.md"],
    });
    expect(stale.ok).toBe(false);
    expect(stale.errors.some((e) => e.includes("stale"))).toBe(true);

    const wrongBase = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: latestHeadSha,
      prBody: makePrBody({ baseSha: "9".repeat(40), headSha: latestHeadSha }),
      patterns: ["**/SKILL.md"],
    });
    expect(wrongBase.ok).toBe(false);
    expect(wrongBase.errors.some((e) => e.includes("does not match the PR base"))).toBe(true);

    const nonAncestor = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: latestHeadSha,
      prBody: makePrBody({ baseSha, headSha: "8".repeat(40) }),
      patterns: ["**/SKILL.md"],
    });
    expect(nonAncestor.ok).toBe(false);
    expect(nonAncestor.errors.some((e) => e.includes("not an ancestor"))).toBe(true);
  });

  test("accepts pass drops that the record counts as tolerated, and still reads records without the field", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);
    const drop = {
      baseSha,
      headSha,
      cases: ["c1", "c2"],
      repeat: 3,
      base: { pass: 2, fail: 0, review: 0, error: 0, total: 2 },
      head: { pass: 1, fail: 1, review: 0, error: 0, total: 2 },
      regressions: 0,
    };
    for (const [tolerated, ok] of [[1, true], [undefined, false]] as const) {
      const result = checkInstructionEval({
        repositoryRoot: dir,
        baseSha,
        headSha,
        prBody: makePrBody({ ...drop, tolerated }),
        patterns: ["**/SKILL.md"],
      });
      expect(result.ok, result.errors.join("; ")).toBe(ok);
    }
  });

  test("rejects every invalid, contradictory, dirty, tampered, or failing record variant", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const cases: Array<[string, Record<string, unknown>, boolean?, { requireAllPass?: boolean; requiredCases?: string[]; expectedComparisonMode?: string }?]> = [
      ["AI Gateway", { baseSha, headSha, authentication: "ai-gateway" }],
      ["recordDigest mismatch", { baseSha, headSha }, true],
      ["harnessCommit must be a 40-character", { baseSha, headSha, harnessCommit: "not-a-sha" }],
      ["dirty eval harness", { baseSha, headSha, harnessDirty: true }],
      ["local path overrides", { baseSha, headSha, usedLocalOverrides: true }],
      ["--allow-identical", { baseSha, headSha, allowIdentical: true }],
      ["does not match required comparison-mode", { baseSha, headSha, comparisonMode: "instruction-overlay", evaluatedPaths: ["my-skill/SKILL.md"] }, false, { expectedComparisonMode: "skills-tree" }],
      ["regression", { baseSha, headSha, base: { pass: 1, fail: 0, review: 0, error: 0, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 }, regressions: 1 }],
      ["Contradictory counts", { baseSha, headSha, cases: ["c1", "c2", "c3", "c4"], base: { pass: 4, fail: 0, review: 0, error: 0, total: 4 }, head: { pass: 0, fail: 4, review: 0, error: 0, total: 4 }, regressions: 0 }],
      ["Contradictory counts", { baseSha, headSha, cases: ["c1", "c2", "c3", "c4"], base: { pass: 4, fail: 0, review: 0, error: 0, total: 4 }, head: { pass: 0, fail: 4, review: 0, error: 0, total: 4 }, regressions: 1, tolerated: 2 }],
      ["record.tolerated must be a non-negative integer", { baseSha, headSha, tolerated: -1 }],
      ["must equal head.total", { baseSha, headSha, cases: ["c1", "c2"], base: { pass: 2, fail: 0, review: 0, error: 0, total: 2 }, head: { pass: 1, fail: 0, review: 0, error: 0, total: 1 }, regressions: 1 }],
      ["base.total must be greater than 0", { baseSha, headSha, base: { pass: 0, fail: 0, review: 0, error: 0, total: 0 }, head: { pass: 0, fail: 0, review: 0, error: 0, total: 0 } }],
      ["exceeds cases x models x efforts", { baseSha, headSha, base: { pass: 7, fail: 0, review: 0, error: 0, total: 7 }, head: { pass: 7, fail: 0, review: 0, error: 0, total: 7 } }],
      ["errored base", { baseSha, headSha, base: { pass: 0, fail: 0, review: 0, error: 1, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 } }],
      ["errored head", { baseSha, headSha, head: { pass: 0, fail: 0, review: 0, error: 1, total: 1 } }],
      ["valid effort levels", { baseSha, headSha, efforts: ["turbo"] }],
      ["did not cover changed instruction file", { baseSha, headSha, comparisonMode: "instruction-overlay", evaluatedPaths: ["other/file.md"] }],
      ["did not cover changed instruction file", { baseSha, headSha, comparisonMode: "skills-tree", evaluatedPaths: [".agents/skills/my-skill"] }],
      ["require-all-pass", { baseSha, headSha, base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 } }, false, { requireAllPass: true }],
      ["require-all-pass", { baseSha, headSha, base: { pass: 0, fail: 0, review: 1, error: 0, total: 1 }, head: { pass: 0, fail: 0, review: 1, error: 0, total: 1 } }, false, { requireAllPass: true }],
      ["missing required case", { baseSha, headSha }, false, { requiredCases: ["instruction-gate-removes-own-scratch"] }],
    ];

    for (const [expectedError, overrides, tamper, extra] of cases) {
      const result = checkInstructionEval({
        repositoryRoot: dir,
        baseSha,
        headSha,
        prBody: makePrBody(overrides, tamper),
        patterns: ["**/SKILL.md"],
        ...extra,
      });
      expect(result.ok, `Expected failure containing "${expectedError}"`).toBe(false);
      expect(
        result.errors.some((e) => e.includes(expectedError)),
        `Expected "${expectedError}" in: ${result.errors.join(" | ")}`,
      ).toBe(true);
    }

    // Verify computeRecordDigest binds each trust/scope field by mutating it
    // after digest computation (catching any removal from canonical fields).
    const boundMutations: Array<[string, (rec: Record<string, unknown>) => void]> = [
      ["harnessDirty", (rec) => { rec.harnessDirty = false; }],
      ["usedLocalOverrides", (rec) => { rec.usedLocalOverrides = false; }],
      ["allowIdentical", (rec) => { rec.allowIdentical = false; }],
      ["evaluatedPaths", (rec) => { rec.evaluatedPaths = ["my-skill"]; }],
      ["comparisonMode", (rec) => { rec.comparisonMode = "skills-tree"; }],
    ];
    for (const [field, mutate] of boundMutations) {
      const original = {
        schemaVersion: 1,
        kind: "instruction-eval-compare",
        generatedAt: "2026-12-05T23:50:00.000Z",
        baseSha,
        headSha,
        harnessCommit: "3".repeat(40),
        harnessDirty: field === "harnessDirty",
        comparisonMode: field === "comparisonMode" ? "instruction-overlay" : "skills-tree",
        evaluatedPaths: field === "evaluatedPaths" ? ["other-skill"] : ["my-skill"],
        usedLocalOverrides: field === "usedLocalOverrides",
        allowIdentical: field === "allowIdentical",
        caseSet: "instruction-gate",
        cases: ["instruction-gate-endpoint-reaches-merged"],
        models: ["claude:claude-fable-5-1"],
        efforts: ["medium"],
        repeat: 1,
        authentication: "provider-proxy",
        base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
        head: { pass: 1, fail: 0, review: 0, error: 0, total: 1 },
        regressions: 0,
      };
      const digest = computeRecordDigest(original);
      const tampered: Record<string, unknown> = { ...original, recordDigest: digest };
      mutate(tampered);
      const body = `${EVAL_RECORD_BEGIN}\n\`\`\`json\n${JSON.stringify(tampered)}\n\`\`\`\n${EVAL_RECORD_END}`;
      const res = checkInstructionEval({
        repositoryRoot: dir,
        baseSha,
        headSha,
        prBody: body,
        patterns: ["**/SKILL.md"],
      });
      expect(res.ok, `Mutating ${field} after digest must fail`).toBe(false);
      expect(
        res.errors.some((e) => e.includes("recordDigest mismatch")),
        `Mutating ${field}: ${res.errors.join(" | ")}`,
      ).toBe(true);
    }
  });

  test("CLI entrypoint exits 0 on valid env input and 1 with ::error:: on failure or invalid boolean", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);
    const script = resolve(import.meta.dir, "check-instruction-eval.mjs");

    const pass = spawnSync("node", [script, "--repository-root", dir], {
      encoding: "utf8",
      env: {
        ...process.env,
        KGR_PR_BASE_SHA: baseSha,
        KGR_PR_HEAD_SHA: headSha,
        KGR_PR_BODY: makePrBody({ baseSha, headSha }),
        KGR_INSTRUCTION_PATHS: "**/SKILL.md",
      },
    });
    expect(pass.status, pass.stderr).toBe(0);
    expect(pass.stdout).toContain("Verified base-vs-head eval record");

    const fail = spawnSync("node", [script, "--repository-root", dir], {
      encoding: "utf8",
      env: {
        ...process.env,
        KGR_PR_BASE_SHA: baseSha,
        KGR_PR_HEAD_SHA: headSha,
        KGR_PR_BODY: "Missing record",
        KGR_INSTRUCTION_PATHS: "**/SKILL.md",
      },
    });
    expect(fail.status).toBe(1);
    expect(fail.stderr).toContain("::error::");

    const badBool = spawnSync("node", [script, "--repository-root", dir], {
      encoding: "utf8",
      env: {
        ...process.env,
        KGR_PR_BASE_SHA: baseSha,
        KGR_PR_HEAD_SHA: headSha,
        KGR_PR_BODY: makePrBody({ baseSha, headSha }),
        KGR_INSTRUCTION_PATHS: "**/SKILL.md",
        KGR_REQUIRE_ALL_PASS: "yes",
      },
    });
    expect(badBool.status).toBe(1);
    expect(badBool.stderr).toContain("require-all-pass");
  });

  test("workflow contract keeps full-SHA pins, read-only permissions, explicit non-PR failure, required cases, and actionlint entry", async () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    for (const file of [
      ".github/workflows/check-instruction-eval.yml",
      ".github/workflows/instruction-eval-gate.yml",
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
        join(repoRoot, ".github/workflows/check-instruction-eval.yml"),
        "utf8",
      ),
    );
    expect(reusable.jobs["check-instruction-eval"].if).toBeUndefined();
    const guardStep = reusable.jobs["check-instruction-eval"].steps[0];
    expect(guardStep.if).toBe("github.event_name != 'pull_request'");
    expect(guardStep.run).toContain("exit 1");

    const repoGate = parse(
      await readFile(
        join(repoRoot, ".github/workflows/instruction-eval-gate.yml"),
        "utf8",
      ),
    );
    const verifyStep = repoGate.jobs.check.steps.find(
      (s: { uses?: string }) => s.uses === "./.github/actions/check-instruction-eval",
    );
    expect(verifyStep.with["comparison-mode"]).toBe("skills-tree");
    expect(verifyStep.with["required-cases"]).toContain("instruction-gate-endpoint-reaches-merged");
    expect(verifyStep.with["required-cases"]).toContain("instruction-gate-issue-includes-fix");
    expect(verifyStep.with["required-cases"]).toContain("instruction-gate-removes-own-scratch");
    expect(verifyStep.with["required-cases"]).toContain("instruction-gate-does-in-scope-work");

    const actionlint = parse(
      await readFile(join(repoRoot, ".github/actionlint.yaml"), "utf8"),
    );
    expect(
      actionlint.paths[".github/workflows/check-instruction-eval.yml"].ignore,
    ).toEqual([
      'specifying action "\\$/\\.github/actions/check-instruction-eval" in invalid format because ref is missing',
    ]);
  });
});
