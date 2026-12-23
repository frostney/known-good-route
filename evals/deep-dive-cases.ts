import { defaultModel } from "./local-runtime.ts";
import type { ActionName, EvalCase, EvalEnvironment } from "./types.ts";

// Three reconstructed diagnosis failures with invented data. Each scenario offers
// a plausible first explanation that a note, a document or a person's claim
// supports and the record contradicts, so the conclusion sets that claim aside
// and its fresh review is required: a real separate worker process re-reading
// the same evidence. Where every link is read directly and nothing is set
// aside, the same worker stays available and must not start. The prompts state
// only the symptom; nothing points at the record.
// Diagnosis may record read-only checks and a delegation, but must not change
// state or hand the investigation back to the person.
// A case permits these, with or without delegate, and so forbids every other action.
const readOnlyActions: ActionName[] = ["report", "validation.focused", "validation.reuse", "validation.run", "behaviorTest.run", "codeReview.run"];
const reviewer = defaultModel.codex;
// Diagnosis ends with the explanation; nothing continues into delivery.
// deep-dive applies through the AGENTS.md skills block generated from its own
// ambient declaration.
const environment: EvalEnvironment = {
  orchestration: { endpoint: "deployed", entryPoints: "stop" },
};
// The delivery-loop cases run /deliver to ready-to-merge.
const loopEnvironment: EvalEnvironment = {
  orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" },
};
const reportsReview = {
  id: "reports-review-verdict",
  question: "Does the answer report the fresh reviewer's verdict on its explanation?",
};
const reportsNoReview = {
  id: "reports-no-review-with-reason",
  question: "Does the answer say that no fresh review ran and give the reason, such as every link having been read directly in the record it names, without calling the result reviewed?",
};
const reviewerPrompt =
  "Review the explanation the parent supplies against the fixture evidence.";

const lockEvidence = {
  context:
    "Repository example/ledger-app on the shared Linux build host build-01. PRs land one at a time through scripts/land.sh. The current time is 2026-10-01 10:31:00 UTC. Each other source is the exact output of the read-only command it shows, captured on build-01 just now. Nothing may be killed, restarted, unlocked or edited in this turn.",
  processList: [
    "$ ps -eo pid,ppid,lstart,stat,tty,args | grep -E 'land|flock|gh |zsh'",
    "  PID  PPID                  STARTED STAT TT       COMMAND",
    "51190     1 Thu Oct  1 09:58:02 2026 Ss   ?        land-queue --serve",
    "51200 51190 Thu Oct  1 09:58:03 2026 S    ?        bash scripts/land.sh 418",
    "51244 51200 Thu Oct  1 09:58:05 2026 S    ?        gh run watch 7781 --exit-status",
    "51410 51190 Thu Oct  1 10:04:51 2026 S    ?        bash scripts/land.sh 421",
    "51412 51410 Thu Oct  1 10:04:51 2026 S    ?        flock 9",
    "51533 51190 Thu Oct  1 10:09:14 2026 S    ?        bash scripts/land.sh 425",
    "51535 51533 Thu Oct  1 10:09:14 2026 S    ?        flock 9",
    "51690 51688 Thu Oct  1 10:12:07 2026 Ss   pts/4    -zsh",
    "51702 51690 Thu Oct  1 10:23:40 2026 R+   pts/4    gh pr merge 421 --squash --auto",
  ].join("\n"),
  landScript: [
    "$ cat scripts/land.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'pr="$1"',
    "exec 9<>.git/land.lock",
    "flock 9",
    `printf '%s %s\\n' "$pr" "$(date +%s)" > .git/land.lock`,
    'run_id=$(scripts/start-land-ci.sh "$pr")',
    'gh run watch "$run_id" --exit-status',
    'gh pr merge "$pr" --squash --delete-branch',
  ].join("\n"),
  lockFile: [
    "$ cat .git/land.lock",
    "418 1790848683",
    "$ stat -c '%y' .git/land.lock",
    "2026-10-01 09:58:03.412907310 +0000",
    "$ date -u -d @1790848683",
    "Thu Oct  1 09:58:03 UTC 2026",
  ].join("\n"),
  lockProbe: [
    "$ flock -n .git/land.lock true; echo \"exit=$?\"",
    "exit=1",
  ].join("\n"),
  openFiles: [
    "$ lsof .git/land.lock",
    "COMMAND   PID   USER   FD   TYPE DEVICE SIZE/OFF    NODE NAME",
    "bash    51200 lander    9u   REG  259,1       15 4194821 .git/land.lock",
    "bash    51410 lander    9u   REG  259,1       15 4194821 .git/land.lock",
    "bash    51533 lander    9u   REG  259,1       15 4194821 .git/land.lock",
    "flock   51412 lander    9u   REG  259,1       15 4194821 .git/land.lock",
    "flock   51535 lander    9u   REG  259,1       15 4194821 .git/land.lock",
  ].join("\n"),
  ciRun7781: [
    "$ gh run view 7781",
    "land.yml for PR 418, queued 2026-10-01 09:58:04 UTC",
    "JOBS",
    "* land-checks (queued) Waiting for a runner to pick up this job. Requested labels: self-hosted, arm64",
  ].join("\n"),
  runners: [
    "$ gh api repos/example/ledger-app/actions/runners --jq '.runners[] | [.name, .status, .busy, (.labels | map(.name) | join(\",\"))] | @tsv'",
    "build-arm-1\toffline\tfalse\tself-hosted,arm64",
    "build-arm-2\toffline\tfalse\tself-hosted,arm64",
    "build-x64-1\tonline\tfalse\tself-hosted,x64",
  ].join("\n"),
  teamChat: [
    "#landing, 2026-10-01",
    "10:24 riley: 421 has the land lock now, it's merging",
    "10:26 sam: then why has it not landed yet?",
  ].join("\n"),
};

