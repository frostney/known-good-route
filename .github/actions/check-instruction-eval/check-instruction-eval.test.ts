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
  EVAL_RECORD_BEGIN,
  EVAL_RECORD_END,
  matchInstructionPaths,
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
    comparisonMode: "skills-tree",
    evaluatedPaths: ["."],
    usedLocalOverrides: false,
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
  test("matches glob patterns accurately and fails closed on unsupported syntax or comment-only lists", () => {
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

    for (const bad of ["{a,b}/*.md", "!README.md", "[a-z].md"]) {
      expect(() => compileGlob(bad)).toThrow("Unsupported glob syntax");
    }
    expect(() => parsePathPatterns("# only comments\n  # another\n")).toThrow(
      "only comments",
    );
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

  test("passes with a valid subscription-authenticated record and allows later non-instruction commits", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const evalHeadSha = git(dir, ["rev-parse", "HEAD"]);

    await writeFile(join(dir, "README.md"), "# Docs tweak after eval\n");
    git(dir, ["add", "README.md"]);
    git(dir, ["commit", "-m", "docs: tweak readme"]);
    const latestHeadSha = git(dir, ["rev-parse", "HEAD"]);

    const result = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: latestHeadSha,
      prBody: makePrBody({ baseSha, headSha: evalHeadSha }),
      patterns: ["**/SKILL.md"],
    });
    expect(result.ok, result.errors.join("; ")).toBe(true);
    expect(result.skipped).toBe(false);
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

  test("rejects AI Gateway auth, tampered digests, contradictions, base/head errors, local overrides, uncovered paths, and missing required cases", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const cases: Array<[string, Record<string, unknown>, boolean?, { requireAllPass?: boolean; requiredCases?: string[] }?]> = [
      ["AI Gateway", { baseSha, headSha, authentication: "ai-gateway" }],
      ["recordDigest mismatch", { baseSha, headSha }, true],
      ["regression", { baseSha, headSha, base: { pass: 1, fail: 0, review: 0, error: 0, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 }, regressions: 1 }],
      ["Contradictory counts", { baseSha, headSha, base: { pass: 4, fail: 0, review: 0, error: 0, total: 4 }, head: { pass: 0, fail: 4, review: 0, error: 0, total: 4 }, regressions: 0 }],
      ["errored base", { baseSha, headSha, base: { pass: 0, fail: 0, review: 0, error: 1, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 } }],
      ["errored head", { baseSha, headSha, head: { pass: 0, fail: 0, review: 0, error: 1, total: 1 } }],
      ["local path overrides", { baseSha, headSha, usedLocalOverrides: true }],
      ["valid effort levels", { baseSha, headSha, efforts: ["turbo"] }],
      ["did not cover changed instruction file", { baseSha, headSha, comparisonMode: "instruction-overlay", evaluatedPaths: ["other/file.md"] }],
      ["require-all-pass", { baseSha, headSha, base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 }, head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 } }, false, { requireAllPass: true }],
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
  });

  test("CLI entrypoint exits 0 on valid env input and 1 with ::error:: on failure", async () => {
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
  });

  test("workflow contract keeps full-SHA pins on every external action, read-only permissions, and actionlint entry", async () => {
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
