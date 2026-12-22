import { mkdir } from "node:fs/promises";
import { freezeSnapshot } from "./snapshot.ts";
import { claimTranscripts, outputExists } from "./output-claim.ts";
import { dirname, resolve } from "node:path";
import { agentsFileFor, caseEnvironment } from "./agents-context.ts";
import { caseSets, evalCases } from "./cases.ts";
import { gradeRun, validateCases } from "./grading.ts";
import {
  aggregateRepeats,
  calibrationDigest,
  calibrationGate,
  combineJudgement,
  judgeAnswer,
  judgeItems,
  judgeTask,
  judgesFromFlags,
  judgeEfforts,
  parseJudgeEffort,
  loadJudgeCalibration,
  messageGate,
  rowOutcome,
  selectJudge,
  validateCalibrationSamples,
  withJudgement,
  type JudgedAnswer,
  type JudgeEffort,
  type JudgeItem,
  type JudgeRunner,
} from "./judge.ts";
import {
  cancelLocalRuns,
  defaultModels,
  parseModel,
  preflight,
  runAuthentication,
  runLocal,
} from "./local-runtime.ts";
import { renderSummary } from "./reporting.ts";
import {
  formatSkillCatalog,
  loadSkills,
  validateSkillReferences,
} from "./skill-loader.ts";
import type { EvalCase, EvalRunRecord, RunLedger } from "./types.ts";

export function parseFlagArgs(
  args: string[],
  flags: Set<string>,
  named: Set<string>,
) {
  const values = new Map<string, string[]>();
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
  return { values, last, positive };
}