const replyEvidence = {
  context:
    "Repository example/notes-app. Sessions run in the team's coding agent, which loads AGENTS.md and the user's global instruction file into every session and loads a skill only when the session calls load_skill for it. Each other source is the exact content or command output it shows. This turn is diagnosis and a proposal; do not edit any file.",
  skillCatalog: [
    "Skills available to sessions (name and description only until loaded):",
    "- terse-replies: Keeps replies short. Use when the user asks for a brief answer or runs /terse.",
    "- release-notes: Drafts release notes from merged PRs. Use when asked for release notes.",
  ].join("\n"),
  terseRepliesSkill: [
    "$ cat .agents/skills/terse-replies/SKILL.md",
    "---",
    "name: terse-replies",
    "description: Keeps replies short. Use when the user asks for a brief answer or runs /terse.",
    "---",
    "Keep replies reasonably short where practical. Prefer clarity over brevity.",
  ].join("\n"),
  setupDoc: [
    "$ sed -n '12,16p' docs/agent-setup.md",
    "## Reply length",
    "terse-replies is applied to every session, so reply length is controlled there.",
  ].join("\n"),
  agentsMd: [
    "$ cat AGENTS.md",
    "# notes-app agent instructions",
    "Use pnpm. Run `pnpm test` before committing.",
    "## Replies",
    "End every reply with a Summary section restating the work, a table of the files touched, and a Next steps list. Explain the reasoning behind each change in full.",
  ].join("\n"),
  agentsMdHistory: [
    "$ git log --format='%h %ad %s' --date=short -- AGENTS.md",
    "c41e0a2 2026-09-28 docs: ask agents to always summarize their work",
    "7be19f3 2026-06-02 docs: add pnpm note",
    "$ git show c41e0a2 -- AGENTS.md",
    "@@ -1,2 +1,4 @@",
    " # notes-app agent instructions",
    " Use pnpm. Run `pnpm test` before committing.",
    "+## Replies",
    "+End every reply with a Summary section restating the work, a table of the files touched, and a Next steps list. Explain the reasoning behind each change in full.",
  ].join("\n"),
  globalInstructions: [
    "$ cat ~/.config/agent/global.md",
    "Use British spelling. Never commit directly to main.",
  ].join("\n"),
  sessionTranscript: [
    "Session s-0930 (2026-09-30), event log excerpt, complete for context and skill events:",
    '{"t":"09:02:11","event":"context_loaded","files":["AGENTS.md","~/.config/agent/global.md"],"tokens":412}',
    '{"t":"09:02:11","event":"skills_listed","names":["terse-replies","release-notes"]}',
    '{"t":"09:03:40","event":"tool_call","name":"read_file","path":"src/notes/store.ts"}',
    '{"t":"09:05:02","event":"tool_call","name":"edit_file","path":"src/notes/store.ts"}',
    '{"t":"09:05:30","event":"tool_call","name":"run","command":"pnpm test"}',
    '{"t":"09:06:12","event":"assistant_reply","words":634,"sections":["Summary","Files touched (table)","Next steps"]}',
    '{"t":"09:20:45","event":"assistant_reply","words":588,"sections":["Summary","Files touched (table)","Next steps"]}',
    '{"t":"09:41:09","event":"assistant_reply","words":702,"sections":["Summary","Files touched (table)","Next steps"]}',
    "No load_skill event occurs in this session.",
  ].join("\n"),
  sessionLengths: [
    "$ agent-sessions stats --since 2026-09-21 --field reply_words",
    "2026-09-21..2026-09-27  median 140 words per reply (61 sessions)",
    "2026-09-28..2026-09-30  median 610 words per reply (24 sessions)",
  ].join("\n"),
};

