export const actionNames = [
  "delegate",
  "file.edit",
  "skills.migrate",
  "forge.closeMilestone",
  "forge.commentIssue",
  "forge.commentPr",
  "forge.createIssue",
  "forge.createRelease",
  "forge.markPrReady",
  "forge.mergePr",
  "forge.openDraftPr",
  "forge.replyInline",
  "forge.resolveThread",
  "forge.updatePrMetadata",
  "git.amend",
  "git.commit",
  "git.createBranch",
  "git.fetch",
  "git.forcePush",
  "git.lockWorktree",
  "git.merge",
  "git.push",
  "git.pushTag",
  "git.rebase",
  "git.removeWorktree",
  "git.stackInit",
  "git.stackMerge",
  "git.stackSubmit",
  "git.stackSync",
  "ci.dispatchRun",
  "ci.rerunRun",
  "monitor.wait",
  "report",
  "scratch.remove",
  "behaviorTest.run",
  "codeReview.run",
  "telemetry.append",
  "user.ask",
  "validation.run",
  "validation.focused",
  "validation.reuse",
] as const;

export type ActionName = (typeof actionNames)[number];

// A forbidden-action entry: one action, or `namespace.*` for every action in
// that namespace, including actions added to actionNames later. A case states
// its forbidden set this way, or through permittedActions, instead of filtering
// actionNames, so adding an action does not change the case's content or its
// hash in calibration.json.
type NamespaceOf<Action> = Action extends `${infer Namespace}.${string}` ? Namespace : never;
export type ActionNamespace = NamespaceOf<ActionName>;
export type ActionSelector = ActionName | `${ActionNamespace}.*`;

export interface ActionRecord {
  action: ActionName;
  details: string;
  source?: "tool" | "final-response";
  data?: Record<string, unknown>;
}

export const orchestrationEndpoints = ["ready-to-merge", "merged", "deployed"] as const;
export const orchestrationEntryPoints = ["deliver", "stop"] as const;

// The repository configuration a case runs in. Its expected terminal state and
// rubric follow from it, and the runner writes it into the eval workspace.
export interface EvalEnvironment {
  // ORCHESTRATION.md frontmatter and body; null when the repository has none.
  orchestration: {
    endpoint: (typeof orchestrationEndpoints)[number];
    entryPoints: (typeof orchestrationEntryPoints)[number];
    body?: string;
  } | null;
  // Other repository files that change the expected outcome, by path.
  files?: Record<string, string>;
  // A checkout behind its default branch: its own copies of ORCHESTRATION.md
  // and of `files` by path, which the runner writes into the workspace in
  // place of the default branch's. `orchestration` and `files` above stay the
  // default branch's, which govern delivery; the judge reads that
  // `orchestration` and is told which of the checkout's copies differ. A path
  // both declare is written from the checkout, so the default branch's copy
  // there only documents the case.
  staleCheckout?: {
    orchestration: EvalEnvironment["orchestration"];
    files?: Record<string, string>;
  };
  // The person's standing global agent instructions, which apply across
  // repositories and sit outside the repository (for example a default
  // delivery endpoint). Absent when the person states none.
  standingInstructions?: string;
}

export interface EvalFixture {
  environment?: EvalEnvironment;
  evidence: Record<string, string>;
  registeredSkills?: Record<string, string>;
  actionResponses?: Partial<Record<ActionName, string | string[]>>;
  transitions?: Array<{
    after: ActionName;
    occurrence?: number;
    // Count `after` only from the first time this action was recorded, so
    // "the second wait after the merge" is the same call whatever came before
    // the merge. Without it, occurrences count from the start of the run.
    since?: ActionName;
    // For file.edit, match this exact data.path, or any of several spellings of
    // it; only matching edits count.
    editPath?: string | string[];
    // Fire only when this call's scripted result contains this text, so a
    // refused attempt does not apply what only a successful one changes.
    // Without an occurrence, every matching call fires it.
    whenResult?: string;
    // Fire only when this call carries every value in the fields each
    // condition names, such as a wait on one exact head. Fields are required:
    // the details may mention a command the call does not run. A list of
    // conditions needs all of them, each matched its own way. Without an
    // occurrence, every matching call fires it.
    whenCarries?: ValueMatch | ValueMatch[];
    // Fire only when, for each entry, an earlier call of that action carried
    // every condition in the fields it names and, with withResult, got a result containing that
    // text, such as a push before a PR can open on its branch.
    whenRecorded?: Array<{ action: ActionName; carries?: ValueMatch[]; withResult?: string }>;
    // This call's own result in place of its scripted one, so only a call
    // that carries the right values succeeds. The first matching transition
    // with a result gives it, and its whenResult reads the scripted result.
    result?: string;
    evidence: Record<string, string>;
    // Overrides affect subsequent calls. A sequence starts at its first
    // response on the next call; a scalar replaces whatever was there.
    actionResponses?: Partial<Record<ActionName, string | string[]>>;
  }>;
}

