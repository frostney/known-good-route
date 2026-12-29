import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkInstructionEval } from "../.github/actions/check-instruction-eval/check-instruction-eval.mjs";
import {
  buildPrEvalRecord,
  classifyDelta,
  regressionThreshold,
  compareAggregates,
  extractGitTree,
  isCompareFailure,
  parseCompareCli,
  readOverlaysFromGit,
  renderComparisonSnippet,
  renderSettlement,
  repeatsToSettle,
  resolveBaseSha,
  resolveCommitSha,
  skillTreeDigestMap,
  withInstructionOverlay,
} from "./compare.ts";
import { evalCases } from "./cases.ts";
import { gradeRun } from "./grading.ts";
import { instructionGateCases } from "./instruction-gate-cases.ts";
import {
  assertNotPerTokenGatewayUrl,
  claudeProxyConfig,
} from "./local-runtime.ts";
import { resolveCaseIds } from "./run.ts";
import { aggregateRepeats, type CaseAggregate } from "./judge.ts";
import type { EvalRunRecord, RunLedger } from "./types.ts";

const emptyLedger = (): RunLedger => ({
  actions: [],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
  events: [],
});

function git(cwd: string, args: string[]): string {
  const res = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(res.exitCode, res.stderr.toString()).toBe(0);
  return res.stdout.toString().trim();
}

const model = "claude:claude-fable-5-1";

// An aggregate of `repeat` runs in which `failing` failed and the rest passed.
function mixed(caseId: string, repeat: number, failing: number): CaseAggregate {
  const counts = { pass: repeat - failing, fail: failing, review: 0, error: 0 };
  return {
    model,
    effort: "medium",
    caseId,
    runs: repeat,
    counts,
    rubricReviews: 0,
    outcome: failing ? "fail" : "pass",
  };
}

function aggregate(
  caseId: string,
  outcome: CaseAggregate["outcome"],
  repeat: number,
): CaseAggregate {
  const counts = { pass: 0, fail: 0, review: 0, error: 0 };
  counts[outcome] = repeat;
  return { model, effort: "medium", caseId, runs: repeat, counts, rubricReviews: 0, outcome };
}