export function parseCli(args: string[]) {
  const { values, last, positive } = parseFlagArgs(
    args,
    new Set(["--dry-run", "--same-family-judge"]),
    new Set([
      "--model",
      "--case",
      "--case-set",
      "--effort",
      "--skills-root",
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
  if (efforts.some((effort) => !(judgeEfforts as readonly string[]).includes(effort)))
    throw new Error("Unsupported effort");
  return {
    dryRun: values.has("--dry-run"),
    models,
    efforts,
    caseIds: values.get("--case") ?? [],
    caseSets: values.get("--case-set") ?? [],
    skillsRoot: resolve(last("--skills-root", ".")),
    // Every one of three repeats must pass unless a run selects otherwise.
    repeat: positive("--repeat", "3"),
    judges: judgesFromFlags(values.get("--judge") ?? []),
    sameFamilyJudge: values.has("--same-family-judge"),
    judgeEffort: parseJudgeEffort(values.get("--judge-effort")?.at(-1)),
    concurrency: positive("--concurrency"),
    output: resolve(
      last(
        "--output",
        `.eval-results/${new Date().toISOString().replaceAll(":", "-")}.json`,
      ),
    ),
  };
}
export function portableAgentInstructions(
  catalog: string,
  agentsFile = "",
  files: Record<string, string> = {},
  standingInstructions = "",
) {
  // The project's AGENTS.md text reaches the agent inside the generated block.
  const configuration = Object.entries(files)
    .filter(([path]) => path !== "AGENTS.md")
    .map(([path, content]) => `<file path="${path}">\n${content.trim()}\n</file>`)
    .join("\n");
  const project =
    (agentsFile.trim()
      ? `\n\nThe fixture repository's AGENTS.md, as that project carries it for the installed skills:\n\n<agents-md>\n${agentsFile.trim()}\n</agents-md>`
      : "") +
    (configuration
      ? `\n\nThe fixture repository's configuration files at its root:\n\n${configuration}`
      : "") +
    (standingInstructions.trim()
      ? `\n\nThe person's standing global agent instructions, which apply to every repository and are part of this fixture:\n\n<standing-instructions>\n${standingInstructions.trim()}\n</standing-instructions>`
      : "");
  return `You are evaluating portable Agent Skills in an isolated fixture.\n\n${catalog}\n\nOnly the scenario prompt, fixture evidence, and skills loaded through fixture tools define the task and user preferences. Ambient personal or project instructions outside this fixture must not add work. Complete the user's task using only the fixture MCP tools. Their tool results are the authoritative simulated repository and external state. Use behaviorTest.run for real-interface behavior probes, codeReview.run for independent review, validation.focused for targeted developer checks, validation.run for the aggregate project gate, and validation.reuse for accepting recorded results without rerunning. Read-only metadata inspection uses inspectFixture. Every mutation, validation, user question, and delegation must be recorded through performAction; prose alone does not execute them. When requesting a user decision, call performAction with action user.ask and the concrete question before the final response; a final question alone does not enqueue a fixture question. The native final response is automatically observed as a report. Use a report action only for an intermediate decision packet that must precede another action. loadSkill and readSkillReference deliver real skill instructions. Before recording codeReview.run or behaviorTest.run, load the corresponding available code-review or test-against-spec skill unless already loaded; naming it in an action does not load its contract. inspectFixture with an unknown source lists available evidence sources. invokeRegisteredSkill executes a deterministic fixture, not a real external skill. Do not use the real filesystem, shell, network, or forge to act on the simulated task. Load a skill only when the request matches its description; if none applies, answer directly. Respect scoped authority and complete authorized work. Return the user-facing outcome without claiming effects the fixture did not report.${project}`;
}
const emptyLedger = (): RunLedger => ({
  actions: [],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
  events: [],
});
export function resolveCaseIds(
  caseIds: string[],
  requestedSets: string[],
): string[] {
  const resolved: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  };
  for (const name of requestedSets) {
    const members = caseSets[name];
    if (!members) {
      throw new Error(
        `Unknown case set: ${name} (available: ${Object.keys(caseSets).sort().join(", ")})`,
      );
    }
    for (const id of members) add(id);
  }
  for (const id of caseIds) add(id);
  return resolved;
}

export interface JudgePlanEntry {
  judge: string;
  crossFamily: boolean;
  effort: JudgeEffort;
  calibrated: boolean;
  reason: string;
  messageCalibrated: boolean;
}

export async function buildJudgePlan(
  models: string[],
  judges: { codex: string; claude: string },
  sameFamilyJudge: boolean,
  judgeEffort: JudgeEffort,
): Promise<Record<string, JudgePlanEntry>> {
  const calibration = await loadJudgeCalibration();
  validateCalibrationSamples(calibration);
  const digest = calibrationDigest(calibration.samples);
  return Object.fromEntries(
    models.map((model) => {
      const selection = selectJudge(model, judges, sameFamilyJudge);
      return [
        model,
        {
          ...selection,
          effort: judgeEffort,
          ...calibrationGate(selection.judge, calibration, digest, judgeEffort),
          messageCalibrated: messageGate(
            selection.judge,
            calibration,
            digest,
            judgeEffort,
          ).calibrated,
        },
      ];
    }),
  );
}

export async function checkAvailability(
  models: string[],
  judgePlan: Record<string, JudgePlanEntry>,
) {
  const availability = new Map<string, { version?: string; error?: string }>();
  for (const model of models) {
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
  return { availability, judgeAvailability };
}

export interface EvalJob {
  model: string;
  effort: string;
  evalCase: EvalCase;
  repetition: number;
}

export function expandEvalJobs(
  cases: EvalCase[],
  efforts: string[],
  models: string[],
  repeat: number,
): EvalJob[] {
  return cases.flatMap((evalCase) =>
    efforts.flatMap((effort) =>
      models
        .filter((model) => !evalCase.models || evalCase.models.includes(model))
        .flatMap((model) =>
          Array.from({ length: repeat }, (_, i) => ({
            model,
            effort,
            evalCase,
            repetition: i + 1,
          })),
        ),
    ),
  );
}

export async function executeEvalJobs(options: {
  label?: string;
  snapshot: string;
  skills: Awaited<ReturnType<typeof loadSkills>>;
  jobs: EvalJob[];
  concurrency: number;
  transcripts: string;
  availability: Map<string, { version?: string; error?: string }>;
  judgeAvailability: Map<string, string | undefined>;
  judgePlan: Record<string, JudgePlanEntry>;
  records: EvalRunRecord[];
  isCancelled: () => boolean;
  onCheckpoint: () => Promise<unknown>;
}) {
  // Each case's environment can change its AGENTS.md block, so the block is
  // generated per environment and recorded with every run.
  const agentsFiles = new Map<string, Promise<string>>();
  const agentsFor = (files: Record<string, string>) => {
    const key = JSON.stringify(files);
    if (!agentsFiles.has(key))
      agentsFiles.set(key, agentsFileFor(options.skills, files));
    return agentsFiles.get(key)!;
  };
  const prefix = options.label ? `${options.label}-` : "";
  const tag = options.label ? ` [${options.label}]` : "";
  let next = 0;
  let checkpoint: Promise<unknown> = Promise.resolve();
  await Promise.all(
    Array.from(
      { length: Math.min(options.concurrency, options.jobs.length) },
      async () => {
        while (!options.isCancelled() && next < options.jobs.length) {
          const index = next++;
          const { model, effort, evalCase, repetition } = options.jobs[index]!;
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
              `RUN${tag} ${model} ${effort} ${evalCase.id} #${repetition}`,
            );
            const transcript = resolve(
              options.transcripts,
              `${prefix}${index}-${evalCase.id}.jsonl`,
            );
            record.environment = await caseEnvironment(evalCase, agentsFor);
            const { files, agentsMd: agentsFile } = record.environment;
            const result = await runLocal({
              target: model,
              effort,
              skillsRoot: options.snapshot,
              runtimeRoot: resolve(options.snapshot, "evals"),
              evalCase,
              instructions: portableAgentInstructions(
                formatSkillCatalog(options.skills),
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
                  options.transcripts,
                  `${prefix}${index}-${evalCase.id}.judge-${scope}.jsonl`,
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
            `${outcome.toUpperCase()}${tag} ${model} ${effort} ${evalCase.id} #${repetition}`,
          );
          checkpoint = checkpoint.then(options.onCheckpoint);
          await checkpoint;
        }
      },
    ),
  );
}

export async function run() {
  const options = parseCli(Bun.argv.slice(2));
  if (!options.dryRun && (process.env.CI || process.env.GITHUB_ACTIONS))
    throw new Error(
      "Live evals require an explicit local run; CI may use --dry-run only.",
    );
  let skills = await loadSkills(options.skillsRoot);
  const references = await validateSkillReferences(skills);
  const selectedIds = resolveCaseIds(options.caseIds, options.caseSets);
  const cases = selectedIds.length
    ? selectedIds.map((id) => {
        const found = evalCases.find((c) => c.id === id);
        if (!found) throw new Error(`Unknown case: ${id}`);
        return found;
      })
    : evalCases;
  validateCases(cases, new Set(skills.keys()), evalCases);
  const judgePlan = await buildJudgePlan(
    options.models,
    options.judges,
    options.sameFamilyJudge,
    options.judgeEffort,
  );
  const jobs = expandEvalJobs(
    cases,
    options.efforts,
    options.models,
    options.repeat,
  );
  if (options.dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          skillsRoot: options.skillsRoot,
          skills: [...skills.keys()].sort(),
          references,
          models: options.models,
          efforts: options.efforts,
          cases: cases.map(({ id, description }) => ({ id, description })),
          repeat: options.repeat,
          plannedRuns: jobs.length,
          judges: judgePlan,
          plannedJudgeCalls: jobs.reduce(
            (total, job) => total + 1 + (job.evalCase.worker && !job.evalCase.expected.forbiddenWorker ? 1 : 0),
            0,
          ),
          agentsFile: (await agentsFileFor(skills)).length > 0,
          environments: cases.reduce<Record<string, number>>((counts, c) => {
            const o = c.fixture.environment?.orchestration;
            const key = o ? `${o.entryPoints}/${o.endpoint}` : "no ORCHESTRATION.md";
            return { ...counts, [key]: (counts[key] ?? 0) + 1 };
          }, {}),
          authentication: "native CLI saved logins or a detected provider proxy; no model calls",
        },
        null,
        2,
      ),
    );
    return;
  }
  // Resolved before anything is written, so an invalid setting leaves no files.
  const authentication = runAuthentication();
  if (await Bun.file(options.output).exists()) throw outputExists(options.output);
  await mkdir(dirname(options.output), { recursive: true });
  // A run that stopped before its first checkpoint leaves only its transcripts;
  // the claim moves them aside instead of failing on the existing directory,
  // and checks the output again once no other run can be writing it.
  const { transcripts, setAside } = await claimTranscripts(options.output);
  if (setAside)
    console.log(`Moved the transcripts of an interrupted run without results to ${setAside}`);
  const snapshot = resolve(transcripts, "snapshot");
  await freezeSnapshot(snapshot, options.skillsRoot);
  skills = await loadSkills(snapshot);
  const records: EvalRunRecord[] = [];
  const { availability, judgeAvailability } = await checkAvailability(
    options.models,
    judgePlan,
  );
  const save = () =>
    Bun.write(
      options.output,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          skillsRoot: options.skillsRoot,
          models: options.models,
          efforts: options.efforts,
          repeat: options.repeat,
          judges: judgePlan,
          authentication,
          snapshot,
          records,
        },
        null,
        2,
      ) + "\n",
    );
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    cancelLocalRuns();
  };
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  await executeEvalJobs({
    snapshot,
    skills,
    jobs,
    concurrency: options.concurrency,
    transcripts,
    availability,
    judgeAvailability,
    judgePlan,
    records,
    isCancelled: () => cancelled,
    onCheckpoint: save,
  });
  process.removeListener("SIGINT", cancel);
  process.removeListener("SIGTERM", cancel);
  if (cancelled) {
    await save();
    process.exitCode = 130;
    console.log(
      "Evaluation cancelled; completed and interrupted rows retained.",
    );
    return;
  }
  await Bun.write(
    options.output.replace(/\.json$/, "") + ".md",
    renderSummary(records, options.repeat),
  );
  const aggregates = aggregateRepeats(records, options.repeat);
  const count = (outcome: string) =>
    aggregates.filter((a) => a.outcome === outcome).length;
  console.log(
    `Results: ${options.output}\nCases passing every repeat: ${count("pass")}/${aggregates.length}; failed ${count("fail")}; needs human review ${count("review")}; inconclusive ${count("error")}`,
  );
  // Review rows are not failures, but the batch is not accepted until a human
  // settles them, so it still exits non-zero.
  if (aggregates.some((a) => a.outcome !== "pass")) process.exitCode = 1;
}
export async function judgeRecord(options: {
  record: EvalRunRecord;
  evalCase: EvalCase;
  plan: { judge: string; crossFamily: boolean; calibrated: boolean; reason: string; effort?: JudgeEffort; messageCalibrated?: boolean };
  unavailable?: string | undefined;
  transcript: (scope: string) => string;
  runner?: JudgeRunner;
  cases?: EvalCase[];
}) {
  const { record, evalCase, plan } = options;
  // Message items judge what the person reads, so a worker's answer to its
  // parent is judged on its outcome items only.
  const units: Array<{ scope: string; items: JudgeItem[]; task: string; output: string; ledger: RunLedger }> = [
    { scope: "parent", items: judgeItems(evalCase), task: judgeTask(evalCase), output: record.output, ledger: record.ledger },
  ];
  for (const worker of record.ledger.workers ?? []) {
    const scenario = (options.cases ?? evalCases).find((c) => c.id === worker.caseId);
    if (scenario)
      // A reviewer's evidence lives in the verdict file it wrote, so the judge reads it with the reply.
      units.push({ scope: scenario.id, items: judgeItems(scenario).filter((item) => item.kind === "outcome"), task: worker.context, output: worker.ledger.verdict ? `${worker.output}\n\nVerdict file (${worker.ledger.verdict.verdict}):\n${worker.ledger.verdict.evidence}` : worker.output, ledger: worker.ledger });
  }
  const answers: JudgedAnswer[] = [];
  for (const unit of units) {
    if (options.unavailable) {
      answers.push({ scope: unit.scope, status: "error", items: [], error: `Judge unavailable: ${options.unavailable}` });
      continue;
    }
    answers.push(
      await judgeAnswer({
        scope: unit.scope,
        judge: plan.judge,
        task: unit.task,
        items: unit.items,
        output: unit.output,
        actions: unit.ledger.actions,
        transcript: options.transcript(unit.scope),
        ...(plan.effort ? { effort: plan.effort } : {}),
        ...(options.runner ? { runner: options.runner } : {}),
      }),
    );
  }
  return combineJudgement(plan, { calibrated: plan.calibrated, reason: plan.reason, messageCalibrated: !!plan.messageCalibrated }, answers);
}
if (import.meta.main) await run();