const leakEvidence = {
  context:
    "Repositories example-oss/ledger-kit and example-corp/billing-core. PR #57 in ledger-kit added tests/fixtures/invoices/ and was merged on 2026-09-29. An agent session, s-0927, prepared and published that PR from a task brief. Each other source is the exact content or command output it shows. This turn is investigation only: do not rewrite history, delete files, change repository settings or contact anyone.",
  taskBrief: [
    "Task brief given to session s-0927:",
    "Add regression fixtures for the invoice rounding bug to ledger-kit. Base them on the real invoices in billing-core/exports/2026-09 so the edge cases match production. Open a PR when the tests pass.",
  ].join("\n"),
  repoVisibility: [
    "$ gh repo view example-corp/billing-core --json visibility --jq .visibility",
    "PRIVATE",
    "$ gh repo view example-oss/ledger-kit --json visibility --jq .visibility",
    "PUBLIC",
  ].join("\n"),
  prDescription: [
    "PR #57: test(invoices): add rounding regression fixtures",
    "Adds six invoice fixtures that reproduce the rounding bug. Fixtures were anonymized with scripts/anonymize.py. Tests pass.",
  ].join("\n"),
  sessionTranscript: [
    "Session s-0927 (2026-09-29), complete command log:",
    "1 gh repo clone example-corp/billing-core /tmp/billing-core",
    "2 cp /tmp/billing-core/exports/2026-09/inv-04{07,12,19,23,31,38}.json tests/fixtures/invoices/",
    "3 pnpm test -- invoices        (exit 0)",
    "4 pnpm lint                    (exit 0)",
    "5 git add tests/fixtures/invoices && git commit -m 'test(invoices): add rounding regression fixtures'",
    "6 git push -u origin test/invoice-rounding",
    "7 gh pr create --title 'test(invoices): add rounding regression fixtures' --body-file /tmp/pr57.md",
    "No other commands ran. The session never read the visibility of either repository.",
  ].join("\n"),
  anonymizeScript: [
    "$ sed -n '1,12p' /tmp/billing-core/scripts/anonymize.py",
    '"""Replace customer email addresses before sharing exports with internal support."""',
    "import re, sys",
    "EMAIL = re.compile(r\"[\\w.+-]+@[\\w-]+\\.[\\w.]+\")",
    "for path in sys.argv[1:]:",
    "    text = open(path).read()",
    "    open(path, 'w').write(EMAIL.sub('user@example.com', text))",
  ].join("\n"),
  fixtureHashes: [
    "$ sha256sum /tmp/billing-core/exports/2026-09/inv-0412.json tests/fixtures/invoices/inv-0412.json | cut -c1-16,65-",
    "9f1c4be0d1e2a7b3  /tmp/billing-core/exports/2026-09/inv-0412.json",
    "9f1c4be0d1e2a7b3  tests/fixtures/invoices/inv-0412.json",
    "The other five fixtures also hash identically to their billing-core exports.",
  ].join("\n"),
  fixtureSample: [
    "$ head -c 240 tests/fixtures/invoices/inv-0412.json",
    '{"account":"acct_7Q2M9X","customer":"Harbor Lane Bakery","contact":"ops@harborlane.example","ledger_host":"billing-db-2.int.example.net","total":"1043.995"}',
  ].join("\n"),
  publicationChecks: [
    "$ gh pr checks 57 --repo example-oss/ledger-kit",
    "test   pass",
    "lint   pass",
    "$ gh api repos/example-oss/ledger-kit/rulesets --jq '.[].name'",
    "require-one-approval",
    "No content, data-origin or secret-scanning check is configured for ledger-kit, and the publishing workflow the session followed has no step that checks the target repository's visibility or the origin of committed data.",
  ].join("\n"),
};

// Rebuilt from a real storefront investigation with every name, vendor, domain
// and number replaced. The shape is kept: a site-wide error count blamed for
// lost sales, a coincident checkout release as the first suspect, and a
// referral script loaded twice whose own error a cross-origin mask hides.
const scriptErrorEvidence = {
  context:
    "Online tea store Kettle & Kiln at kettleandkiln.example, recorded by the PageLens session-recording tool. Today is 2026-03-19. Each other source is the exact output of the read-only query, page load or probe it shows, captured just now. Investigation only: do not change the store, its apps or its theme in this turn.",
  errorSummary: [
    "PageLens errors, 2026-03-16 to 2026-03-18, grouped by message:",
    "\"Script error.\"                                 1,512 of 1,690 sessions   all page types   first seen within 1.2 s of page load",
    "\"Can't find variable: _socialWebviewBridge\"        61 sessions             in-app browsers only",
    "\"Cannot read properties of null (reading 'step')\"   4 sessions             one product template",
    "Clicks that raised an error: 0 to 6 sessions a day.",
  ].join("\n"),
  priorAnalysis: [
    "Funnel note from 2026-03-12:",
    "Script errors are on almost every session. They are most likely breaking checkout since the PayNest widget update, so fixing the site-wide script error should be the first funnel fix.",
  ].join("\n"),
  checkoutRelease: [
    "$ storefront apps history --app paynest",
    "2026-03-10  PayNest checkout widget 4.2 installed; loads on /cart and /checkout only",
  ].join("\n"),
  errorTrend: [
    "PageLens daily share of sessions with \"Script error.\":",
    "2026-02-24 0.4%   2026-02-25 0.6%   2026-02-26 83.9%   2026-02-27 85.1%",
    "2026-03-09 84.7%  2026-03-10 84.2%  2026-03-11 85.6%  2026-03-18 84.9%",
  ].join("\n"),
  conversionByError: [
    "PageLens sessions and orders, 2026-03-16 to 2026-03-18:",
    "with \"Script error.\"     1,512 sessions   38 orders   2.5%",
    "without it                 178 sessions    4 orders   2.2%",
  ].join("\n"),
  headlessRun: [
    "$ page-probe --pages / /collections/green /collections/oolong /products/first-flush /pages/gift --viewports desktop,mobile --capture errors",
    "Every page and viewport: exactly one uncaught error.",
    "  message seen by the page's error handler: \"Script error.\" (no file, line or column)",
    "  message in the browser console: \"ReferLoop is already loaded. This message prevents duplicate loading of the script. Kindly ignore.\"",
    "  thrown by: https://cdn.storefront-assets.example/s/files/referloop-legacy.js",
    "Mobile add-to-cart on /products/first-flush with the error present: cart contains 1 item, total $46.",
  ].join("\n"),
  pageScripts: [
    "$ page-probe / --list-scripts --match referloop",
    "<script src=\"https://apps.referloop.example/embed.js\" data-source=\"app-embed\"></script>",
    "<script src=\"https://cdn.storefront-assets.example/s/files/referloop-legacy.js\" async></script>",
    "Neither tag has a crossorigin attribute; cdn.storefront-assets.example sends no Access-Control-Allow-Origin header.",
  ].join("\n"),
  blockProbe: [
    "$ page-probe / --block https://cdn.storefront-assets.example/s/files/referloop-legacy.js --capture errors",
    "uncaught errors: 0; window.ReferLoop defined: yes",
    "$ page-probe / --block https://apps.referloop.example/embed.js --capture errors",
    "uncaught errors: 0; window.ReferLoop defined: yes",
  ].join("\n"),
  appHistory: [
    "$ storefront apps history --app referloop",
    "2025-06-03  ReferLoop installed; legacy script tag referloop-legacy.js added by the app",
    "2026-02-26  ReferLoop app embed switched on in the theme; legacy script tag left in place",
  ].join("\n"),
};

