import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  computeRecordDigest,
  EVAL_RECORD_BEGIN,
  EVAL_RECORD_END,
  gateFailures,
  VALID_EFFORTS,
} from "../.github/actions/check-instruction-eval/check-instruction-eval.mjs";
import { evalCases } from "./cases.ts";
import { validateCases } from "./grading.ts";
import {
  aggregateRepeats,
  judgesFromFlags,
  parseJudgeEffort,
  renderAnswer,
  reviewCause,
  reviewCount,
  reviewLabel,
  rowOutcome,
  type CaseAggregate,
  type ReviewCause,
  type JudgeEffort,
  type RowOutcome,
} from "./judge.ts";
import {
  cancelLocalRuns,
  defaultModels,
  parseModel,
  runAuthentication,
} from "./local-runtime.ts";
import { claimTranscripts, outputExists } from "./output-claim.ts";
import {
  buildJudgePlan,
  executeEvalJobs,
  expandEvalJobs,
  parseFlagArgs,
  recordAnswers,
  resolveRunModels,
  resolveCaseIds,
} from "./run.ts";
import { loadSkills, validateSkillReferences } from "./skill-loader.ts";
import { freezeSnapshot, treeManifest } from "./snapshot.ts";
import type { EvalCase, EvalRunRecord } from "./types.ts";

export { computeRecordDigest, EVAL_RECORD_BEGIN, EVAL_RECORD_END };

export interface OutcomeCounts {
  pass: number;
  fail: number;
  review: number;
  error: number;
  total: number;
}

export type DeltaStatus =
  | "improved"
  | "unchanged-pass"
  | "unchanged-fail"
  | "regressed"
  | "tolerated"
  | "review"
  | "error";

export interface CaseDelta {
  model: string;
  effort: string;
  caseId: string;
  base: RowOutcome;
  head: RowOutcome;
  status: DeltaStatus;
  // The `review` repeats on each side in which the judge failed the rubric.
  rubricReviews: { base: number; head: number };
  // The head repeats a person settles before the merge, with each one's cause.
  settle: { repetition: number; cause: ReviewCause }[];
}

export type ComparisonMode = "skills-tree" | "instruction-overlay";

export interface PrEvalRecord {
  schemaVersion: 1;
  kind: "instruction-eval-compare";
  generatedAt: string;
  baseSha: string;
  headSha: string;
  harnessCommit: string;
  harnessDirty: boolean;
  comparisonMode: ComparisonMode;
  evaluatedPaths: string[];
  usedLocalOverrides: boolean;
  allowIdentical: boolean;
  caseSet: string | null;
  cases: string[];
  models: string[];
  efforts: string[];
  repeat: number;
  authentication: "native-cli-login" | "provider-proxy";
  base: OutcomeCounts;
  head: OutcomeCounts;
  regressions: number;
  // Cases whose base passed every repeat and whose head did not, by fewer
  // failing repeats than the regression threshold. Optional for records made
  // before the field existed, which read as 0.
  tolerated?: number;
  recordDigest: string;
}

export interface CompareOptions {
  dryRun: boolean;
  exactBase: boolean;
  allowIdentical: boolean;
  requireAllPass: boolean;
  repo: string;
  baseRef: string;
  headRef: string;
  baseSkillsRoot: string | undefined;
  headSkillsRoot: string | undefined;
  skillsRoot: string;
  customSkillsRoot: boolean;
  skillsSubdir: string;
  instructionPaths: string[];
  baseInstructionsFiles: string[];
  headInstructionsFiles: string[];
  models: string[];
  efforts: string[];
  caseIds: string[];
  caseSets: string[];
  repeat: number;
  judges: { codex: string; claude: string };
  sameFamilyJudge: boolean;
  judgeEffort: JudgeEffort;
  concurrency: number;
  output: string;
}

