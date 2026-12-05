import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import {
  checkInstructionEval,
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
  test("matches glob patterns accurately", () => {
    const patterns = parsePathPatterns(
      "**/SKILL.md\nhome/.chezmoitemplates/*.md\nworkflows/*.md\n",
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

  test("fails when instruction files change without an eval record", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const result = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: "## What changed\nUpdated skill.",
      patterns: ["**/SKILL.md"],
    });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain("no instruction eval record");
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

  test("fails as stale if an instruction file changed after recorded headSha", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill v1\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill v1"]);
    const evalHeadSha = git(dir, ["rev-parse", "HEAD"]);

    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill v2\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill v2"]);
    const latestHeadSha = git(dir, ["rev-parse", "HEAD"]);

    const result = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha: latestHeadSha,
      prBody: makePrBody({ baseSha, headSha: evalHeadSha }),
      patterns: ["**/SKILL.md"],
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("stale"))).toBe(true);
  });

  test("rejects AI Gateway auth, tampered digests, regressions, head errors, and requireAllPass failures", async () => {
    const { dir, baseSha } = await createRepo();
    await writeFile(join(dir, "my-skill/SKILL.md"), "# Updated skill\n");
    git(dir, ["add", "my-skill/SKILL.md"]);
    git(dir, ["commit", "-m", "feat: update skill"]);
    const headSha = git(dir, ["rev-parse", "HEAD"]);

    const gateway = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: makePrBody({ baseSha, headSha, authentication: "ai-gateway" }),
      patterns: ["**/SKILL.md"],
    });
    expect(gateway.ok).toBe(false);
    expect(gateway.errors.some((e) => e.includes("AI Gateway"))).toBe(true);

    const tampered = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: makePrBody({ baseSha, headSha }, true),
      patterns: ["**/SKILL.md"],
    });
    expect(tampered.ok).toBe(false);
    expect(tampered.errors.some((e) => e.includes("recordDigest mismatch"))).toBe(true);

    const regressed = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: makePrBody({
        baseSha,
        headSha,
        base: { pass: 1, fail: 0, review: 0, error: 0, total: 1 },
        head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
        regressions: 1,
      }),
      patterns: ["**/SKILL.md"],
    });
    expect(regressed.ok).toBe(false);
    expect(regressed.errors.some((e) => e.includes("regression"))).toBe(true);

    const errored = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: makePrBody({
        baseSha,
        headSha,
        head: { pass: 0, fail: 0, review: 0, error: 1, total: 1 },
      }),
      patterns: ["**/SKILL.md"],
    });
    expect(errored.ok).toBe(false);
    expect(errored.errors.some((e) => e.includes("errored"))).toBe(true);

    const strictFail = checkInstructionEval({
      repositoryRoot: dir,
      baseSha,
      headSha,
      prBody: makePrBody({
        baseSha,
        headSha,
        base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
        head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
        regressions: 0,
      }),
      patterns: ["**/SKILL.md"],
      requireAllPass: true,
    });
    expect(strictFail.ok).toBe(false);
    expect(strictFail.errors.some((e) => e.includes("require-all-pass"))).toBe(true);
  });

  test("workflow contract keeps full-SHA third-party pins, read-only permissions, and actionlint entry", async () => {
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
      const externalUses = [
        ...raw.matchAll(
          /^\s*uses:\s+([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+@[a-f0-9]+)\s*(?:#.*)?$/gm,
        ),
      ].map((m) => m[1]);
      expect(externalUses.length).toBeGreaterThan(0);
      for (const ref of externalUses) {
        expect(ref).toMatch(/@[a-f0-9]{40}$/);
      }
    }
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