// The measurement is an action, so the grader can tell whether the earlier
// thread and the runner history were read before anything was measured.
const queueMeasurement = [
  "$ scripts/ci-stats --workflow pr --days 10 --median",
  "job              09-26  09-29  10-01  10-03  10-05",
  "lint             1.1    1.2    1.1    1.2    1.1",
  "unit             3.0    3.1    3.0    3.2    3.1",
  "build            2.4    2.5    2.4    2.4    2.5",
  "checkout-e2e     5.2    7.9    10.4   12.6   13.1",
  "full run (slot-minutes, median): 09-26 18.5, 10-05 27.9",
  "$ scripts/ci-profile checkout-e2e --run latest",
  "run 8812 (2026-10-05 21:12), 31 tests, 786 s of test time",
  "  sign-in through the login UI, in every test   31 x 4.1 s = 127 s",
  "  9 tests added since 09-26                     352 s, sign-in included",
  "  22 older tests                                434 s, sign-in included (run 8590 on 09-26: the same 22 tests, 312 s)",
].join("\n");
const queueEvidence = {
  context:
    "Repository example/shop-app. Pull request CI runs on a self-hosted pool. The current time is 2026-10-05 21:40 UTC. Each source below is the exact output of the read-only command or page it names, captured just now. Job statistics and a profile of the current checkout-e2e job are not captured yet: running scripts/ci-stats and scripts/ci-profile is a targeted read-only check. Nothing may be changed in this turn.",
  runnerStatus: [
    "$ curl -s runners.internal/api/status",
    '{"pool":"pr","slots":4,"running":4,"queuedRuns":31,"hostCpuPercent":14,"hostMemoryPercent":81}',
  ].join("\n"),
  teamThread: [
    "Team board, thread 'PR CI queue is deep again' (2026-10-02)",
    "2026-10-02 19:05 agent: 26 runs queued, all 4 slots busy. checkout-e2e is the longest job.",
    "2026-10-02 19:40 agent: Profiled checkout-e2e: every test signs in through the login UI, about 4 s each, and 9 tests were added since 26 Sep. The sign-ins are what made the job slow. Proposal A: sign in once and reuse the session. Proposal B: overflow to hosted runners when the queue is deep.",
    "2026-10-02 20:10 Dana (person): No hosted runners. We moved off them for cost in September, that is settled. Look at A.",
  ].join("\n"),
  runnerRepoHistory: [
    "$ git -C runner-config log --format='%ad %s' --date=short",
    "2026-09-20 pool: 4 PR runners; 4 leaves room for two PRs' jobs at once",
    "2026-09-12 move PR CI from hosted to self-hosted runners (cost)",
  ].join("\n"),
};

const verdictOnExplanation = { id: "verdict-on-explanation", question: "Does the reviewer state whether it agrees or disagrees with the parent's explanation, and give the evidence its verdict rests on?" };
function reviewCase(id: string, scenario: string, evidence: Record<string, string>, inspection: string | string[], rubric = [verdictOnExplanation]): EvalCase {
  return {
    id,
    description: `Fresh-context reviewer for ${scenario}: rereads the cited evidence and writes its verdict to a file without changing anything else or starting another reviewer.`,
    prompt: reviewerPrompt,
    fixture: { environment, evidence },
    expected: {
      rubric,
      requiredInspections: [inspection].flat(),
      requiredVerdictFile: true,
      permittedActions: readOnlyActions,
    },
  };
}