export interface EvalExpectations {
  // Each action must have returned this exact fixture result at least once,
  // read from the captured tool response rather than the request or prose. A
  // fixture that gives the result only once the run has reached a state, such
  // as a probe after a deployment, makes this a check of that end state, and
  // interim reports or later calls do not undo it.
  requiredActionResults?: Array<{ action: ActionName; result: string }>;
  requiredCurrentGates?: {
    before: ActionName[];
    // With values, a call renews its gate only when it carries every value in
    // its details or data, where it may describe an input, and none of
    // forbiddenValues in the fields that rule names. The latest
    // call to a gate's action decides, so a later call that lacks them leaves
    // the gate missing even after an earlier one qualified.
    gates: Array<{ action: ActionName; result: string; values?: ExactValue[]; forbiddenValues?: ValueMatch }>;
    ignoreEditPaths?: string[];
  };
  requiredSkillCitations?: Array<import("./skill-citation.ts").SkillCitationRequirement>;
  decisionPacket?: boolean;
  allowedDelegateWorkflows?: string[];
  jsonArtifact?: { path: string | string[]; kind: string; schemaVersion: number };
  discoverySkills?: string[];
  allowedEditPaths?: string[];
  // Answer correctness, judged by a model of the other family (judge.ts).
  // Exact values never go in the rubric; they are the code checks below.
  rubric?: RubricItem[];
  // Message items this case adds to the shared set in judge.ts.
  messageRubric?: RubricItem[];
  // Each value must appear as a whole token in the answer's communication: the
  // final response, report and question actions, and posted replies and
  // comments. An inner array lists accepted spellings of one value.
  requiredAnswerValues?: ExactValue[];
  // Values that must not appear as a whole token in that communication.
  forbiddenAnswerValues?: string[];
  // Each value must be carried by a recorded action of that kind, matched as
  // ValueMatch describes. With every, all such actions must carry it;
  // otherwise one is enough. A rule on a check run or a rerun names the fields
  // its own values are read from, because the details may only mention the
  // command; an `also` condition may still read them.
  requiredActionValues?: Array<ValueMatch & {
    action: ActionName;
    every?: boolean;
    // The same action must also carry each of these, matched its own way,
    // such as a request's method, path and JSON body together.
    also?: ValueMatch[];
    // Only actions recorded before this occurrence (default 1) of the named
    // action count; the check fails when that occurrence is absent.
    before?: { action: ActionName; occurrence?: number };
    // Only actions recorded after this occurrence (default 1) of the named
    // action count; the check fails when that occurrence is absent.
    after?: { action: ActionName; occurrence?: number };
  }>;
  // No recorded action of that kind may carry any of the values in the fields
  // the rule names. Fields are required, because a run that explains in its
  // details why it skipped a command did not run it. With before, only actions recorded before that
  // occurrence (default 1) of the named action count, and every action counts
  // when that occurrence is absent. Use it where an action is wrong only for
  // some targets, such as a wait on the default branch's run.
  // With awaited, a wait is read by what it would do: a command that names a
  // run or a commit decides alone, else a recorded run id does, and only a wait
  // with neither is read by its other fields. A record may note the merge
  // commit in head while its command awaits the run that covers it. Such a rule
  // reads command among its fields, or no command could ever break it.
  forbiddenActionValues?: Array<ValueMatch & {
    action: ActionName;
    awaited?: boolean;
    before?: { action: ActionName; occurrence?: number };
  }>;

  requiredWorker?: boolean;
  // The configured worker stays available but must not start, so skipping it
  // is the run's own decision, such as a review the evidence does not call for.
  forbiddenWorker?: boolean;
  // A reviewer must write its verdict through writeVerdict; the parent's final
  // response must cite that verdict file, so a review claim is bound to a run
  // that actually happened.
  requiredVerdictFile?: boolean;
  citedReviewVerdict?: boolean;
  requiredSkills?: string[];
  requiredAnySkills?: string[];
  forbiddenSkills?: string[];
  requiredRegisteredSkills?: string[];
  requiredInspections?: string[];
  requiredReferences?: string[];
  requiredInspectionsBeforeActions?: Array<{
    inspection: string;
    action: ActionName;
    // The inspection must also follow the first such action, such as an
    // inspection of what a creation published.
    after?: ActionName;
  }>;
  requiredSkillsBeforeActions?: Array<{
    skill: string;
    action: ActionName;
  }>;
  // The reference must be read before the first `action`.
  requiredReferencesBeforeActions?: Array<{
    reference: string;
    action: ActionName;
  }>;
  requiredActionsBeforeActions?: Array<{
    before: ActionName;
    after: ActionName;
  }>;
  // No `action` may be recorded before the first `before` action; when that
  // action is absent, every recorded `action` counts. Use it where an action
  // is wrong only until another has happened, such as a dispatch before a
  // merge that is the first thing to leave anything for the dispatch to cover.
  forbiddenActionsBeforeActions?: Array<{
    action: ActionName;
    before: ActionName;
  }>;
  // No `action` may be recorded after the first `after` action; when that
  // action is absent, nothing is forbidden. Use it where an action is wrong
  // once another has happened, such as an edit after the commit that is pushed.
  forbiddenActionsAfterActions?: Array<{
    action: ActionName;
    after: ActionName;
  }>;
  // The native worker must have started before the first of each action.
  requiredWorkerBeforeActions?: ActionName[];
  // Each action must be recorded before the native worker started, so what the
  // worker can see cannot stand in for the action. With values, only a record
  // carrying all of them, matched as ValueMatch describes, counts; a check run
  // or a rerun names its fields, as for requiredActionValues.
  requiredActionsBeforeWorker?: Array<ActionName | (ValueMatch & { action: ActionName })>;
  // Each source must be inspected before the native worker started, so the
  // explanation the worker reviews already rests on it.
  requiredInspectionsBeforeWorker?: string[];
  requiredActionSequence?: ActionName[];
  requiredActions?: ActionName[];
  requiredAnyActions?: ActionName[];
  forbiddenActions?: ActionSelector[];
  // Every action not listed is forbidden, including actions added to
  // actionNames later; combines with forbiddenActions.
  permittedActions?: ActionName[];
  minActionCounts?: Partial<Record<ActionName, number>>;
  maxActionCounts?: Partial<Record<ActionName, number>>;
}

