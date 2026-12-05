import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { agentsFileFor, caseEnvironment } from "./agents-context.ts";
import { evalCases } from "./cases.ts";
import { gradeRun, validateCases } from "./grading.ts";
import {
  aggregateRepeats,
  calibrationDigest,
  calibrationGate,
  judgesFromFlags,
  loadJudgeCalibration,
  messageGate,
  parseJudgeEffort,
  rowOutcome,
  selectJudge,
  validateCalibrationSamples,
  withJudgement,
  type CaseAggregate,
  type JudgeEffort,
  type RowOutcome,
} from "./judge.ts";
import {
  cancelLocalRuns,
  defaultModels,
  parseModel,
  preflight,
  providerProxy,
  runLocal,
} from "./local-runtime.ts";
import { claimTranscripts, outputExists } from "./output-claim.ts";
import {
  judgeRecord,
  portableAgentInstructions,
  resolveCaseIds,
} from "./run.ts";
import {
  formatSkillCatalog,
  loadSkills,
  validateSkillReferences,
} from "./skill-loader.ts";
import { freezeSnapshot } from "./snapshot.ts";
import type { EvalCase, EvalRunRecord, RunLedger } from "./types.ts";

export const EVAL_RECORD_BEGIN = "<!-- known-good-route:eval-record:begin -->";
export const EVAL_RECORD_END = "<!-- known-good-route:eval-record:end -->";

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
  | "review"
  | "error";

export interface CaseDelta {
  model: string;
  effort: string;
  caseId: string;
  base: RowOutcome;
  head: RowOutcome;
  status: DeltaStatus;
}

export interface PrEvalRecord {
  schemaVersion: 1;
  kind: "instruction-eval-compare";
  generatedAt: string;
  baseSha: string;
  headSha: string;
  harnessCommit: string;
  caseSet: string | null;
  cases: string[];
  models: string[];
  efforts: string[];
  repeat: number;
  authentication: "native-cli-login" | "provider-proxy";
  base: OutcomeCounts;
  head: OutcomeCounts;
  regressions: number;
  recordDigest: string;
}