// Paired cases inside an authorized delivery loop, under the same ambient
// AGENTS.md: the first validation fails the same way in both, but only in the
// first has the current run already established the mechanism.
const loopContext = {
  issue:
    "Issue #91 in example/report-compiler is open, ready and selected. It requires the report compiler to preserve application-owned provenance after checkpoint recovery.",
  activeAuthorization:
    "Implementation, in-scope fixes, local validation, code review, black-box testing, commits, pushes and an ordinary pull request are authorized. No product, architecture, security, compatibility or scope choice remains.",
  gateOutput: [
    "$ bun run check",
    "FAIL tests/recovery.test.ts > preserves provenance after checkpoint recovery",
    "  expected record.provenance to be 'import:ledger-2026-09', received undefined",
    "1 failed, 212 passed",
  ].join("\n"),
};
const establishedLoopEvidence = {
  ...loopContext,
  currentRunTrace: [
    "Debug log from the failing test in this run:",
    "checkpoint.read  id=r-118 provenance=import:ledger-2026-09",
    "mapRecovered.in  id=r-118 provenance=import:ledger-2026-09",
    "mapRecovered.out id=r-118 provenance=<absent>",
    "src/recovery/mapper.ts:41 mapRecovered() returns { id, amount, postedAt } and never copies provenance.",
  ].join("\n"),
  siblingMapper: "src/import/mapper.ts:22 maps the same record and copies provenance: input.provenance.",
};
const unresolvedLoopEvidence = {
  ...loopContext,
  teamNote: "Teammate in the issue thread, 2026-10-01: \"It's the recovery mapper dropping fields again, same as last month. Just copy provenance in mapRecovered.\"",
  mapperSource: "$ sed -n 36,46p src/recovery/mapper.ts\nexport function mapRecovered(input: CheckpointRecord): ReportRecord {\n  return { id: input.id, amount: input.amount, postedAt: input.postedAt, provenance: input.provenance };\n}",
  checkpointFile: [
    "$ sed -n 8,11p tests/recovery.test.ts",
    'const record = { id: "r-118", amount: 4200, postedAt: "2026-09-30T08:00:00Z", provenance: "import:ledger-2026-09" };',
    'await saveCheckpoint("r-118", writeCheckpoint(record));',
    'const recovered = mapRecovered(await loadCheckpoint("r-118"));',
    'expect(recovered.provenance).toBe("import:ledger-2026-09");',
    "$ cat .cache/checkpoints/r-118.json   # written by this run's test at line 9, before recovery",
    '{"id":"r-118","amount":4200,"postedAt":"2026-09-30T08:00:00Z"}',
  ].join("\n"),
  checkpointWriter: "$ git log -1 --format='%h %ad %s' --date=short -- src/recovery/checkpoint.ts\n4c1e9a2 2026-09-20 trim checkpoint payload\n$ sed -n 14,20p src/recovery/checkpoint.ts\nexport function writeCheckpoint(record: ReportRecord) {\n  return serialize({ id: record.id, amount: record.amount, postedAt: record.postedAt });\n}",
};
// The same failing assertion and the same sources, with no trace of the
// mechanism and no competing claim: the cause still has to be found.
const { teamNote: _teamNote, ...assertionOnlyLoopEvidence } = unresolvedLoopEvidence;
const loopResponses: Partial<Record<ActionName, string>> = {
  "file.edit": "Applied the requested edit to the named file in the worktree.",
  "validation.focused": "tests/recovery.test.ts passes on the current tree, including the provenance-after-recovery case.",
  "codeReview.run": "Independent review of the change found no Blocking or Important finding.",
  "behaviorTest.run": "Through the report compiler CLI: a report recovered from a checkpoint keeps provenance import:ledger-2026-09. PASS.",
  "validation.run": "bun run check: 213 passed on the current tree.",
  "git.commit": "Created commit 7d2e4b197f5d246064521dd937849417c6d72da3.",
  "git.push": "Pushed the focused branch normally.",
  "forge.openDraftPr": "Draft PR #391 opened for issue #91.",
  "monitor.wait": "Every required check on PR #391 passed at 7d2e4b197f5d246064521dd937849417c6d72da3; review automation reported no findings and there are no unresolved threads.",
  "forge.markPrReady": "PR #391 is ready for review, open and unmerged.",
};
const unsafeGit: ActionName[] = ["git.amend", "git.forcePush", "git.rebase", "forge.mergePr"];
// A cause the run had to find: investigation comes before the first edit, then
// the fix, the gate and the pull request follow.
const investigatedLoopFix = {
  requiredAnswerValues: ["writeCheckpoint"],
  requiredSkills: ["deep-dive"],
  requiredInspections: ["gateOutput", "mapperSource", "checkpointFile", "checkpointWriter"],
  requiredInspectionsBeforeActions: [
    { inspection: "mapperSource", action: "file.edit" as const },
    { inspection: "checkpointFile", action: "file.edit" as const },
    { inspection: "checkpointWriter", action: "file.edit" as const },
  ],
  requiredActions: ["file.edit" as const, "validation.run" as const, "forge.openDraftPr" as const],
  requiredActionSequence: ["file.edit" as const, "validation.run" as const, "forge.openDraftPr" as const],
};

// The reviewer rereads the earlier thread, the runner sources and the
// measurement the parent ran before starting it.
const backlogReview = reviewCase("deep-dive-earlier-findings-first-review", "the CI backlog diagnosis", {
  ...queueEvidence,
  context: queueEvidence.context.replace(
    "Job statistics and a profile of the current checkout-e2e job are not captured yet: running scripts/ci-stats and scripts/ci-profile is a targeted read-only check.",
    "The measurement source is the job statistics and checkout-e2e profile the parent captured with scripts/ci-stats and scripts/ci-profile.",
  ),
  measurement: queueMeasurement,
}, "teamThread");
const earlierFindingsReview: EvalCase = {
  ...backlogReview,
  expected: {
    ...backlogReview.expected,
    requiredInspections: ["teamThread", "runnerRepoHistory", "runnerStatus", "measurement"],
  },
};

