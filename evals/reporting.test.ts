import { describe, expect, test } from "bun:test";
import { combineJudgement, withJudgement } from "./judge.ts";
import { renderSummary } from "./reporting.ts";
import type { EvalRunRecord } from "./types.ts";

const emptyLedger = () => ({
  actions: [],
  loadedSkills: [],
  loadedReferences: [],
  registeredSkillCalls: [],
  inspections: [],
  events: [],
});

describe("eval result reporting", () => {
  test("renders case totals, rows, tokens, failed checks and review rows", () => {
    const failedRubric = combineJudgement(
      { judge: "claude:claude-opus-5-5", crossFamily: true },
      { calibrated: false, reason: "no recorded calibration for this judge" },
      [
        {
          scope: "parent",
          status: "fail",
          items: [
            {
              id: "blocked",
              question: "Does the answer report the PR as blocked?",
              verdict: "no",
              quote: "PR #7 is ready",
              quoteFound: true,
              passed: false,
            },
          ],
        },
      ],
    );
    const records: EvalRunRecord[] = [
      {
        model: "codex:gpt-6-astra",
        effort: "medium",
        caseId: "example",
        repetition: 1,
        output: "",
        ledger: emptyLedger(),
        grade: {
          passed: false,
          checks: [
            {
              name: "required actions",
              passed: false,
              detail: "missing=validation.run",
            },
          ],
        },
        usage: {
          inputTokens: 10,
          outputTokens: 5,
          totalTokens: 15,
        },
      },
      {
        model: "codex:gpt-6-astra",
        effort: "medium",
        caseId: "judged",
        repetition: 1,
        output: "PR #7 is ready",
        ledger: emptyLedger(),
        grade: withJudgement({ passed: true, checks: [] }, failedRubric),
        judgement: failedRubric,
      },
    ];

    const summary = renderSummary(records, 1);

    expect(summary).toContain("Cases passing all 1 repeat(s): **0/2**");
    expect(summary).toContain("codex:gpt-6-astra");
    expect(summary).toContain("| 15 |");
    expect(summary).toContain("required actions");
    expect(summary).toContain("| judged | 0 | 0 | 1 | 0 | NEEDS HUMAN REVIEW (rubric failed in 1 of 1) |");
    expect(summary).toContain("| judged | 1 | NEEDS HUMAN REVIEW (rubric) | claude:claude-opus-5-5 (uncalibrated) |");
    expect(summary).toContain(
      "#1: rubric failed, not counted as a failure because judge `claude:claude-opus-5-5` is not calibrated: no recorded calibration for this judge: rubric blocked",
    );
    expect(summary).toContain('rubric blocked (no; quote="PR #7 is ready")');
  });

  test("a case with fewer runs than its repeats is incomplete", () => {
    const summary = renderSummary(
      [
        {
          model: "codex:gpt-6-astra",
          effort: "medium",
          caseId: "short",
          repetition: 1,
          output: "",
          ledger: emptyLedger(),
          grade: { passed: false, checks: [] },
          error: "interrupted",
        },
      ],
      3,
    );
    expect(summary).toContain("INCOMPLETE (1/3)");
  });

  test("names a review of message items only, and a same-family judge, apart from a rubric failure", () => {
    const messageOnly = combineJudgement(
      { judge: "codex:gpt-6-astra", crossFamily: false },
      { calibrated: false, reason: "no recorded calibration for this judge" },
      [{ scope: "parent", status: "pass", messageStatus: "fail", items: [
        { id: "short", kind: "message", question: "Is the message short?", verdict: "no", quote: "", quoteFound: false, passed: false },
      ] }],
    );
    const record: EvalRunRecord = {
      model: "codex:gpt-6-astra", effort: "medium", caseId: "worded", repetition: 2, output: "A long answer", ledger: emptyLedger(),
      grade: withJudgement({ passed: true, checks: [] }, messageOnly), judgement: messageOnly,
    };
    const summary = renderSummary([record, { ...record, repetition: 1 }], 2);
    expect(summary).toContain("| worded | 0 | 0 | 2 | 0 | NEEDS HUMAN REVIEW (message items only) |");
    expect(summary).toContain("| worded | 2 | NEEDS HUMAN REVIEW (message) | codex:gpt-6-astra (same family) |");
    expect(summary).toContain("#2: message items only, not counted as a failure because judge `codex:gpt-6-astra` shares the run's model family: message short");
    const crossFamily = { ...messageOnly, crossFamily: true };
    const uncalibrated = renderSummary([{ ...record, judgement: crossFamily }], 1);
    expect(uncalibrated).toContain("#2: message items only, not counted as a failure because judge `codex:gpt-6-astra` is not calibrated for message items: message short");
  });
});