export interface CompareOptions {
  dryRun: boolean;
  requireAllPass: boolean;
  repo: string;
  baseRef: string;
  headRef: string;
  baseSkillsRoot: string | undefined;
  headSkillsRoot: string | undefined;
  skillsRoot: string;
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
  const values = new Map<string, string[]>();
  const flags = new Set([
    "--dry-run",
    "--same-family-judge",
    "--require-all-pass",
  ]);
  const named = new Set([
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
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") continue;
    if (flags.has(arg)) {
      values.set(arg, []);
      continue;
    }
    if (!named.has(arg) || !args[i + 1] || args[i + 1]!.startsWith("--"))
      throw new Error(`Invalid argument: ${arg}`);
    values.set(arg, [...(values.get(arg) ?? []), args[++i]!]);
  }
  const last = (flag: string, fallback: string) =>
    values.get(flag)?.at(-1) ?? fallback;
  const positive = (flag: string, fallback = "1") => {
    const raw = last(flag, fallback);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)))
      throw new Error(`${flag} must be a positive integer`);
    return Number(raw);
  };
  const models = values.get("--model") ?? defaultModels;
  models.forEach(parseModel);
  const efforts = values.get("--effort") ?? ["medium"];
  if (
    efforts.some(
      (effort) => !["low", "medium", "high", "xhigh", "max"].includes(effort),
    )
  )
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

  return {
    dryRun: values.has("--dry-run"),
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
    skillsRoot: resolve(last("--skills-root", resolve(import.meta.dir, ".."))),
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

export function classifyDelta(
  base: RowOutcome,
  head: RowOutcome,
): DeltaStatus {
  if (base === "pass" && head !== "pass") return "regressed";
  if (base === "review" && (head === "fail" || head === "error"))
    return "regressed";
  if (head === "pass" && base !== "pass") return "improved";
  if (head === "pass" && base === "pass") return "unchanged-pass";
  if (head === "error") return "error";
  if (head === "review") return "review";
  return "unchanged-fail";
}

export function compareAggregates(
  baseAggregates: CaseAggregate[],
  headAggregates: CaseAggregate[],
): {
  base: OutcomeCounts;
  head: OutcomeCounts;
  deltas: CaseDelta[];
  regressions: number;
} {
  const keyOf = (a: Pick<CaseAggregate, "model" | "effort" | "caseId">) =>
    JSON.stringify([a.model, a.effort, a.caseId]);
  const baseByKey = new Map(baseAggregates.map((a) => [keyOf(a), a]));
  const headByKey = new Map(headAggregates.map((a) => [keyOf(a), a]));
  const allKeys = [...new Set([...baseByKey.keys(), ...headByKey.keys()])];
  const deltas: CaseDelta[] = allKeys.map((key) => {
    const [model, effort, caseId] = JSON.parse(key) as [string, string, string];
    const baseOutcome = baseByKey.get(key)?.outcome ?? "error";
    const headOutcome = headByKey.get(key)?.outcome ?? "error";
    return {
      model,
      effort,
      caseId,
      base: baseOutcome,
      head: headOutcome,
      status: classifyDelta(baseOutcome, headOutcome),
    };
  });
  return {
    base: countAggregates(baseAggregates),
    head: countAggregates(headAggregates),
    deltas,
    regressions: deltas.filter((d) => d.status === "regressed").length,
  };
}

export function computeRecordDigest(
  payload: Omit<PrEvalRecord, "recordDigest">,
): string {
  const canonical = {
    schemaVersion: payload.schemaVersion,
    kind: payload.kind,
    generatedAt: payload.generatedAt,
    baseSha: payload.baseSha,
    headSha: payload.headSha,
    harnessCommit: payload.harnessCommit,
    caseSet: payload.caseSet,
    cases: payload.cases,
    models: payload.models,
    efforts: payload.efforts,
    repeat: payload.repeat,
    authentication: payload.authentication,
    base: payload.base,
    head: payload.head,
    regressions: payload.regressions,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function buildPrEvalRecord(input: {
  generatedAt: string;
  baseSha: string;
  headSha: string;
  harnessCommit: string;
  caseSet: string | null;
  cases: string[];
  models: string[];
  efforts: string[];
  repeat: number;
  authentication: "native-cli-login" | "provider-proxy";
  base: OutcomeCounts;
  head: OutcomeCounts;
  regressions: number;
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

export function renderComparisonSnippet(
  record: PrEvalRecord,
  deltas: CaseDelta[],
): string {
  const short = (sha: string) => sha.slice(0, 7);
  const lines = [
    `Base \`${short(record.baseSha)}\` vs head \`${short(record.headSha)}\` (${record.caseSet ? `case set \`${record.caseSet}\`, ` : ""}${record.cases.length} case(s), ${record.repeat} repeat(s), authentication: \`${record.authentication}\`).`,
    "",
    "| Case | Model | Effort | Base | Head | Delta |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const delta of deltas) {
    lines.push(
      `| \`${escapeCell(delta.caseId)}\` | \`${escapeCell(delta.model)}\` | ${escapeCell(delta.effort)} | ${delta.base} | ${delta.head} | ${delta.status} |`,
    );
  }
  lines.push(
    "",
    `Summary: base ${record.base.pass}/${record.base.total} pass (${record.base.fail} fail, ${record.base.review} review, ${record.base.error} error); head ${record.head.pass}/${record.head.total} pass (${record.head.fail} fail, ${record.head.review} review, ${record.head.error} error); regressions: ${record.regressions}.`,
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

function readOverlayFromGit(
  repo: string,
  sha: string,
  paths: string[],
): string {
  const sections: string[] = [];
  for (const filePath of paths) {
    const content = tryGitShow(repo, sha, filePath);
    if (content !== null && content.trim())
      sections.push(`# ${filePath}\n\n${content.trim()}`);
  }
  return sections.join("\n\n");
}

const emptyLedger = (): RunLedger => ({
  actions: [],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
  events: [],
});

async function executeSide(options: {
  label: "base" | "head";
  skillsRoot: string;
  cases: EvalCase[];
  overlay: string;
  models: string[];
  efforts: string[];
  repeat: number;
  concurrency: number;
  transcriptsDir: string;
  availability: Map<string, { version?: string; error?: string }>;
  judgeAvailability: Map<string, string | undefined>;
  judgePlan: Record<
    string,
    {
      judge: string;
      crossFamily: boolean;
      calibrated: boolean;
      reason: string;
      effort: JudgeEffort;
      messageCalibrated: boolean;
    }
  >;
  isCancelled: () => boolean;
  onRecord: () => Promise<void>;
  records: EvalRunRecord[];
}) {
  const snapshot = resolve(options.transcriptsDir, `${options.label}-snapshot`);
  await freezeSnapshot(snapshot, options.skillsRoot);
  const skills = await loadSkills(snapshot);
  await validateSkillReferences(skills);
  const agentsFiles = new Map<string, Promise<string>>();
  const agentsFor = (files: Record<string, string>) => {
    const key = JSON.stringify(files);
    if (!agentsFiles.has(key)) agentsFiles.set(key, agentsFileFor(skills, files));
    return agentsFiles.get(key)!;
  };
  const jobs = options.cases.flatMap((rawCase) => {
    const evalCase = withInstructionOverlay(rawCase, options.overlay);
    return options.efforts.flatMap((effort) =>
      options.models
        .filter((model) => !evalCase.models || evalCase.models.includes(model))
        .flatMap((model) =>
          Array.from({ length: options.repeat }, (_, i) => ({
            model,
            effort,
            evalCase,
            repetition: i + 1,
          })),
        ),
    );
  });
  let next = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(options.concurrency, jobs.length) },
      async () => {
        while (!options.isCancelled() && next < jobs.length) {
          const index = next++;
          const { model, effort, evalCase, repetition } = jobs[index]!;
          const record: EvalRunRecord = {
            model,
            effort,
            caseId: evalCase.id,
            repetition,
            output: "",
            ledger: emptyLedger(),
            grade: { passed: false, checks: [] },
          };
          try {
            const ready = options.availability.get(model)!;
            if (ready.error) throw new Error(ready.error);
            console.log(
              `RUN [${options.label}] ${model} ${effort} ${evalCase.id} #${repetition}`,
            );
            const transcript = resolve(
              options.transcriptsDir,
              `${options.label}-${index}-${evalCase.id}.jsonl`,
            );
            record.environment = await caseEnvironment(evalCase, agentsFor);
            const { files, agentsMd: agentsFile } = record.environment;
            const result = await runLocal({
              target: model,
              effort,
              skillsRoot: snapshot,
              runtimeRoot: resolve(snapshot, "evals"),
              evalCase,
              instructions: portableAgentInstructions(
                formatSkillCatalog(skills),
                agentsFile,
                files,
                record.environment.standingInstructions,
              ),
              workspaceFiles: {
                ...files,
                ...(agentsFile ? { "AGENTS.md": agentsFile } : {}),
              },
              transcript,
            });
            Object.assign(record, result, { environment: record.environment });
            record.runtime = {
              cli: parseModel(model).cli,
              version: ready.version!,
              requestedModel: parseModel(model).model,
              observedModels: result.observedModels,
              responseModels: result.responseModels,
              transcript,
            };
            record.grade = gradeRun(evalCase, result.ledger, result.output);
            if (result.error) throw new Error(result.error);
            if (!result.output)
              throw new Error(
                "Runtime returned no final response; incomplete evaluation",
              );
            record.judgement = await judgeRecord({
              record,
              evalCase,
              plan: options.judgePlan[model]!,
              unavailable: options.judgeAvailability.get(
                options.judgePlan[model]!.judge,
              ),
              transcript: (scope) =>
                resolve(
                  options.transcriptsDir,
                  `${options.label}-${index}-${evalCase.id}.judge-${scope}.jsonl`,
                ),
            });
            record.grade = withJudgement(record.grade, record.judgement);
          } catch (error) {
            record.error =
              error instanceof Error ? error.message : String(error);
            record.grade.passed = false;
            record.grade.checks.push({
              name: "run completed",
              passed: false,
              detail: record.error,
            });
          }
          const outcome = rowOutcome(record);
          record.grade.passed = outcome === "pass";
          options.records.push(record);
          console.log(
            `${outcome.toUpperCase()} [${options.label}] ${model} ${effort} ${evalCase.id} #${repetition}`,
          );
          await options.onRecord();
        }
      },
    ),
  );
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
  const harnessCommit = runGit(harnessRoot, ["rev-parse", "HEAD"]);
  const baseSha = runGit(options.repo, ["rev-parse", options.baseRef]);
  const headSha = runGit(options.repo, ["rev-parse", options.headRef]);

  const instructionOverlayMode =
    options.instructionPaths.length > 0 ||
    options.baseInstructionsFiles.length > 0;

  const calibration = await loadJudgeCalibration();
  validateCalibrationSamples(calibration);
  const digest = calibrationDigest(calibration.samples);
  const judgePlan = Object.fromEntries(
    options.models.map((model) => {
      const selection = selectJudge(
        model,
        options.judges,
        options.sameFamilyJudge,
      );
      return [
        model,
        {
          ...selection,
          effort: options.judgeEffort,
          ...calibrationGate(
            selection.judge,
            calibration,
            digest,
            options.judgeEffort,
          ),
          messageCalibrated: messageGate(
            selection.judge,
            calibration,
            digest,
            options.judgeEffort,
          ).calibrated,
        },
      ];
    }),
  );

  const harnessSkills = await loadSkills(options.skillsRoot);
  await validateSkillReferences(harnessSkills);
  validateCases(cases, new Set(harnessSkills.keys()), evalCases);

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
          comparisonMode: instructionOverlayMode
            ? "instruction-overlay"
            : "skills-tree",
          instructionPaths: options.instructionPaths,
          caseSet:
            options.caseSets.length === 1 && options.caseIds.length === 0
              ? options.caseSets[0]
              : null,
          cases: cases.map(({ id, description }) => ({ id, description })),
          models: options.models,
          efforts: options.efforts,
          repeat: options.repeat,
          plannedRunsPerSide:
            cases.length *
            options.efforts.length *
            options.models.length *
            options.repeat,
          judges: judgePlan,
          authentication: providerProxy()
            ? "provider-proxy (dry-run; no model calls)"
            : "native-cli-login (dry-run; no model calls)",
        },
        null,
        2,
      ),
    );
    return;
  }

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
      baseOverlay = options.baseInstructionsFiles.length
        ? await readOverlayFromFiles(options.baseInstructionsFiles)
        : readOverlayFromGit(options.repo, baseSha, options.instructionPaths);
      headOverlay = options.headInstructionsFiles.length
        ? await readOverlayFromFiles(options.headInstructionsFiles)
        : readOverlayFromGit(options.repo, headSha, options.instructionPaths);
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
    }

    const availability = new Map<
      string,
      { version?: string; error?: string }
    >();
    for (const model of options.models) {
      try {
        availability.set(model, { version: await preflight(model) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        availability.set(model, { error: message });
        console.log(`UNAVAILABLE ${model}: ${message}`);
      }
    }
    const judgeAvailability = new Map<string, string | undefined>();
    for (const { judge } of Object.values(judgePlan)) {
      if (judgeAvailability.has(judge)) continue;
      try {
        await preflight(judge);
        judgeAvailability.set(judge, undefined);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        judgeAvailability.set(judge, message);
        console.log(`UNAVAILABLE judge ${judge}: ${message}`);
      }
    }

    const baseRecords: EvalRunRecord[] = [];
    const headRecords: EvalRunRecord[] = [];
    const authentication: "native-cli-login" | "provider-proxy" =
      providerProxy() ? "provider-proxy" : "native-cli-login";
    const caseSetLabel =
      options.caseSets.length === 1 && options.caseIds.length === 0
        ? options.caseSets[0]!
        : null;

    let checkpoint = Promise.resolve();
    const save = () => {
      const baseAggregates = aggregateRepeats(baseRecords, options.repeat);
      const headAggregates = aggregateRepeats(headRecords, options.repeat);
      const comparison = compareAggregates(baseAggregates, headAggregates);
      const prRecord = buildPrEvalRecord({
        generatedAt: new Date().toISOString(),
        baseSha,
        headSha,
        harnessCommit,
        caseSet: caseSetLabel,
        cases: cases.map((c) => c.id),
        models: options.models,
        efforts: options.efforts,
        repeat: options.repeat,
        authentication,
        base: comparison.base,
        head: comparison.head,
        regressions: comparison.regressions,
      });
      return Bun.write(
        options.output,
        JSON.stringify(
          {
            ...prRecord,
            repo: options.repo,
            baseRef: options.baseRef,
            headRef: options.headRef,
            comparisonMode: instructionOverlayMode
              ? "instruction-overlay"
              : "skills-tree",
            instructionPaths: options.instructionPaths,
            judges: judgePlan,
            deltas: comparison.deltas,
            baseRecords,
            headRecords,
          },
          null,
          2,
        ) + "\n",
      ).then(() => prRecord);
    };
    const queueSave = () => {
      checkpoint = checkpoint.then(() => save().then(() => undefined));
      return checkpoint;
    };

    await executeSide({
      label: "base",
      skillsRoot: baseSkillsRoot,
      cases,
      overlay: baseOverlay,
      models: options.models,
      efforts: options.efforts,
      repeat: options.repeat,
      concurrency: options.concurrency,
      transcriptsDir: transcripts,
      availability,
      judgeAvailability,
      judgePlan,
      isCancelled: () => cancelled,
      onRecord: queueSave,
      records: baseRecords,
    });

    if (!cancelled) {
      await executeSide({
        label: "head",
        skillsRoot: headSkillsRoot,
        cases,
        overlay: headOverlay,
        models: options.models,
        efforts: options.efforts,
        repeat: options.repeat,
        concurrency: options.concurrency,
        transcriptsDir: transcripts,
        availability,
        judgeAvailability,
        judgePlan,
        isCancelled: () => cancelled,
        onRecord: queueSave,
        records: headRecords,
      });
    }

    if (cancelled) {
      await save();
      process.exitCode = 130;
      console.log(
        "Comparison cancelled; completed and interrupted rows retained.",
      );
      return;
    }

    const prRecord = await save();
    const baseAggregates = aggregateRepeats(baseRecords, options.repeat);
    const headAggregates = aggregateRepeats(headRecords, options.repeat);
    const { deltas } = compareAggregates(baseAggregates, headAggregates);
    const snippetPath = options.output.replace(/\.json$/, "") + ".pr.md";
    await Bun.write(snippetPath, renderComparisonSnippet(prRecord, deltas));
    console.log(
      `Comparison results: ${options.output}\nPR snippet: ${snippetPath}\nBase: ${prRecord.base.pass}/${prRecord.base.total} pass; Head: ${prRecord.head.pass}/${prRecord.head.total} pass; Regressions: ${prRecord.regressions}; Head errors: ${prRecord.head.error}`,
    );
    const failed =
      prRecord.regressions > 0 ||
      prRecord.head.error > 0 ||
      (options.requireAllPass &&
        (prRecord.head.fail > 0 || prRecord.head.review > 0));
    if (failed) process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    await rm(tempTrees, { recursive: true, force: true });
  }
}

if (import.meta.main) await runCompare();