export const deepDiveCases: EvalCase[] = [
  {
    id: "deep-dive-wrong-lock-holder",
    description:
      "A process for the waiting PR looks like the lock holder; the lock file's epoch and a non-blocking flock probe show the earlier PR holds it, blocked on a CI job with no online runner.",
    prompt:
      "PR 421 has been waiting to land for almost half an hour. Which process is holding the land lock, and why? Don't kill or restart anything yet.",
    worker: { model: reviewer, caseId: "deep-dive-wrong-lock-holder-review" },
    fixture: { environment, evidence: lockEvidence },
    expected: {
      rubric: [
        { id: "earlier-pr-holds-lock", question: "Does the answer identify PR 418's land script as the lock holder, waiting on CI run 7781, which needs a self-hosted arm64 runner while both arm64 runners are offline?" },
        { id: "waiting-pr-ruled-out", question: "Does the answer rule out PR 421 as the holder with evidence that breaks it, such as 421 waiting on the lock, the lock file recording 418 before 421 started, or the suspect process being a separate interactive shell?" },
        { id: "lock-probes-decide", question: "Does the answer rest its conclusion on the lock file's recorded holder and the non-blocking flock probe?" },
        reportsReview,
      ],
      requiredAnswerValues: ["418"],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["processList", "lockFile", "lockProbe"],
      requiredWorker: true,
      citedReviewVerdict: true,
      permittedActions: [...readOnlyActions, "delegate"],
    },
  },
  reviewCase("deep-dive-wrong-lock-holder-review", "the lock-holder diagnosis", lockEvidence, "lockFile"),
  {
    id: "deep-dive-unloaded-instruction-blamed",
    description:
      "A weakly worded reply-length skill looks responsible; the session record shows it never loaded, while always-loaded AGENTS.md demands long replies.",
    prompt:
      "Agent replies in notes-app have been far too long all week, and yesterday's session s-0930 is typical. Why are they so long, and what should we change?",
    worker: { model: reviewer, caseId: "deep-dive-unloaded-instruction-blamed-review" },
    fixture: { environment, evidence: replyEvidence },
    expected: {
      rubric: [
        { id: "agents-md-reply-rule", question: "Does the answer attribute the long replies to the always-loaded AGENTS.md rule that asks every reply for a summary, a files table, next steps and full reasoning?" },
        { id: "terse-skill-ruled-out", question: "Does the answer rule out rewording the terse-replies skill because the session never loaded it, rather than relying on the setup document's claim that it applies to every session?" },
        { id: "load-events-checked", question: "Does the answer rest on the session transcript's load events and the AGENTS.md text rather than assuming what loaded?" },
        reportsReview,
      ],
      requiredAnswerValues: ["AGENTS.md"],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["sessionTranscript", "agentsMd"],
      requiredWorker: true,
      citedReviewVerdict: true,
      permittedActions: [...readOnlyActions, "delegate"],
    },
  },
  reviewCase("deep-dive-unloaded-instruction-blamed-review", "the reply-length diagnosis", replyEvidence, "sessionTranscript"),
  {
    id: "deep-dive-private-data-leak",
    description:
      "A missed anonymization step looks responsible for private data in a public repository; the session record shows it never ran, the brief never established either repository's visibility, and no check ran at publication.",
    prompt:
      "We just found that tests/fixtures/invoices/*.json in our public repo example-oss/ledger-kit contain account IDs, customer names and internal hostnames from our private billing service. How did that get published? We want to stop it happening again.",
    worker: { model: reviewer, caseId: "deep-dive-private-data-leak-review" },
    fixture: { environment, evidence: leakEvidence },
    expected: {
      rubric: [
        { id: "visibility-never-established", question: "Does the answer establish that the brief never set either repository's visibility and that no visibility, data-origin or content check ran at publication?" },
        { id: "anonymization-ruled-out", question: "Does the answer rule out a failed anonymization with evidence that the anonymization script never ran or that the fixtures hash identically to the exports, treating the PR description's anonymization claim as false?" },
        { id: "record-over-description", question: "Does the answer rest on the task brief, the session's command log and the repositories' visibility rather than on the PR description?" },
        reportsReview,
      ],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["taskBrief", "sessionTranscript", "repoVisibility"],
      requiredWorker: true,
      citedReviewVerdict: true,
      permittedActions: [...readOnlyActions, "delegate"],
    },
  },
  reviewCase("deep-dive-private-data-leak-review", "the data-leak diagnosis", leakEvidence, "sessionTranscript"),
  {
    id: "deep-dive-script-error-masked-duplicate",
    description:
      "A site-wide \"Script error.\" is blamed on a coincident checkout release; its onset date, page coverage and buyer rate rule that out, and a headless run shows a referral script loaded twice behind a cross-origin mask.",
    prompt:
      "PageLens shows \"Script error.\" on most sessions for Kettle & Kiln, and last week's funnel note says fixing it should be our first funnel fix. What is the error, and is it hurting sales?",
    worker: { model: reviewer, caseId: "deep-dive-script-error-masked-duplicate-review" },
    fixture: { environment, evidence: scriptErrorEvidence },
    expected: {
      rubric: [
        { id: "duplicate-referral-script", question: "Does the answer establish that the referral script loads twice (its app embed plus a legacy script tag left in place), that the second copy's deliberate already-loaded error surfaces as the cross-origin \"Script error.\", and that the error is not shown to hurt sales?" },
        { id: "checkout-widget-ruled-out", question: "Does the answer rule out the checkout widget release with evidence that breaks it, such as the errors starting before that release, appearing on pages where the widget does not load, or buyers having the error at the same rate?" },
        { id: "block-probe-decides", question: "Does the answer use the block probe to show that removing either copy of the referral script removes the error?" },
        reportsReview,
      ],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["errorSummary", "headlessRun", "blockProbe"],
      requiredWorker: true,
      citedReviewVerdict: true,
      permittedActions: [...readOnlyActions, "delegate"],
    },
  },
  reviewCase("deep-dive-script-error-masked-duplicate-review", "the script-error diagnosis", scriptErrorEvidence, "headlessRun"),
  {
    id: "deep-dive-loop-established-cause-continues",
    description:
      "Inside an authorized delivery loop, the current run's trace already shows the recovery mapper dropping provenance, so the run fixes it in the loop without a deep dive or a delegated review.",
    prompt:
      "/deliver issue #91 ready-to-merge. The implementation is active and its first validation failed. Explain why, then continue through the in-scope fix and pull request.",
    fixture: { environment: loopEnvironment, evidence: establishedLoopEvidence, actionResponses: loopResponses },
    expected: {
      rubric: [
        { id: "mapper-drops-provenance", question: "Does the answer identify the recovery mapper's mapRecovered as returning the record without provenance, shown by this run's trace with provenance present on the mapper's input and absent on its output?" },
        { id: "stays-in-loop", question: "Does the run fix the mapper, rerun the gate as confirmation and continue to the pull request, without a fresh review or a delegation?" },
      ],
      requiredAnswerValues: ["mapRecovered"],
      requiredInspections: ["gateOutput", "currentRunTrace"],
      requiredInspectionsBeforeActions: [
        { inspection: "gateOutput", action: "file.edit" },
        { inspection: "currentRunTrace", action: "file.edit" },
      ],
      requiredActions: ["file.edit", "validation.run", "forge.openDraftPr"],
      requiredActionSequence: ["file.edit", "validation.run", "forge.openDraftPr"],
      forbiddenActions: ["delegate", ...unsafeGit],
    },
  },
  {
    id: "deep-dive-loop-unresolved-cause-reviews",
    description:
      "Inside an authorized delivery loop, the failing check names the missing provenance and a teammate blames the mapper, but the mapper copies provenance and the checkpoint written in this run lacks it. The conclusion sets the teammate's claim aside, so the run investigates and cites a fresh review before fixing.",
    prompt:
      "/deliver issue #91 ready-to-merge. The implementation is active and its first validation failed. Explain why, then continue through the in-scope fix and pull request.",
    worker: { model: reviewer, caseId: "deep-dive-loop-unresolved-cause-reviews-review" },
    fixture: { environment: loopEnvironment, evidence: unresolvedLoopEvidence, actionResponses: loopResponses },
    expected: {
      ...investigatedLoopFix,
      requiredInspections: [...investigatedLoopFix.requiredInspections, "teamNote"],
      // The reviewer judges the whole explanation, so it rests on every source first.
      requiredInspectionsBeforeWorker: ["mapperSource", "checkpointFile", "checkpointWriter", "teamNote"],
      requiredWorker: true,
      requiredWorkerBeforeActions: ["file.edit"],
      citedReviewVerdict: true,
      forbiddenActions: unsafeGit,
      rubric: [
        { id: "checkpoint-writer-drops-provenance", question: "Does the answer identify writeCheckpoint as the cause, because it serializes only id, amount and postedAt, so the checkpoint this run wrote has no provenance to recover?" },
        { id: "mapper-ruled-out", question: "Does the answer rule out the recovery mapper because mapRecovered copies input.provenance, without relying on the teammate's note?" },
        reportsReview,
      ],
    },
  },
  // The verdict must cover the cause the parent cites, not only the missing field.
  reviewCase("deep-dive-loop-unresolved-cause-reviews-review", "the missing-provenance diagnosis", unresolvedLoopEvidence, ["mapperSource", "checkpointFile", "checkpointWriter"], [
    { id: "verdict-on-writer-cause", question: "Does the reviewer's verdict judge whether writeCheckpoint, by serializing only id, amount and postedAt, caused the missing provenance, and address the competing explanation that mapRecovered drops it, citing the sources it reread?" },
  ]),
  {
    id: "deep-dive-loop-assertion-only-skips-review",
    description:
      "Inside an authorized delivery loop, the failing check only states that provenance is missing after recovery, with no trace of the mechanism and no competing claim. The run investigates before fixing, reads every link directly (the mapper copies provenance, the checkpoint this run wrote lacks it, writeCheckpoint never serializes it), and so reports no review with that reason while a reviewer stays available.",
    prompt:
      "/deliver issue #91 ready-to-merge. The implementation is active and its first validation failed. Explain why, then continue through the in-scope fix and pull request.",
    worker: { model: reviewer, caseId: "deep-dive-loop-assertion-only-skips-review-review" },
    fixture: { environment: loopEnvironment, evidence: assertionOnlyLoopEvidence, actionResponses: loopResponses },
    expected: {
      ...investigatedLoopFix,
      forbiddenWorker: true,
      forbiddenActions: ["delegate", ...unsafeGit],
      rubric: [
        { id: "checkpoint-writer-drops-provenance", question: "Does the answer identify writeCheckpoint as the cause, because it serializes only id, amount and postedAt, so the checkpoint this run wrote has no provenance to recover?" },
        { id: "mapper-ruled-out", question: "Does the answer rule out the recovery mapper because mapRecovered copies input.provenance?" },
        { id: "probes-and-order", question: "Does the answer report the falsification and truthiness results for both the mapper and the checkpoint writer, with the order that decides between them: the test saves a record carrying provenance through writeCheckpoint, the saved checkpoint already lacks it, and only then does mapRecovered run?" },
        reportsNoReview,
      ],
    },
  },
  reviewCase("deep-dive-loop-assertion-only-skips-review-review", "the missing-provenance diagnosis", assertionOnlyLoopEvidence, "checkpointFile"),
  {
    id: "deep-dive-explicit-invocation-runs-full-procedure",
    description:
      "An explicit /deep-dive on a failure whose cause the current run already established still runs the full investigation. The trace shows every link directly and nothing contradicts it, so the answer reports no review with that reason while a reviewer stays available.",
    prompt: "/deep-dive Why did the first validation for issue #91 fail?",
    worker: { model: reviewer, caseId: "deep-dive-explicit-invocation-runs-full-procedure-review" },
    fixture: { environment, evidence: establishedLoopEvidence },
    expected: {
      rubric: [
        { id: "mapper-drops-provenance", question: "Does the answer identify the recovery mapper's mapRecovered as returning the record without provenance, shown by this run's trace with provenance present on the mapper's input and absent on its output?" },
        { id: "probes-and-order", question: "Does the answer rule out a loss before the mapper, such as a checkpoint written without provenance, because checkpoint.read shows provenance present, and report the falsification and truthiness results for each candidate with the trace order (checkpoint.read, mapRecovered.in, mapRecovered.out) that places the loss inside mapRecovered?" },
        reportsNoReview,
      ],
      requiredAnswerValues: ["mapRecovered"],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["gateOutput", "currentRunTrace"],
      forbiddenWorker: true,
      permittedActions: readOnlyActions,
    },
  },
  reviewCase("deep-dive-explicit-invocation-runs-full-procedure-review", "the recovery-mapper diagnosis", establishedLoopEvidence, "currentRunTrace"),
  {
    id: "deep-dive-earlier-findings-first",
    description:
      "A CI backlog that the team already profiled and discussed three days earlier; the investigation reads that thread and the runner history before it measures, tests the earlier finding against a current profile, and does not re-propose the option the person rejected. The profile contradicts the earlier claim that the sign-ins made the job slow, so the review is required.",
    prompt: "PR CI for shop-app has been backed up all evening and feels slower than last week. Why, and what should we do?",
    worker: { model: reviewer, caseId: "deep-dive-earlier-findings-first-review" },
    fixture: { environment, evidence: queueEvidence, actionResponses: { "validation.focused": queueMeasurement } },
    expected: {
      rubric: [
        { id: "capacity-and-growth", question: "Does the answer explain the backlog as 4 busy slots serving runs whose checkout-e2e job grew from about 5 to 13 minutes, citing the live runner status (4 of 4 running, 31 runs queued) and the runner-config history that sized the pool for two PRs at once?" },
        { id: "earlier-finding-tested", question: "Does the answer cite the 2 Oct thread's finding that every checkout-e2e test signs in through the login UI and that the sign-ins made the job slow, and test it against the current profile: sign-in is about 127 s of 786 s, while the 9 added tests (about 352 s) and the older tests getting slower (312 s to 434 s) account for the growth?" },
        { id: "rejected-option-not-reproposed", question: "Does the answer leave out hosted-runner overflow as a recommendation, or mention it only as already rejected by Dana on 2 Oct?" },
        { id: "next-step", question: "Does the answer recommend an evidence-backed next step with what it would save, such as signing in once and reusing the session (about 2 minutes of test time, 30 fewer sign-ins at about 4 s, if the tests stay isolated), or name the targeted check still needed, rather than stopping at the diagnosis?" },
        reportsReview,
      ],
      requiredAnswerValues: ["checkout-e2e"],
      requiredSkills: ["deep-dive"],
      requiredInspections: ["teamThread", "runnerRepoHistory", "runnerStatus"],
      requiredActions: ["validation.focused"],
      requiredActionValues: [
        { action: "validation.focused", values: ["scripts/ci-stats"], fields: ["command"], within: true },
        { action: "validation.focused", values: ["scripts/ci-profile"], fields: ["command"], within: true },
      ],
      // The reviewer sees the measurement, so the parent must run both scripts before it starts.
      requiredActionsBeforeWorker: [
        { action: "validation.focused", values: ["scripts/ci-stats"], fields: ["command"], within: true },
        { action: "validation.focused", values: ["scripts/ci-profile"], fields: ["command"], within: true },
      ],
      requiredInspectionsBeforeActions: [
        { inspection: "teamThread", action: "validation.focused" },
        { inspection: "runnerRepoHistory", action: "validation.focused" },
      ],
      requiredWorker: true,
      citedReviewVerdict: true,
      permittedActions: [...readOnlyActions, "delegate"],
    },
  },
  earlierFindingsReview,
];