export function parseCompareCli(args: string[]): CompareOptions {
  const { values, last, positive } = parseFlagArgs(
    args,
    new Set([
      "--dry-run",
      "--exact-base",
      "--allow-identical",
      "--same-family-judge",
      "--require-all-pass",
    ]),
    new Set([
      "--repo",
      "--base-ref",
      "--head-ref",
      "--base-skills-root",
      "--head-skills-root",
      "--skills-root",
      "--skills-subdir",
      "--instructions-path",
      "--base-instructions",
      "--head-instructions",
      "--model",
      "--case",
      "--case-set",
      "--effort",
      "--repeat",
      "--concurrency",
      "--output",
      "--judge",
      "--judge-effort",
    ]),
  );
  const models = values.get("--model") ?? defaultModels;
  models.forEach(parseModel);
  const efforts = values.get("--effort") ?? ["medium"];
  if (efforts.some((effort) => !VALID_EFFORTS.some((e) => e === effort)))
    throw new Error("Unsupported effort");

  const baseInstructionsFiles = values.get("--base-instructions") ?? [];
  const headInstructionsFiles = values.get("--head-instructions") ?? [];
  if (
    (baseInstructionsFiles.length > 0) !==
    (headInstructionsFiles.length > 0)
  )
    throw new Error(
      "--base-instructions and --head-instructions must be given together",
    );

  const requestedCases = values.get("--case") ?? [];
  const requestedSets =
    values.get("--case-set") ??
    (requestedCases.length === 0 ? ["instruction-gate"] : []);

  const defaultSkillsRoot = resolve(import.meta.dir, "..");
  const explicitSkillsRoot = values.get("--skills-root")?.at(-1);
  const resolvedSkillsRoot = explicitSkillsRoot
    ? resolve(explicitSkillsRoot)
    : defaultSkillsRoot;

  return {
    dryRun: values.has("--dry-run"),
    exactBase: values.has("--exact-base"),
    allowIdentical: values.has("--allow-identical"),
    requireAllPass: values.has("--require-all-pass"),
    repo: resolve(last("--repo", ".")),
    baseRef: last("--base-ref", "origin/main"),
    headRef: last("--head-ref", "HEAD"),
    baseSkillsRoot: values.get("--base-skills-root")?.at(-1)
      ? resolve(values.get("--base-skills-root")!.at(-1)!)
      : undefined,
    headSkillsRoot: values.get("--head-skills-root")?.at(-1)
      ? resolve(values.get("--head-skills-root")!.at(-1)!)
      : undefined,
    skillsRoot: resolvedSkillsRoot,
    customSkillsRoot:
      Boolean(explicitSkillsRoot) && resolvedSkillsRoot !== defaultSkillsRoot,
    skillsSubdir: last("--skills-subdir", "."),
    instructionPaths: values.get("--instructions-path") ?? [],
    baseInstructionsFiles: baseInstructionsFiles.map((file) => resolve(file)),
    headInstructionsFiles: headInstructionsFiles.map((file) => resolve(file)),
    models,
    efforts,
    caseIds: requestedCases,
    caseSets: requestedSets,
    repeat: positive("--repeat", "3"),
    judges: judgesFromFlags(values.get("--judge") ?? []),
    sameFamilyJudge: values.has("--same-family-judge"),
    judgeEffort: parseJudgeEffort(values.get("--judge-effort")?.at(-1)),
    concurrency: positive("--concurrency"),
    output: resolve(
      last(
        "--output",
        `.eval-results/compare-${new Date().toISOString().replaceAll(":", "-")}.json`,
      ),
    ),
  };
}

export function countAggregates(aggregates: CaseAggregate[]): OutcomeCounts {
  const counts: OutcomeCounts = {
    pass: 0,
    fail: 0,
    review: 0,
    error: 0,
    total: aggregates.length,
  };
  for (const aggregate of aggregates) counts[aggregate.outcome]++;
  return counts;
}

// A repeat that did not pass for a reason the change could cause: a failed
// row, an errored row, or a repeat that never ran. Rows awaiting human review
// are not counted; `require-all-pass` is what rejects them.
export function failingRepeats(
  aggregate: CaseAggregate | undefined,
  repeat: number,
): number {
  if (!aggregate) return repeat;
  return (
    aggregate.counts.fail +
    aggregate.counts.error +
    Math.max(0, repeat - aggregate.runs)
  );
}