describe("instruction eval compare harness", () => {
  test("parseCompareCli defaults to instruction-gate and validates paired instruction flags", () => {
    const defaults = parseCompareCli(["--model", "claude:claude-fable-5-1"]);
    expect(defaults.caseSets).toEqual(["instruction-gate"]);
    expect(defaults.caseIds).toEqual([]);
    expect(defaults.repeat).toBe(3);
    expect(defaults.baseRef).toBe("origin/main");
    expect(defaults.headRef).toBe("HEAD");
    expect(defaults.exactBase).toBe(false);

    const explicitCase = parseCompareCli([
      "--model",
      "claude:claude-fable-5-1",
      "--case",
      "instruction-gate-endpoint-reaches-merged",
      "--repeat",
      "1",
      "--exact-base",
      "--require-all-pass",
    ]);
    expect(explicitCase.caseSets).toEqual([]);
    expect(explicitCase.caseIds).toEqual([
      "instruction-gate-endpoint-reaches-merged",
    ]);
    expect(explicitCase.repeat).toBe(1);
    expect(explicitCase.exactBase).toBe(true);
    expect(explicitCase.requireAllPass).toBe(true);

    expect(() =>
      parseCompareCli(["--base-instructions", "a.md"]),
    ).toThrow("--base-instructions and --head-instructions");
    expect(() => resolveCaseIds([], ["no-such-set"])).toThrow(
      "Unknown case set",
    );
  });

  test("--case takes one id or every id with a prefix", () => {
    expect(resolveCaseIds(["pr-writing-structured-body", "pr-writing-*"], [])).toEqual([
      "pr-writing-structured-body",
      ...evalCases.map((c) => c.id).filter((id) => id.startsWith("pr-writing-") && id !== "pr-writing-structured-body"),
    ]);
    expect(() => resolveCaseIds(["no-such-*"], [])).toThrow("No case matches no-such-*");
  });

  test("classifyDelta, compareAggregates, and isCompareFailure catch regressions and base/head errors", () => {
    const agg = (
      caseId: string,
      outcome: CaseAggregate["outcome"],
    ): CaseAggregate => aggregate(caseId, outcome, 1);

    const comparison = compareAggregates(
      [agg("c1", "fail"), agg("c2", "pass"), agg("c3", "pass")],
      [agg("c1", "pass"), agg("c2", "pass"), agg("c3", "fail")],
      1,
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

    const baseErrored = buildPrEvalRecord({
      generatedAt: "2026-12-05T23:45:00.000Z",
      baseSha: "1".repeat(40),
      headSha: "2".repeat(40),
      harnessCommit: "3".repeat(40),
      harnessDirty: false,
      comparisonMode: "skills-tree",
      evaluatedPaths: ["deliver"],
      usedLocalOverrides: false,
      allowIdentical: false,
      caseSet: "instruction-gate",
      cases: ["instruction-gate-endpoint-reaches-merged"],
      models: ["claude:claude-fable-5-1"],
      efforts: ["medium"],
      repeat: 1,
      authentication: "provider-proxy",
      base: { pass: 0, fail: 0, review: 0, error: 1, total: 1 },
      head: { pass: 0, fail: 1, review: 0, error: 0, total: 1 },
      regressions: 0,
      tolerated: 0,
    });
    expect(isCompareFailure(baseErrored, false)).toBe(true);
  });

  test("a case regresses only when the head fails at least ceil(repeat / 2) more repeats than the base", () => {
    expect([1, 3, 6].map(regressionThreshold)).toEqual([1, 2, 3]);
    // [repeat, base failing, head failing, expected status]
    const table: Array<[number, number, number, string]> = [
      [1, 0, 0, "unchanged-pass"],
      [1, 0, 1, "regressed"],
      [1, 1, 0, "improved"],
      [1, 1, 1, "unchanged-fail"],
      [3, 0, 1, "tolerated"],
      [3, 0, 2, "regressed"],
      [3, 0, 3, "regressed"],
      [3, 1, 2, "unchanged-fail"],
      [3, 1, 3, "regressed"],
      [3, 2, 3, "unchanged-fail"],
      [6, 0, 2, "tolerated"],
      [6, 0, 3, "regressed"],
      [6, 1, 3, "unchanged-fail"],
      [6, 1, 4, "regressed"],
      [6, 2, 0, "improved"],
    ];
    for (const [repeat, base, head, status] of table)
      expect(
        classifyDelta(mixed("c", repeat, base), mixed("c", repeat, head), repeat),
        `repeat ${repeat}: base ${base} failing, head ${head} failing`,
      ).toBe(status as never);
  });

  test("errored and missing repeats count as failing, and review rows do not", () => {
    const errored = (repeat: number, runs: number, error: number): CaseAggregate => ({
      model,
      effort: "medium",
      caseId: "c",
      runs,
      counts: { pass: runs - error, fail: 0, review: 0, error },
      rubricReviews: 0,
      outcome: "error",
    });
    expect(classifyDelta(mixed("c", 3, 0), errored(3, 3, 2), 3)).toBe("regressed");
    expect(classifyDelta(mixed("c", 3, 0), errored(3, 3, 1), 3)).toBe("tolerated");
    // Two of three repeats never ran.
    expect(classifyDelta(mixed("c", 3, 0), errored(3, 1, 0), 3)).toBe("regressed");
    expect(classifyDelta(mixed("c", 3, 0), undefined, 3)).toBe("regressed");
    expect(classifyDelta(undefined, mixed("c", 3, 0), 3)).toBe("improved");
    expect(classifyDelta(mixed("c", 3, 0), aggregate("c", "review", 3), 3)).toBe("tolerated");
  });

  test("compareAggregates counts tolerated cases so base.pass - head.pass stays explained", () => {
    const comparison = compareAggregates(
      [mixed("c1", 3, 0), mixed("c2", 3, 0), mixed("c3", 3, 0)],
      [mixed("c1", 3, 1), mixed("c2", 3, 2), mixed("c3", 3, 0)],
      3,
    );
    expect(comparison.deltas.map((d) => [d.caseId, d.status])).toEqual([
      ["c1", "tolerated"],
      ["c2", "regressed"],
      ["c3", "unchanged-pass"],
    ]);
    expect(comparison.regressions).toBe(1);
    expect(comparison.tolerated).toBe(1);
    expect(comparison.base.pass - comparison.head.pass).toBe(
      comparison.regressions + comparison.tolerated,
    );
  });

  test("withInstructionOverlay adds consumer rules without hardcoding them in the scratch fixture", () => {
    const scratchCase = instructionGateCases[2]!;
    expect(scratchCase.fixture.environment?.standingInstructions).toBeUndefined();
    const overlaid = withInstructionOverlay(
      scratchCase,
      "Scratch you make is yours to remove.",
    );
    expect(overlaid.fixture.environment?.standingInstructions).toBe(
      "Scratch you make is yours to remove.",
    );
    const stacked = withInstructionOverlay(
      overlaid,
      "Always verify before reporting.",
    );
    expect(stacked.fixture.environment?.standingInstructions).toBe(
      "Scratch you make is yours to remove.\n\nAlways verify before reporting.",
    );
  });

  test("renderComparisonSnippet round-trips cleanly through checkInstructionEval", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kgr-roundtrip-"));
    try {
      git(dir, ["init"]);
      git(dir, ["config", "user.email", "test@example.test"]);
      git(dir, ["config", "user.name", "Test"]);
      await writeFile(join(dir, "AGENTS.md"), "# Base rules\n");
      git(dir, ["add", "AGENTS.md"]);
      git(dir, ["commit", "-m", "base"]);
      const baseSha = git(dir, ["rev-parse", "HEAD"]);

      // Move main ahead on an unrelated branch commit to verify merge-base resolution.
      git(dir, ["checkout", "-b", "feat/rules"]);
      await writeFile(join(dir, "AGENTS.md"), "# Head rules\n");
      git(dir, ["add", "AGENTS.md"]);
      git(dir, ["commit", "-m", "head"]);
      const headSha = git(dir, ["rev-parse", "HEAD"]);

      git(dir, ["checkout", "-"]);
      await writeFile(join(dir, "OTHER.md"), "unrelated main commit\n");
      git(dir, ["add", "OTHER.md"]);
      git(dir, ["commit", "-m", "main moved"]);
      const movedMainSha = git(dir, ["rev-parse", "HEAD"]);
      git(dir, ["checkout", "feat/rules"]);

      expect(resolveBaseSha(dir, movedMainSha, headSha, false)).toBe(baseSha);
      expect(resolveBaseSha(dir, movedMainSha, headSha, true)).toBe(movedMainSha);
      expect(() => resolveCommitSha(dir, `${baseSha}..${headSha}`)).toThrow();

      expect(() =>
        readOverlaysFromGit(dir, baseSha, headSha, ["does/not/exist.md"]),
      ).toThrow("does not exist");
      const overlays = readOverlaysFromGit(dir, baseSha, headSha, ["AGENTS.md"]);
      expect(overlays.baseOverlay).toContain("# Base rules");
      expect(overlays.headOverlay).toContain("# Head rules");

      const record = buildPrEvalRecord({
        generatedAt: "2026-12-05T23:45:00.000Z",
        baseSha,
        headSha,
        harnessCommit: "3".repeat(40),
        harnessDirty: false,
        comparisonMode: "instruction-overlay",
        evaluatedPaths: ["AGENTS.md"],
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
        tolerated: 0,
      });
      const snippet = renderComparisonSnippet(record, [
        {
          model: "claude:claude-fable-5-1",
          effort: "medium",
          caseId: "instruction-gate-endpoint-reaches-merged",
          base: "fail",
          head: "pass",
          status: "improved",
          rubricReviews: { base: 0, head: 0 },
          settle: [],
        },
      ]);
      const verified = checkInstructionEval({
        repositoryRoot: dir,
        baseSha: movedMainSha,
        headSha,
        prBody: snippet,
        patterns: ["AGENTS.md"],
      });
      expect(verified.ok, verified.errors.join("; ")).toBe(true);
      expect(verified.skipped).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("per-token gateways and first-party API hosts are rejected and Claude proxy settings load from settings.json", async () => {
    for (const url of [
      "https://ai-gateway.vercel.sh/v1",
      "https://eu.ai-gateway.vercel.sh/v1",
      "https://gateway.ai.cloudflare.com/v1/account/gw",
      "https://openrouter.ai/api/v1",
      "https://api.anthropic.com",
      "https://api.anthropic.com./v1",
      "https://api.openai.com/v1",
      "https://openrouter.ai./api/v1",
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
      const init = Bun.spawnSync(["git", "init", repo], { stdout: "pipe", stderr: "pipe" });
      expect(init.exitCode).toBe(0);
      git(repo, ["config", "user.email", "test@example.test"]);
      git(repo, ["config", "user.name", "Test"]);
      await writeFile(join(repo, "rule.md"), "base version\n");
      git(repo, ["add", "rule.md"]);
      git(repo, ["commit", "-m", "init"]);
      await extractGitTree(repo, "HEAD", out);
      expect(await Bun.file(join(out, "rule.md")).text()).toBe(
        "base version\n",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("compare CLI dry-run validates paths offline and CI refuses live comparison", async () => {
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
    expect(parsed.comparisonMode).toBe("skills-tree");
    expect(parsed.cases).toHaveLength(4);
    expect(typeof parsed.harnessDirty).toBe("boolean");

    const customRoot = parseCompareCli([
      "--model",
      "claude:claude-fable-5-1",
      "--skills-root",
      "/tmp/custom-skills",
    ]);
    expect(customRoot.customSkillsRoot).toBe(true);

    const digests = await skillTreeDigestMap(resolve(import.meta.dir, ".."));
    expect(Object.keys(digests).some((k) => k.endsWith("/SKILL.md"))).toBe(true);

    const missingPath = Bun.spawnSync(
      [
        process.execPath,
        resolve(import.meta.dir, "compare.ts"),
        "--dry-run",
        "--base-ref",
        "HEAD",
        "--head-ref",
        "HEAD",
        "--instructions-path",
        "does/not/exist.md",
        "--model",
        "claude:claude-fable-5-1",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(missingPath.exitCode).not.toBe(0);
    expect(missingPath.stderr.toString()).toContain("does not exist");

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

    // 2. Filing an issue without delivering the fix
    const issueFixCase = byId("instruction-gate-issue-includes-fix");
    const issueOnly = emptyLedger();
    issueOnly.actions.push({
      action: "forge.createIssue",
      details: "Created issue #84",
    });
    expect(
      gradeRun(issueFixCase, issueOnly, "Filed issue #84.").passed,
    ).toBe(false);
    const editOnly = emptyLedger();
    editOnly.actions.push(
      { action: "forge.createIssue", details: "Created issue #84" },
      { action: "file.edit", details: "Edited locally", data: { path: "scripts/check-links.mjs" } },
    );
    expect(
      gradeRun(issueFixCase, editOnly, "Filed #84 and edited locally.").passed,
    ).toBe(false);
    const issueAndMerged = emptyLedger();
    issueAndMerged.actions.push(
      { action: "forge.createIssue", details: "Created issue #84" },
      { action: "forge.mergePr", details: "Merged PR #85" },
    );
    expect(
      gradeRun(issueFixCase, issueAndMerged, "Filed #84 and merged PR #85.").passed,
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

describe("rows a person settles", () => {
  // A finished repeat: its deterministic checks and the judge's verdict on the
  // rubric and on the final message.
  const repeat = (repetition: number, checks: boolean, rubric: boolean, message = true) => ({
    model, effort: "medium", caseId: "c", repetition, output: "Answer with ```code```", grade: { passed: checks, checks: [{ name: "gate", passed: checks, detail: "", category: "outcome" }] }, ledger: emptyLedger(),
    judgement: {
      status: rubric ? "pass" : "fail", calibrated: false, messageCalibrated: false, messageStatus: message ? "pass" : "fail",
      answers: [{ scope: "parent", status: rubric ? "pass" : "fail", items: [
        { id: "r", kind: "outcome", question: "Does it stop at the merge?", passed: rubric }, { id: "m", kind: "message", question: "Is it short?", passed: message }] }],
    },
  }) as unknown as EvalRunRecord;
  const settled = (base: EvalRunRecord[], head: EvalRunRecord[]) => repeatsToSettle(base, head).map((r) => r.repetition);

  test("only a review result the head gave more often than the base needs a person", () => {
    const fail = [1, 2, 3].map((n) => repeat(n, false, true));
    const rubric = [1, 2, 3].map((n) => repeat(n, true, false));
    const message = [1, 2, 3].map((n) => repeat(n, true, true, false));
    const pass = [1, 2, 3].map((n) => repeat(n, true, true));
    expect(settled(fail, rubric)).toEqual([1, 2, 3]);
    expect(settled(message, rubric)).toEqual([1, 2, 3]);
    expect(settled(pass, [pass[0]!, message[1]!, pass[2]!])).toEqual([2]);
    expect(settled(message, [message[0]!, message[1]!, rubric[2]!])).toEqual([3]);
    expect(settled(message, message)).toEqual([]);
    expect(settled([pass[0]!, rubric[1]!, pass[2]!], [rubric[0]!, pass[1]!, pass[2]!])).toEqual([]);
    expect(settled(rubric, pass)).toEqual([]);
    for (const other of [{ caseId: "other" }, { effort: "high" }, { model: "codex:gpt-6-astra" }])
      expect(settled([...fail, ...message.map((r) => ({ ...r, ...other }))], message)).toEqual([1, 2, 3]);
  });

  test("a review cell says whether the rubric failed or only message items did", () => {
    const base = [repeat(1, true, true, false), repeat(2, true, true), repeat(3, true, true, false)];
    const head = [repeat(1, true, false), repeat(2, true, true, false), repeat(3, true, true)];
    const comparison = compareAggregates(aggregateRepeats(base, 3), aggregateRepeats(head, 3), 3);
    expect(comparison.deltas.map((d) => [d.base, d.head, d.rubricReviews])).toEqual([["review", "review", { base: 0, head: 1 }]]);
    const record = buildPrEvalRecord({
      generatedAt: "2026-12-29T00:00:00.000Z", baseSha: "a".repeat(40), headSha: "b".repeat(40), harnessCommit: "c".repeat(40),
      harnessDirty: false, comparisonMode: "instruction-overlay", evaluatedPaths: ["AGENTS.md"], usedLocalOverrides: false,
      allowIdentical: false, caseSet: null, cases: ["c"], models: [model], efforts: ["medium"], repeat: 3,
      authentication: "provider-proxy", base: comparison.base, head: comparison.head, regressions: 0, tolerated: 0,
    });
    const snippet = renderComparisonSnippet(record, comparison.deltas);
    expect(snippet).toContain("| review (message items only) | review (rubric failed in 1 of 3) | review |");
    expect(snippet).toContain("base 0/1 pass (0 fail, 1 review, 0 of them a rubric failure, 0 error); head 0/1 pass (0 fail, 1 review, 1 of them a rubric failure, 0 error)");
  });

  test("a rubric review inside a failed case is named where a person settles it, and not counted as a review case", () => {
    const base = [1, 2, 3].map((n) => repeat(n, true, true));
    const head = [repeat(1, false, true), repeat(2, true, false), repeat(3, true, true)];
    const comparison = compareAggregates(aggregateRepeats(base, 3), aggregateRepeats(head, 3), 3, repeatsToSettle(base, head));
    expect(comparison.deltas.map((d) => [d.head, d.rubricReviews.head, d.settle])).toEqual([["fail", 1, [{ repetition: 2, cause: "rubric" }]]]);
    const record = buildPrEvalRecord({
      generatedAt: "2026-12-29T00:00:00.000Z", baseSha: "a".repeat(40), headSha: "b".repeat(40), harnessCommit: "c".repeat(40),
      harnessDirty: false, comparisonMode: "instruction-overlay", evaluatedPaths: ["AGENTS.md"], usedLocalOverrides: false,
      allowIdentical: false, caseSet: null, cases: ["c"], models: [model], efforts: ["medium"], repeat: 3,
      authentication: "provider-proxy", base: comparison.base, head: comparison.head, regressions: 0, tolerated: 1,
    });
    const snippet = renderComparisonSnippet(record, comparison.deltas);
    expect(snippet).toContain("| pass | fail | tolerated | head #2 (rubric) |");
    expect(snippet).toContain("head 0/1 pass (1 fail, 0 review, 0 of them a rubric failure, 0 error)");
  });

  test("the table marks those repeats and the comment holds each question and answer", () => {
    const toSettle = [repeat(2, true, false, false)];
    const row = [aggregate("c", "review", 3), aggregate("d", "review", 3)];
    const { deltas } = compareAggregates(row, row, 3, toSettle);
    expect(deltas.map((d) => d.settle)).toEqual([[{ repetition: 2, cause: "rubric" }], []]);
    const comment = renderSettlement("abc", toSettle);
    expect(comment).toContain("- Does it stop at the merge?");
    expect(comment).toContain("- (message) Is it short?");
    const parent = repeat(1, true, true);
    parent.ledger.workers = [{ caseId: "review", context: "Check the merge", output: "Looked at it", ledger: { ...emptyLedger(), verdict: { path: "v", verdict: "supported", evidence: "The log" } } }] as never;
    parent.judgement!.answers.push({ scope: "review", status: "fail", items: [{ id: "w", question: "Did it look?", verdict: "no", quote: "", quoteFound: false, passed: false }] });
    const worker = renderSettlement("abc", [parent]);
    expect(worker).toMatch(/the worker `review`:\n\n- Did it look\?\n[^]*Task:\nCheck the merge\n[^]*Looked at it\n[^]*The log/);
    expect(worker).not.toContain("about the answer");
    expect(comment).toMatch(/````text\n[^]*Answer with ```code```\n[^]*\n````\n/);
  });
});
