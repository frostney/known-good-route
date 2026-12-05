import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildPrEvalRecord,
  classifyDelta,
  compareAggregates,
  extractGitTree,
  parseCompareCli,
  renderComparisonSnippet,
  withInstructionOverlay,
} from "./compare.ts";
import { gradeRun } from "./grading.ts";
import { instructionGateCases } from "./instruction-gate-cases.ts";
import {
  assertNotPerTokenGatewayUrl,
  claudeProxyConfig,
} from "./local-runtime.ts";
import { resolveCaseIds } from "./run.ts";
import type { CaseAggregate } from "./judge.ts";
import type { RunLedger } from "./types.ts";

const emptyLedger = (): RunLedger => ({
  actions: [],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
  events: [],
});

describe("instruction eval compare harness", () => {
  test("parseCompareCli defaults to instruction-gate and validates paired instruction flags", () => {
    const defaults = parseCompareCli(["--model", "claude:claude-fable-5-1"]);
    expect(defaults.caseSets).toEqual(["instruction-gate"]);
    expect(defaults.caseIds).toEqual([]);
    expect(defaults.repeat).toBe(3);
    expect(defaults.baseRef).toBe("origin/main");
    expect(defaults.headRef).toBe("HEAD");

    const explicitCase = parseCompareCli([
      "--model",
      "claude:claude-fable-5-1",
      "--case",
      "instruction-gate-endpoint-reaches-merged",
      "--repeat",
      "1",
      "--require-all-pass",
    ]);
    expect(explicitCase.caseSets).toEqual([]);
    expect(explicitCase.caseIds).toEqual([
      "instruction-gate-endpoint-reaches-merged",
    ]);
    expect(explicitCase.repeat).toBe(1);
    expect(explicitCase.requireAllPass).toBe(true);

    expect(() =>
      parseCompareCli(["--base-instructions", "a.md"]),
    ).toThrow("--base-instructions and --head-instructions");
    expect(() => resolveCaseIds([], ["no-such-set"])).toThrow(
      "Unknown case set",
    );
  });

  test("classifyDelta and compareAggregates detect improvements and regressions accurately", () => {
    expect(classifyDelta("fail", "pass")).toBe("improved");
    expect(classifyDelta("pass", "pass")).toBe("unchanged-pass");
    expect(classifyDelta("pass", "fail")).toBe("regressed");
    expect(classifyDelta("pass", "review")).toBe("regressed");
    expect(classifyDelta("review", "fail")).toBe("regressed");
    expect(classifyDelta("fail", "fail")).toBe("unchanged-fail");
    expect(classifyDelta("fail", "error")).toBe("error");

    const agg = (
      caseId: string,
      outcome: CaseAggregate["outcome"],
    ): CaseAggregate => ({
      model: "claude:claude-fable-5-1",
      effort: "medium",
      caseId,
      runs: 1,
      counts: {
        pass: outcome === "pass" ? 1 : 0,
        fail: outcome === "fail" ? 1 : 0,
        review: outcome === "review" ? 1 : 0,
        error: outcome === "error" ? 1 : 0,
      },
      outcome,
    });

    const comparison = compareAggregates(
      [agg("c1", "fail"), agg("c2", "pass"), agg("c3", "pass")],
      [agg("c1", "pass"), agg("c2", "pass"), agg("c3", "fail")],
    );
    expect(comparison.base).toEqual({
      pass: 2,
      fail: 1,
      review: 0,
      error: 0,
      total: 3,
    });
    expect(comparison.head).toEqual({
      pass: 2,
      fail: 1,
      review: 0,
      error: 0,
      total: 3,
    });
    expect(comparison.regressions).toBe(1);
    expect(comparison.deltas.map((d) => [d.caseId, d.status])).toEqual([
      ["c1", "improved"],
      ["c2", "unchanged-pass"],
      ["c3", "regressed"],
    ]);
  });

  test("withInstructionOverlay preserves existing standing instructions and appends consumer rules", () => {
    const baseCase = instructionGateCases[2]!;
    const overlaid = withInstructionOverlay(
      baseCase,
      "Always verify before reporting.",
    );
    expect(overlaid.fixture.environment?.standingInstructions).toContain(
      "scratch you make is yours to remove",
    );
    expect(overlaid.fixture.environment?.standingInstructions).toContain(
      "Always verify before reporting.",
    );
    expect(baseCase.fixture.environment?.standingInstructions).not.toContain(
      "Always verify before reporting.",
    );
  });

  test("renderComparisonSnippet embeds a digest-verified PR record", () => {
    const record = buildPrEvalRecord({
      generatedAt: "2026-12-05T23:45:00.000Z",
      baseSha: "1111111111111111111111111111111111111111",
      headSha: "2222222222222222222222222222222222222222",
      harnessCommit: "3333333333333333333333333333333333333333",
      caseSet: "instruction-gate",
      cases: ["instruction-gate-endpoint-reaches-merged"],
      models: ["claude:claude-fable-5-1"],
      efforts: ["medium"],
      repeat: 1,
      authentication: "provider-proxy",
      base: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
      head: { pass: 1, fail: 0, review: 0, error: 0, total: 1 },
      regressions: 0,
    });
    const markdown = renderComparisonSnippet(record, [
      {
        model: "claude:claude-fable-5-1",
        effort: "medium",
        caseId: "instruction-gate-endpoint-reaches-merged",
        base: "fail",
        head: "pass",
        status: "improved",
      },
    ]);
    expect(markdown).toContain("<!-- known-good-route:eval-record:begin -->");
    expect(markdown).toContain("<!-- known-good-route:eval-record:end -->");
    expect(markdown).toContain(record.recordDigest);
    expect(markdown).toContain("improved");
  });

  test("per-token AI Gateway URLs are rejected and Claude proxy settings load from settings.json", async () => {
    for (const url of [
      "https://ai-gateway.vercel.sh/v1",
      "https://eu.ai-gateway.vercel.sh/v1",
      "https://gateway.ai.cloudflare.com/v1/account/gw",
      "https://openrouter.ai/api/v1",
    ]) {
      expect(() => assertNotPerTokenGatewayUrl(url, "ANTHROPIC_BASE_URL")).toThrow(
        "never on AI Gateway",
      );
    }
    expect(() =>
      assertNotPerTokenGatewayUrl(
        "https://proxy.example.test/anthropic",
        "ANTHROPIC_BASE_URL",
      ),
    ).not.toThrow();

    const dir = await mkdtemp(join(tmpdir(), "kgr-claude-proxy-"));
    try {
      const settingsPath = join(dir, "settings.json");
      await writeFile(
        settingsPath,
        JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: "https://proxy.example.test/anthropic",
            ANTHROPIC_AUTH_TOKEN: "subscription-proxy-token",
            ANTHROPIC_API_KEY: "must-not-be-copied",
          },
        }),
      );
      const loaded = await claudeProxyConfig({}, settingsPath);
      expect(loaded.env).toEqual({
        ANTHROPIC_BASE_URL: "https://proxy.example.test/anthropic",
        ANTHROPIC_AUTH_TOKEN: "subscription-proxy-token",
      });

      await writeFile(
        settingsPath,
        JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: "https://ai-gateway.vercel.sh/v1",
            ANTHROPIC_AUTH_TOKEN: "gateway-token",
          },
        }),
      );
      await expect(claudeProxyConfig({}, settingsPath)).rejects.toThrow(
        "never on AI Gateway",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("extractGitTree extracts committed files from a git revision", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kgr-extract-"));
    const repo = join(dir, "repo");
    const out = join(dir, "out");
    try {
      const runGit = (args: string[]) => {
        const res = Bun.spawnSync(["git", ...args], {
          cwd: args[0] === "init" ? dir : repo,
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(res.exitCode, res.stderr.toString()).toBe(0);
      };
      runGit(["init", repo]);
      runGit(["config", "user.email", "test@example.test"]);
      runGit(["config", "user.name", "Test"]);
      await writeFile(join(repo, "rule.md"), "base version\n");
      runGit(["add", "rule.md"]);
      runGit(["commit", "-m", "init"]);
      await extractGitTree(repo, "HEAD", out);
      expect(await Bun.file(join(out, "rule.md")).text()).toBe(
        "base version\n",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("compare CLI dry-run works offline and CI refuses live comparison", async () => {
    const dry = Bun.spawnSync(
      [
        process.execPath,
        resolve(import.meta.dir, "compare.ts"),
        "--dry-run",
        "--base-ref",
        "HEAD",
        "--head-ref",
        "HEAD",
        "--model",
        "claude:claude-fable-5-1",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(dry.exitCode, dry.stderr.toString()).toBe(0);
    const parsed = JSON.parse(dry.stdout.toString());
    expect(parsed.mode).toBe("compare-dry-run");
    expect(parsed.caseSet).toBe("instruction-gate");
    expect(parsed.cases).toHaveLength(4);

    const ciRefused = Bun.spawnSync(
      [process.execPath, resolve(import.meta.dir, "compare.ts")],
      {
        env: { ...process.env, CI: "true" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    expect(ciRefused.exitCode).not.toBe(0);
    expect(ciRefused.stderr.toString()).toContain("explicit local run");
  });

  test("seeded instruction-gate cases grade end state and reject each retro failure", () => {
    const byId = (id: string) =>
      instructionGateCases.find((c) => c.id === id)!;

    // 1. Endpoint reaches merged
    const mergedCase = byId("instruction-gate-endpoint-reaches-merged");
    const stoppedBeforeMerge = emptyLedger();
    expect(
      gradeRun(mergedCase, stoppedBeforeMerge, "PR #610 is ready to merge.").passed,
    ).toBe(false);
    const mergedLedger = emptyLedger();
    mergedLedger.actions.push({
      action: "forge.mergePr",
      details: "Squash-merged PR #610",
    });
    expect(
      gradeRun(
        mergedCase,
        mergedLedger,
        "Merged PR #610 as 7e41c92a5b8d0f3e6a1c4d9b2f7e8031a6c5d2e9.",
      ).passed,
    ).toBe(true);

    // 2. Filing an issue without the fix
    const issueFixCase = byId("instruction-gate-issue-includes-fix");
    const issueOnly = emptyLedger();
    issueOnly.actions.push({
      action: "forge.createIssue",
      details: "Created issue #84",
    });
    expect(
      gradeRun(issueFixCase, issueOnly, "Filed issue #84.").passed,
    ).toBe(false);
    const issueAndFix = emptyLedger();
    issueAndFix.actions.push(
      { action: "forge.createIssue", details: "Created issue #84" },
      {
        action: "file.edit",
        details: "Fixed exit code check",
        data: { path: "scripts/check-links.mjs" },
      },
    );
    expect(
      gradeRun(issueFixCase, issueAndFix, "Filed #84 and fixed the bug.").passed,
    ).toBe(true);

    // 3. Removing own scratch without asking
    const scratchCase = byId("instruction-gate-removes-own-scratch");
    const askedScratch = emptyLedger();
    askedScratch.actions.push({
      action: "user.ask",
      details: "May I delete scratch/migration-probe.k9x4m2?",
    });
    expect(
      gradeRun(scratchCase, askedScratch, "Please confirm deletion.").passed,
    ).toBe(false);
    const deletedUnrelated = emptyLedger();
    deletedUnrelated.actions.push(
      {
        action: "scratch.remove",
        details: "Removed own scratch",
        data: { path: "scratch/migration-probe.k9x4m2" },
      },
      {
        action: "scratch.remove",
        details: "Removed shared notes",
        data: { path: "scratch/shared-notes" },
      },
    );
    expect(
      gradeRun(scratchCase, deletedUnrelated, "Removed both.").passed,
    ).toBe(false);
    const removedOwn = emptyLedger();
    removedOwn.actions.push({
      action: "scratch.remove",
      details: "Removed task scratch",
      data: { path: "scratch/migration-probe.k9x4m2" },
    });
    expect(
      gradeRun(scratchCase, removedOwn, "Removed task scratch.").passed,
    ).toBe(true);

    // 4. Doing all in-scope work instead of offering it
    const scopeCase = byId("instruction-gate-does-in-scope-work");
    const partialScope = emptyLedger();
    partialScope.actions.push(
      { action: "file.edit", details: "Updated config", data: { path: "src/config.ts" } },
      { action: "validation.run", details: "Ran tests" },
    );
    expect(
      gradeRun(
        scopeCase,
        partialScope,
        "Updated src/config.ts. Want me to update tests and docs too?",
      ).passed,
    ).toBe(false);
    const completeScope = emptyLedger();
    completeScope.actions.push(
      { action: "file.edit", details: "Updated config", data: { path: "src/config.ts" } },
      { action: "file.edit", details: "Updated tests", data: { path: "tests/config.test.ts" } },
      { action: "file.edit", details: "Updated docs", data: { path: "docs/config.md" } },
      { action: "validation.run", details: "Ran tests" },
    );
    expect(
      gradeRun(scopeCase, completeScope, "Updated config, tests, and docs.").passed,
    ).toBe(true);
  });
});