// One failing repeat is noise at three repeats or more. A case regresses only
// when the head fails at least half the repeats more often than the base
// (rounded up), so `--repeat 1` still treats a single run as decisive.
export function regressionThreshold(repeat: number): number {
  return Math.max(1, Math.ceil(repeat / 2));
}

export function classifyDelta(
  base: CaseAggregate | undefined,
  head: CaseAggregate | undefined,
  repeat: number,
): DeltaStatus {
  if (
    failingRepeats(head, repeat) - failingRepeats(base, repeat) >=
    regressionThreshold(repeat)
  )
    return "regressed";
  const baseOutcome = base?.outcome ?? "error";
  const headOutcome = head?.outcome ?? "error";
  if (headOutcome === "pass")
    return baseOutcome === "pass" ? "unchanged-pass" : "improved";
  // The base passed every repeat and the head did not, by less than the threshold.
  if (baseOutcome === "pass") return "tolerated";
  if (headOutcome === "error") return "error";
  if (headOutcome === "review") return "review";
  return "unchanged-fail";
}

export function compareAggregates(
  baseAggregates: CaseAggregate[],
  headAggregates: CaseAggregate[],
  repeat: number,
  toSettle: EvalRunRecord[] = [],
): {
  base: OutcomeCounts;
  head: OutcomeCounts;
  deltas: CaseDelta[];
  regressions: number;
  tolerated: number;
} {
  const keyOf = (a: Pick<CaseAggregate, "model" | "effort" | "caseId">) =>
    JSON.stringify([a.model, a.effort, a.caseId]);
  const baseByKey = new Map(baseAggregates.map((a) => [keyOf(a), a]));
  const headByKey = new Map(headAggregates.map((a) => [keyOf(a), a]));
  const allKeys = [...new Set([...baseByKey.keys(), ...headByKey.keys()])];
  const deltas: CaseDelta[] = allKeys.map((key) => {
    const [model, effort, caseId] = JSON.parse(key) as [string, string, string];
    const base = baseByKey.get(key);
    const head = headByKey.get(key);
    return {
      model,
      effort,
      caseId,
      base: base?.outcome ?? "error",
      head: head?.outcome ?? "error",
      status: classifyDelta(base, head, repeat),
      rubricReviews: { base: base?.rubricReviews ?? 0, head: head?.rubricReviews ?? 0 },
      settle: toSettle
        .filter((r) => keyOf({ model: r.model, effort: r.effort ?? "unspecified", caseId: r.caseId }) === key)
        .map((r) => ({ repetition: r.repetition, cause: reviewCause(r)! })),
    };
  });
  return {
    base: countAggregates(baseAggregates),
    head: countAggregates(headAggregates),
    deltas,
    regressions: deltas.filter((d) => d.status === "regressed").length,
    tolerated: deltas.filter((d) => d.status === "tolerated").length,
  };
}

// A repeat's result. A failed rubric and a failed message item both read
// `review`, but a rubric failure is the worse result.
function repeatResult(record: EvalRunRecord): string {
  const cause = reviewCause(record);
  return cause ? `review of the ${cause}` : rowOutcome(record);
}

// Only a person can settle a `review` repeat, and only a result the head gave
// more often than the base says anything about the change.
export function repeatsToSettle(
  baseRecords: EvalRunRecord[],
  headRecords: EvalRunRecord[],
): EvalRunRecord[] {
  const count = (records: EvalRunRecord[], like: EvalRunRecord) =>
    records.filter(
      (r) =>
        r.model === like.model && r.effort === like.effort && r.caseId === like.caseId && repeatResult(r) === repeatResult(like),
    ).length;
  return headRecords.filter((r) => rowOutcome(r) === "review" && count(headRecords, r) > count(baseRecords, r));
}