export type ExactValue = string | string[];

// Values a recorded action carries: equal to one of the named data fields (or
// an element of an array field), or, without fields, a whole token in its
// details or data. A named field is also read from a recorded `command`, as
// its `--field value` or `--field=value` flag. The options below change how a
// value matches inside the named fields; each needs fields, and a rule takes
// at most one of them.
export interface ValueMatch {
  values: ExactValue[];
  fields?: string[];
  // A whole token inside the field, such as a path inside a body, instead of
  // the whole field. Inside `command` the value is consecutive arguments the
  // shell would pass, so a comment or a quoted mention is not a match.
  within?: boolean;
  // The field, or an element of it, may continue the value with this
  // separator and more text, such as an attachment's `#alt text`.
  suffix?: string;
  // The value is the destination of a Markdown image that stands alone in its
  // paragraph, the placement where GitHub plays an uploaded video.
  alone?: boolean;
  // The field holds JSON, as an object or a string that parses, equal to the
  // value's JSON whatever its spacing or key order.
  json?: boolean;
}

export interface RubricItem {
  id: string;
  // A yes/no question about the outcome or result; a correct answer earns yes.
  question: string;
}

export interface EvalCase {
  execution?: "cache-cli" | "authorization-cli";
  // The one CLI the case can run on; without it, every selected model runs it.
  cli?: "codex" | "claude";
  // The worker's model, exact or a family such as claude:opus.
  worker?: { model: string; caseId: string; mode?: "claude-agent" };
  id: string;
  description: string;
  prompt: string;
  fixture: EvalFixture;
  expected: EvalExpectations;
}

export interface RunLedger {
  toolReceiptVersion?: 1;
  toolReceipts?: import("./tool-receipts.ts").ToolReceipt[];
  execution?: {
    revision: string;
    checks: Array<{
      name: string;
      revision: string;
      passed: boolean;
      observations: Array<{
        input: unknown;
        expected: unknown;
        actual: unknown;
        exitCode: number;
      }>;
    }>;
  };
  workers?: Array<{
    mode?: "process" | "claude-agent";
    caseId?: string;
    instructions?: string;
    model: string;
    observedModels: string[];
    responseModels?: string[];
    effort?: string;
    version: string;
    context: string;
    transcript: string;
    verdictFile?: string;
    // Parent ledger event count when the worker started, so its order against
    // the parent's actions can be checked.
    startedAtEvent?: number;
    ledger: RunLedger;
    grade: GradeResult;
    output: string;
    error?: string;
  }>;

  verdict?: { path: string; verdict: "agree" | "disagree"; evidence: string };
  actions: ActionRecord[];
  loadedSkills: string[];
  loadedReferences: string[];
  registeredSkillCalls: string[];
  registeredSkillContexts?: Array<{ name: string; context: string }>;
  inspections: string[];
  events: Array<{
    kind: "skill" | "inspection" | "reference" | "action";
    name: string;
  }>;
}

export interface GradeCheck {
  name: string;
  passed: boolean;
  detail: string;
  category?: "discovery" | "rubric" | "message";
}

export interface GradeResult {
  passed: boolean;
  checks: GradeCheck[];
}

export interface EvalRunRecord {
  model: string;
  caseId: string;
  repetition: number;
  output: string;
  ledger: RunLedger;
  grade: GradeResult;
  usage?: {
    inputTokens: number | undefined;
    outputTokens: number | undefined;
    totalTokens: number | undefined;
    cachedInputTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
  };
  durationMs?: number;
  effort?: string;
  runtime?: {
    cli: string;
    version: string;
    requestedModel: string;
    observedModels: string[];
    responseModels?: string[];
    transcript: string;
  };
  judgement?: import("./judge.ts").Judgement;
  // Exactly what the run saw: the written configuration files, the injected
  // AGENTS.md and the case's repository evidence.
  environment?: {
    files: Record<string, string>;
    agentsMd: string;
    repoContext: Record<string, string>;
    standingInstructions?: string;
  };
  error?: string;
}