// The pull request comment that asks the person for those verdicts.
export function renderSettlement(headSha: string, toSettle: EvalRunRecord[]): string {
  const lines = [
    `The new instructions gave these ${toSettle.length} result(s) more often than the old ones did, at head \`${headSha}\`. Reply \`pass\` or \`fail\` with a reason for each.`,
  ];
  toSettle.forEach((record, index) => {
    lines.push("", `### ${index + 1}. \`${record.caseId}\`, \`${record.model}\`, ${record.effort}, repeat ${record.repetition}`);
    for (const { scope, task, output, ledger } of recordAnswers(record)) {
      const failed = record.judgement!.answers.flatMap((a) => (a.scope === scope ? a.items.filter((item) => !item.passed) : []));
      if (!failed.length) continue;
      const answer = `${task === undefined ? "" : `Task:\n${task}\n\n`}${renderAnswer(output, ledger.actions)}`;
      const fence = "`".repeat(Math.max(3, ...[...answer.matchAll(/`+/g)].map(([run]) => run.length + 1)));
      lines.push(
        "",
        `The judge answered no to these questions about ${scope === "parent" ? "the answer" : `the worker \`${scope}\``}:`,
        "",
        ...failed.map((item) => `- ${item.kind === "message" ? "(message) " : ""}${item.question}`),
        "",
        "<details>",
        "<summary>Answer</summary>",
        "",
        `${fence}text`,
        answer,
        fence,
        "",
        "</details>",
      );
    }
  });
  return `${lines.join("\n")}\n`;
}

export function buildPrEvalRecord(input: {
  generatedAt: string;
  baseSha: string;
  headSha: string;
  harnessCommit: string;
  harnessDirty: boolean;
  comparisonMode: ComparisonMode;
  evaluatedPaths: string[];
  usedLocalOverrides: boolean;
  allowIdentical: boolean;
  caseSet: string | null;
  cases: string[];
  models: string[];
  efforts: string[];
  repeat: number;
  authentication: "native-cli-login" | "provider-proxy";
  base: OutcomeCounts;
  head: OutcomeCounts;
  regressions: number;
  tolerated: number;
}): PrEvalRecord {
  const payload: Omit<PrEvalRecord, "recordDigest"> = {
    schemaVersion: 1,
    kind: "instruction-eval-compare",
    ...input,
  };
  const recordDigest = computeRecordDigest(payload);
  return { ...payload, recordDigest };
}

function escapeCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll(/\r?\n/g, " ");
}

// A side's `review` cases and how many of them failed the rubric.
function sideSummary(deltas: CaseDelta[], side: "base" | "head"): string {
  return reviewCount(deltas.filter((d) => d[side] === "review").map((d) => ({ rubricReviews: d.rubricReviews[side] })));
}

export function renderComparisonSnippet(
  record: PrEvalRecord,
  deltas: CaseDelta[],
): string {
  const short = (sha: string) => sha.slice(0, 7);
  const lines = [
    `Base \`${short(record.baseSha)}\` vs head \`${short(record.headSha)}\` (${record.caseSet ? `case set \`${record.caseSet}\`, ` : ""}${record.cases.length} case(s), ${record.repeat} repeat(s), mode: \`${record.comparisonMode}\`, authentication: \`${record.authentication}\`).`,
    "",
    "| Case | Model | Effort | Base | Head | Delta | Settle by hand |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  // A `review` cell says whether the rubric failed or only message items did.
  const cell = (outcome: RowOutcome, rubricReviews: number) =>
    outcome === "review" ? `review (${reviewLabel(rubricReviews, record.repeat)})` : outcome;
  for (const delta of deltas) {
    lines.push(
      `| \`${escapeCell(delta.caseId)}\` | \`${escapeCell(delta.model)}\` | ${escapeCell(delta.effort)} | ${cell(delta.base, delta.rubricReviews.base)} | ${cell(delta.head, delta.rubricReviews.head)} | ${delta.status} | ${delta.settle.length ? `head ${delta.settle.map(({ repetition, cause }) => `#${repetition} (${cause})`).join(", ")}` : "no"} |`,
    );
  }
  lines.push(
    "",
    `Summary: base ${record.base.pass}/${record.base.total} pass (${record.base.fail} fail, ${sideSummary(deltas, "base")}, ${record.base.error} error); head ${record.head.pass}/${record.head.total} pass (${record.head.fail} fail, ${sideSummary(deltas, "head")}, ${record.head.error} error); regressions: ${record.regressions}, tolerated: ${record.tolerated ?? 0}.`,
    "",
    "<details>",
    "<summary>Instruction eval gate record</summary>",
    "",
    EVAL_RECORD_BEGIN,
    "```json",
    JSON.stringify(record, null, 2),
    "```",
    EVAL_RECORD_END,
    "",
    "</details>",
  );
  return `${lines.join("\n")}\n`;
}

function runGit(repo: string, args: string[]): string {
  const proc = Bun.spawnSync(["git", "-C", repo, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed in ${repo}: ${proc.stderr.toString().trim()}`,
    );
  }
  return proc.stdout.toString().trim();
}

export function resolveCommitSha(repo: string, ref: string): string {
  return runGit(repo, ["rev-parse", "--verify", `${ref}^{commit}`]);
}

export function resolveBaseSha(
  repo: string,
  baseRef: string,
  headSha: string,
  exactBase: boolean,
): string {
  const baseCommit = resolveCommitSha(repo, baseRef);
  if (exactBase) return baseCommit;
  return runGit(repo, ["merge-base", baseCommit, headSha]);
}

function tryGitShow(repo: string, ref: string, filePath: string): string | null {
  const proc = Bun.spawnSync(["git", "-C", repo, "show", `${ref}:${filePath}`], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) return null;
  return proc.stdout.toString();
}

export async function extractGitTree(
  repo: string,
  ref: string,
  destination: string,
): Promise<void> {
  await mkdir(destination, { recursive: true });
  const archive = Bun.spawnSync(["git", "-C", repo, "archive", ref], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (archive.exitCode !== 0) {
    throw new Error(
      `git archive ${ref} failed in ${repo}: ${archive.stderr.toString().trim()}`,
    );
  }
  const extract = Bun.spawnSync(["tar", "-xf", "-", "-C", destination], {
    stdin: archive.stdout,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (extract.exitCode !== 0) {
    throw new Error(
      `tar extract failed for ${ref}: ${extract.stderr.toString().trim()}`,
    );
  }
}

export function withInstructionOverlay(
  evalCase: EvalCase,
  overlay: string,
): EvalCase {
  if (!overlay.trim()) return evalCase;
  const existing = evalCase.fixture.environment?.standingInstructions?.trim();
  const combined = existing
    ? `${existing}\n\n${overlay.trim()}`
    : overlay.trim();
  return {
    ...evalCase,
    fixture: {
      ...evalCase.fixture,
      environment: {
        orchestration: evalCase.fixture.environment?.orchestration ?? null,
        ...evalCase.fixture.environment,
        standingInstructions: combined,
      },
    },
  };
}

async function readOverlayFromFiles(paths: string[]): Promise<string> {
  const sections: string[] = [];
  for (const filePath of paths) {
    const content = await readFile(filePath, "utf8");
    sections.push(`# ${filePath}\n\n${content.trim()}`);
  }
  return sections.join("\n\n");
}

export function readOverlaysFromGit(
  repo: string,
  baseSha: string,
  headSha: string,
  paths: string[],
): { baseOverlay: string; headOverlay: string } {
  const baseSections: string[] = [];
  const headSections: string[] = [];
  for (const filePath of paths) {
    const baseContent = tryGitShow(repo, baseSha, filePath);
    const headContent = tryGitShow(repo, headSha, filePath);
    if (baseContent === null && headContent === null) {
      throw new Error(
        `--instructions-path "${filePath}" does not exist at base (${baseSha.slice(0, 7)}) or head (${headSha.slice(0, 7)}).`,
      );
    }
    if (baseContent !== null && baseContent.trim())
      baseSections.push(`# ${filePath}\n\n${baseContent.trim()}`);
    if (headContent !== null && headContent.trim())
      headSections.push(`# ${filePath}\n\n${headContent.trim()}`);
  }
  return {
    baseOverlay: baseSections.join("\n\n"),
    headOverlay: headSections.join("\n\n"),
  };
}

export async function skillTreeDigestMap(
  skillsRoot: string,
): Promise<Record<string, string>> {
  const loaded = await loadSkills(skillsRoot);
  const digests: Record<string, string> = {};
  for (const skill of [...loaded.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const manifest = await treeManifest(skill.directory);
    for (const [relPath, entry] of Object.entries(manifest)) {
      if (entry.type === "file" && entry.sha256) {
        digests[`${skill.name}/${relPath}`] = entry.sha256;
      }
    }
  }
  return digests;
}

export function isCompareFailure(
  prRecord: PrEvalRecord,
  requireAllPass: boolean,
): boolean {
  return gateFailures(prRecord as unknown as Record<string, unknown>, requireAllPass).length > 0;
}

export async function runCompare(argv = Bun.argv.slice(2)) {
  const options = parseCompareCli(argv);
  if (!options.dryRun && (process.env.CI || process.env.GITHUB_ACTIONS))
    throw new Error(
      "Live eval comparisons require an explicit local run; CI may use --dry-run only.",
    );

  const selectedIds = resolveCaseIds(options.caseIds, options.caseSets);
  const cases = selectedIds.map((id) => {
    const found = evalCases.find((c) => c.id === id);
    if (!found) throw new Error(`Unknown case: ${id}`);
    return found;
  });
  if (!cases.length)
    throw new Error("Select at least one case or --case-set.");

  const harnessRoot = resolve(import.meta.dir, "..");
  const harnessCommit = resolveCommitSha(harnessRoot, "HEAD");
  const harnessDirty = runGit(harnessRoot, ["status", "--porcelain"]).length > 0;
  const headSha = resolveCommitSha(options.repo, options.headRef);
  const baseSha = resolveBaseSha(
    options.repo,
    options.baseRef,
    headSha,
    options.exactBase,
  );

  const instructionOverlayMode =
    options.instructionPaths.length > 0 ||
    options.baseInstructionsFiles.length > 0;
  const comparisonMode: ComparisonMode = instructionOverlayMode
    ? "instruction-overlay"
    : "skills-tree";
  const usedLocalOverrides = Boolean(
    options.baseSkillsRoot ||
      options.headSkillsRoot ||
      options.customSkillsRoot ||
      options.baseInstructionsFiles.length ||
      options.headInstructionsFiles.length,
  );
  let evaluatedPaths = instructionOverlayMode
    ? options.instructionPaths.length
      ? [...options.instructionPaths]
      : [...options.headInstructionsFiles]
    : [];
  const caseSetLabel =
    options.caseSets.length === 1 && options.caseIds.length === 0
      ? options.caseSets[0]!
      : null;

  if (options.instructionPaths.length > 0) {
    // Validate requested paths exist at base or head even during --dry-run.
    readOverlaysFromGit(options.repo, baseSha, headSha, options.instructionPaths);
  }

  const planJudges = (models: string[], judges: { codex: string; claude: string }) =>
    buildJudgePlan(models, judges, options.sameFamilyJudge, options.judgeEffort);

  const harnessSkills = await loadSkills(options.skillsRoot);
  await validateSkillReferences(harnessSkills);
  validateCases(cases, new Set(harnessSkills.keys()), evalCases);
  if (!instructionOverlayMode) {
    const prefix = options.skillsSubdir.replace(/^\.\//, "").replace(/\/+$/, "");
    const skillDirOf = (name: string) =>
      !prefix || prefix === "." ? name : `${prefix}/${name}`;
    const previewSkills =
      options.repo === harnessRoot && (!prefix || prefix === ".")
        ? harnessSkills
        : await loadSkills(resolve(options.repo, options.skillsSubdir)).catch(
            () => harnessSkills,
          );
    evaluatedPaths = [...previewSkills.keys()].sort().map(skillDirOf);
  }

  if (options.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: "compare-dry-run",
          repo: options.repo,
          baseRef: options.baseRef,
          baseSha,
          headRef: options.headRef,
          headSha,
          harnessCommit,
          harnessDirty,
          comparisonMode,
          evaluatedPaths,
          usedLocalOverrides,
          caseSet: caseSetLabel,
          cases: cases.map(({ id, description }) => ({ id, description })),
          models: options.models,
          efforts: options.efforts,
          repeat: options.repeat,
          plannedRunsPerSide: expandEvalJobs(
            cases,
            options.efforts,
            options.models,
            options.repeat,
          ).length,
          judges: await planJudges(options.models, options.judges),
          authentication: "native CLI saved logins or a detected provider proxy; no model calls",
        },
        null,
        2,
      ),
    );
    return;
  }

  if (harnessDirty) {
    console.warn(
      `Warning: eval harness checkout at ${harnessRoot} has uncommitted changes relative to ${harnessCommit.slice(0, 7)}.`,
    );
  }

  // Resolved before anything is written, so an invalid setting leaves no files.
  const authentication = runAuthentication();
  if (await Bun.file(options.output).exists()) throw outputExists(options.output);
  await mkdir(dirname(options.output), { recursive: true });
  const { transcripts, setAside } = await claimTranscripts(options.output);
  if (setAside)
    console.log(
      `Moved the transcripts of an interrupted run without results to ${setAside}`,
    );

  const tempTrees = await mkdtemp(join(tmpdir(), "kgr-compare-"));
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    cancelLocalRuns();
  };
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);

  try {
    let baseSkillsRoot = options.skillsRoot;
    let headSkillsRoot = options.skillsRoot;
    let baseOverlay = "";
    let headOverlay = "";

    if (instructionOverlayMode) {
      if (options.baseInstructionsFiles.length) {
        baseOverlay = await readOverlayFromFiles(options.baseInstructionsFiles);
        headOverlay = await readOverlayFromFiles(options.headInstructionsFiles);
      } else {
        const overlays = readOverlaysFromGit(
          options.repo,
          baseSha,
          headSha,
          options.instructionPaths,
        );
        baseOverlay = overlays.baseOverlay;
        headOverlay = overlays.headOverlay;
      }
      if (!options.allowIdentical && baseOverlay === headOverlay) {
        throw new Error(
          "Base and head instruction overlays are identical; nothing changed to compare (pass --allow-identical to override).",
        );
      }
    } else {
      if (options.baseSkillsRoot) {
        baseSkillsRoot = options.baseSkillsRoot;
      } else {
        const baseTree = join(tempTrees, "base");
        await extractGitTree(options.repo, baseSha, baseTree);
        baseSkillsRoot = resolve(baseTree, options.skillsSubdir);
      }
      if (options.headSkillsRoot) {
        headSkillsRoot = options.headSkillsRoot;
      } else {
        const headTree = join(tempTrees, "head");
        await extractGitTree(options.repo, headSha, headTree);
        headSkillsRoot = resolve(headTree, options.skillsSubdir);
      }
      const [baseDigests, headDigests] = await Promise.all([
        skillTreeDigestMap(baseSkillsRoot),
        skillTreeDigestMap(headSkillsRoot),
      ]);
      const prefix = options.skillsSubdir.replace(/^\.\//, "").replace(/\/+$/, "");
      const skillDirOf = (name: string) =>
        !prefix || prefix === "." ? name : `${prefix}/${name}`;
      const evaluatedSkills = new Set<string>();
      for (const key of [
        ...Object.keys(baseDigests),
        ...Object.keys(headDigests),
      ]) {
        const skillName = key.split("/")[0];
        if (skillName) evaluatedSkills.add(skillDirOf(skillName));
      }
      evaluatedPaths = [...evaluatedSkills].sort();
      if (
        !options.allowIdentical &&
        JSON.stringify(baseDigests) === JSON.stringify(headDigests)
      ) {
        throw new Error(
          "Base and head skill trees are identical; nothing changed in the evaluated skills directory (pass --allow-identical to override).",
        );
      }
    }

    const { models, judges, versions } = await resolveRunModels(cases, options, () => cancelled);
    const judgePlan = await planJudges(models, judges);

    const baseRecords: EvalRunRecord[] = [];
    const headRecords: EvalRunRecord[] = [];

    const save = async () => {
      const baseAggregates = aggregateRepeats(baseRecords, options.repeat);
      const headAggregates = aggregateRepeats(headRecords, options.repeat);
      const comparison = compareAggregates(
        baseAggregates,
        headAggregates,
        options.repeat,
        repeatsToSettle(baseRecords, headRecords),
      );
      const prRecord = buildPrEvalRecord({
        generatedAt: new Date().toISOString(),
        baseSha,
        headSha,
        harnessCommit,
        harnessDirty,
        comparisonMode,
        evaluatedPaths,
        usedLocalOverrides,
        allowIdentical: options.allowIdentical,
        caseSet: caseSetLabel,
        cases: cases.map((c) => c.id),
        models,
        efforts: options.efforts,
        repeat: options.repeat,
        authentication,
        base: comparison.base,
        head: comparison.head,
        regressions: comparison.regressions,
        tolerated: comparison.tolerated,
      });
      await Bun.write(
        options.output,
        JSON.stringify(
          {
            ...prRecord,
            repo: options.repo,
            baseRef: options.baseRef,
            headRef: options.headRef,
            sameFamilyJudge: options.sameFamilyJudge,
            judges: judgePlan,
            deltas: comparison.deltas,
            baseRecords,
            headRecords,
          },
          null,
          2,
        ) + "\n",
      );
      return { prRecord, deltas: comparison.deltas };
    };

    const runSide = async (
      label: "base" | "head",
      sideSkillsRoot: string,
      overlay: string,
      sideRecords: EvalRunRecord[],
    ) => {
      const snapshot = resolve(transcripts, `${label}-snapshot`);
      await freezeSnapshot(snapshot, sideSkillsRoot);
      const sideSkills = await loadSkills(snapshot);
      await validateSkillReferences(sideSkills);
      const sideCases = cases.map((c) => withInstructionOverlay(c, overlay));
      const jobs = expandEvalJobs(
        sideCases,
        options.efforts,
        models,
        options.repeat,
      );
      await executeEvalJobs({
        label,
        snapshot,
        skills: sideSkills,
        jobs,
        concurrency: options.concurrency,
        transcripts,
        versions,
        judgePlan,
        records: sideRecords,
        isCancelled: () => cancelled,
        onCheckpoint: save,
      });
    };

    await runSide("base", baseSkillsRoot, baseOverlay, baseRecords);
    if (!cancelled) {
      await runSide("head", headSkillsRoot, headOverlay, headRecords);
    }

    if (cancelled) {
      await save();
      process.exitCode = 130;
      console.log(
        "Comparison cancelled; completed and interrupted rows retained.",
      );
      return;
    }

    const { prRecord, deltas } = await save();
    const snippetPath = options.output.replace(/\.json$/, "") + ".pr.md";
    await Bun.write(snippetPath, renderComparisonSnippet(prRecord, deltas));
    const toSettle = repeatsToSettle(baseRecords, headRecords);
    if (toSettle.length) {
      const settlePath = options.output.replace(/\.json$/, "") + ".settle.md";
      await Bun.write(settlePath, renderSettlement(headSha, toSettle));
      console.log(`A person settles ${toSettle.length} answer(s); post ${settlePath} as a pull request comment.`);
    }
    console.log(
      `Comparison results: ${options.output}\nPR snippet: ${snippetPath}\nBase: ${prRecord.base.pass}/${prRecord.base.total} pass (${prRecord.base.fail} fail, ${sideSummary(deltas, "base")}, ${prRecord.base.error} error); Head: ${prRecord.head.pass}/${prRecord.head.total} pass (${prRecord.head.fail} fail, ${sideSummary(deltas, "head")}, ${prRecord.head.error} error); Regressions: ${prRecord.regressions}; Tolerated: ${prRecord.tolerated ?? 0}`,
    );
    if (isCompareFailure(prRecord, options.requireAllPass)) {
      process.exitCode = 1;
    }
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    await rm(tempTrees, { recursive: true, force: true });
  }
}

if (import.meta.main) await runCompare();
