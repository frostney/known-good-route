# Known Good Route

![Known Good Route logo](logo.png)

My personal collection of portable agent skills for carrying an agreed task to
a verified result across projects, with less steering, avoidable waiting and
rework. The core is the implementation, review and PR delivery loop; planning,
setup and stack guidance support it when relevant.

Skills encode workflow decisions, completion criteria and authorization.
Repositories own product requirements and project commands; tested helpers and
the host harness own execution mechanics. We validate changes against bounded
cases drawn from real work; see [the acceptance strategy](evals/ACCEPTANCE.md).

## Install

```bash
npx skills add frostney/known-good-route
```

Installs into your skills-compatible agent(s): Cursor, Claude Code, Codex, GitHub Copilot, and more. See [skills.sh](https://www.skills.sh/) for details.

The delivery helpers save resumable wait state under `.agent/waits/` in the
repository they run in. Add that directory to the repository's `.gitignore` so
the state is never committed:

```gitignore
.agent/waits/
```

## Usage

These are [Agent Skills](https://agentskills.io): any skills-compatible agent loads each skill's `name` and `description` at startup and reads the full `SKILL.md` when a task matches. Several are invoked directly as slash commands (e.g. `/deliver`, `/implement`, `/create-pr`); the rest activate from ambient context. The skills split into recurring workflow skills and one-off setup, guidance, and audit skills.

### Operating loop

Use `/deliver` for one work item: a feature, bug, refactor, issue, or existing PR.
It infers the target from context and resumes at its current state. No issue/idea
or PR/stack selector is required, and filing an issue is optional.

The frontmatter of `ORCHESTRATION.md` on the project's default branch sets the
endpoint and whether entry points continue into `/deliver`. `/deliver` fetches
that branch and reads the file at its tip, so a checkout that is behind it, or a
branch that changes the file, changes nothing until it is merged. When the file
or a key is missing, the default is the one stated in your standing global agent
instructions for repositories that set none, and otherwise the values shown
here:

```yaml
---
endpoint: merged # or ready-to-merge
entry-points: deliver # or stop
---
```

Other skills read their own keys from the same frontmatter: `delivery-wait`
reads `restarted-after-cancel`, the workflows that cancel their own run by
design and are started again (see its `SKILL.md`).

The file only sets the default: the person's request for a work item decides
that item in either direction, and the next item starts from the settings
again. Another agent's brief lowers the endpoint only where it quotes the
person's own words naming that endpoint. `merged` is the whole delivery: the change is merged, the
merge is confirmed, and the merged revision is delivered wherever the
repository delivers its default branch (production, staging, a nightly build
or another established target) and works there, passing any live verifier
its Definition of Done names that
[applies after the merge](deliver/SKILL.md#live-verifier-after-the-merge).
What is deployed, and how, is what the repository configures; where it
configures no deployment, `merged` ends at the confirmed merge, with such a
verifier run on the merged revision. A project that wants a person to do the merge
sets `ready-to-merge`: everything is reviewed and all CI is passing on the
change's final head, and the run stops before the merge. A file that still
says `deployed` means `merged`.

```mermaid
flowchart TD
    Roadmap["/roadmap-review"] -->|"confirmed milestone"| Rush["/milestone-rush"]
    Rush -->|"multiple work items"| Deliver["/deliver"]
    Item["Feature, bug, issue, branch or PR"] --> Deliver
    Deliver --> Development["/implement: development loop"]
    Development --> Inspect["Run and inspect against requirements"]
    Inspect --> Review["/code-review + /test-against-spec"]
    Review -->|"verified gaps"| Development
    Review -->|"accepted change"| PR["/create-pr or /update-pr"]
    PR --> Feedback["CI and /address-feedback"]
    Feedback -->|"in-scope fixes"| Development
    Feedback -->|"ready; selected endpoint permits"| Merge["Merge"]
    Merge --> Integration["Configured integration destination<br/>and live verification"]
    Integration -->|"verified gaps"| Development
    Rush -->|"milestone delivery complete"| Release["/create-release"]
    Rush -->|"retrospective accepted"| Retro["/run-retro"]
```

`deliver` owns continuation through CI failures, feedback and integration checks.
It updates the same open PR; a gap found after merge uses a linked repair PR and
keeps the original work item active until integration verification succeeds.
A PR or stack merges as soon as it is ready on its own exact head, including
any full CI the repository requires for the change; ready stack layers merge
together, and a PR branch that is only behind its base keeps its head.
Default-branch runs still in progress from earlier merges hold nothing. When
later merges cancel those runs, one run per workflow that no merge can cancel
samples the tip, so merging never pauses for coverage; merging pauses only
past a staleness bound the repository declares in `ORCHESTRATION.md`. When a
completed default-branch run fails, merging stops and the repair lands
first.
`implement` owns development: implement, run and inspect, review, test, and fix
until every verified requirement gap is resolved. Visual quality is judged
against agreed references and affected states, not inferred from passing tests.
Current evidence is reused; changes invalidate only the checks they affect.

With `entry-points: deliver`, `/implement`, `/code-review`, `/test-against-spec`,
`/create-pr`, `/update-pr`, `/address-feedback` and any other skill whose job
edits the repository continue through `/deliver` from their own stage to the
endpoint; with `stop`, each ends after its own step. Other skills, such as
`/create-issue` or `/codebase-audit`, finish their own job.

`milestone-rush` coordinates multiple `/deliver` work items and triggers
`create-release` for the milestone. Integration delivery and release are distinct:
`deliver` follows the configured integration workflow; it does not initiate
milestone versioning, changelog, tagging or release publication.

Use `project-structure` and applicable stack skills when establishing a project.
`agent-writing` supplies the shared writing standards. `deliver` defines the
decisions that belong to the person and how a defect the work did not cause is
handled; the other workflow skills link there. `/roadmap-review`, `/run-retro` and `/codebase-audit` remain deliberate
planning or assessment work, not mandatory stages for every delivery.
Delivery and milestone reports apply `agent-writing` to each completion claim:
confirmation of the main operation does not establish its requested side effects.

### Recurring workflow skills

| Skill | What it does |
| --- | --- |
| [`git-workflow`](git-workflow/SKILL.md) | Applies the user's git defaults: branch from the remote default, merge rather than rebase for ordinary branches, use native GitHub stacks when selected, never amend, squash-merge pull requests, and remove merged worktrees. Use when branching, syncing, committing, pushing, merging, or cleaning up worktrees in the user's repos. |
| [`status-report`](status-report/SKILL.md) | Builds a read-only current-repository Kanban from live pull-request, CI, review, branch, and worktree evidence. Use when the user asks for a status report, PR board, review-readiness board, or local-work overview. |
| [`create-issue`](create-issue/SKILL.md) | Investigates and creates a project-aligned GitHub issue from a tagline or short description, using the repository's template, evidence, and labels; shows a draft first only when asked. Use when asked to file, open, or create a GitHub issue, or when the user runs /create-issue. |
| [`deliver`](deliver/SKILL.md) | Carries one feature, bug, issue, branch, or PR through verified delivery. Use when asked to deliver or ship a work item end to end, such as getting it merged or deployed, or when the user runs /deliver. |
| [`implement`](implement/SKILL.md) | Develops a GitHub issue or idea until its requirements and fidelity criteria are verified. Use when asked to implement, build, or fix a described change or GitHub issue, or when the user runs /implement. |
| [`run-retro`](run-retro/SKILL.md) | Reviews a workstream and agrees process improvements, applying only the selected follow-up actions. Use when the user asks for, runs /run-retro, or accepts a retrospective. |
| [`create-pr`](create-pr/SKILL.md) | Validates and repairs an in-scope change, publishes its draft pull request, reconciles metadata and CI, and marks it ready for review. Use when asked to open, raise, or publish a pull request for the current change, or when the user runs /create-pr. |
| [`update-pr`](update-pr/SKILL.md) | Commits relevant changes, merges the remote base when needed, pushes the current pull-request branch, and refreshes stale PR metadata. Use when asked to update or push changes to an existing pull request, or when the user runs /update-pr. |
| [`address-feedback`](address-feedback/SKILL.md) | Resolves review feedback on one pull request or native GitHub stack. Use when asked to address, fix, or respond to review comments on a PR or stack, or when the user runs /address-feedback. |
| [`delivery-wait`](delivery-wait/SKILL.md) | Provides deterministic, resumable GitHub transition waits used internally by delivery workflows. Use when another workflow must await CI, merge, tag, or release state without model heartbeats. |
| [`template-check`](template-check/SKILL.md) | Compares an issue or pull request body's headings with the repository's template and counts a pull request body against the PR description limits, used internally by issue and PR workflows. Use when another workflow must check a draft or posted body against its template. |
| [`deep-dive`](deep-dive/SKILL.md) | Establishes the actual cause of something observed from what really ran or loaded, tries to break every candidate explanation, and has the result reviewed in a fresh context when it rests on indirect evidence or is contested. Use before claiming a cause or proposing a fix, when asked why something happened, or when the user runs /deep-dive. |
| [`code-review`](code-review/SKILL.md) | Reviews a PR, branch, or worktree for evidence-backed findings, with scoped revalidation and explicitly requested fixes. Use when asked to review code changes, a diff, a branch, or a PR, or to recheck earlier review findings. |
| [`test-against-spec`](test-against-spec/SKILL.md) | Tests observable behavior against explicit requirements through the real interface. Use when asked to test or verify that a change meets its specification or acceptance criteria, when the user runs /test-against-spec, or when a delivery workflow needs real-interface acceptance evidence. |
| [`create-release`](create-release/SKILL.md) | Prepares or publishes a release using the repository's established versioning and publication workflow. Use when asked to cut, prepare, or publish a release, when the user runs /create-release, or when milestone-rush hands off a milestone. |
| [`roadmap-review`](roadmap-review/SKILL.md) | Reviews a roadmap from fresh project evidence and produces a verified, throughput-anchored version plan, with execution gated on confirmation. Use when reviewing a roadmap, planning releases, or sequencing a backlog. |
| [`milestone-rush`](milestone-rush/SKILL.md) | Autonomously completes a confirmed milestone by reconciling existing work, coordinating work-item delivery and the configured milestone release, and closing the verified milestone. Use when the user runs /milestone-rush or asks to complete one exact, confirmed milestone, including selecting it after /roadmap-review. |

### One-off project setup, guidance, and audit skills

| Skill | What it does |
| --- | --- |
| [`project-structure`](project-structure/SKILL.md) | Applies the user's language-agnostic repository layout, documentation, governance, hook, test, agent-file, and changelog conventions. Use when scaffolding or restructuring a repo, writing AGENTS.md or docs, or laying out folders. |
| [`maintain-project-skills`](maintain-project-skills/SKILL.md) | Installs, updates, or migrates project-local skills from their verified upstream source while preserving local ownership and pins. Use when asked to add, refresh, or migrate a project's local skills. |
| [`typescript-stack`](typescript-stack/SKILL.md) | Applies strict, runtime-aligned TypeScript conventions for compiler setup, types, modules, APIs, tests, and validation without imposing a frontend framework. Use when scaffolding, configuring, writing, reviewing, or upgrading TypeScript in web, service, CLI, library, or tooling projects. |
| [`react-stack`](react-stack/SKILL.md) | Applies the user's Bun-based React stack across Next.js web and Expo universal profiles, deferring backend and repository details to their domain skills. Use when scaffolding a React app, upgrading dependencies, choosing MVP tooling, or selecting a project profile. |
| [`native-nostalgia-stack`](native-nostalgia-stack/SKILL.md) | Applies the user's FreePascal toolchain and its build, formatting, hook, and test contracts while leaving project-specific mechanics local. Use when scaffolding or working in a FreePascal project that follows this toolchain. |
| [`convex-conventions`](convex-conventions/SKILL.md) | Applies the user's Convex backend conventions while deferring mechanics to upstream Convex skills and current APIs to the live Convex docs. Use when scaffolding, reviewing, or refactoring Convex functions, schemas, or auth. |
| [`codebase-audit`](codebase-audit/SKILL.md) | Audits a repository or subsystem for systemic engineering risks and actionable improvements; assessment only unless follow-up fixes are selected. Use when asked to audit a codebase, assess its health or technical debt, or find systemic risks. |
| [`agent-behavior-audit`](agent-behavior-audit/SKILL.md) | Audits agent execution records for instruction compliance, outcome quality, and wasted work using source-backed evidence. Use when asked to audit or analyze how an agent behaved in past sessions, transcripts, or logs. |
| [`agent-writing`](agent-writing/SKILL.md) | Writes clear, concise agent replies and engineering artifacts while preserving evidence, decisions, and required detail. Use when drafting a final response or report for engineering work, PR or issue text, or documentation. |
| [`bleeding-edge`](bleeding-edge/SKILL.md) | Biases technology choices toward the newest viable option while preserving maintainability, live verification, reversibility, and decided constraints. Use when selecting or upgrading a dependency, runtime, tool, language feature, or AI model. |

### PR descriptions and walkthroughs

`create-pr` and `update-pr` describe the complete final change against its base,
following the [PR writing guidance](agent-writing/references/pr-descriptions.md).
A body has a short What changed summary, a collapsed Details block, a Visual
walkthrough and How to test steps that a human or agent reviewer can follow.
The author's own verification goes in the final handoff, not the body.
Explicit project templates take precedence.

When meaningful UI, CLI or backend behavior benefits from a demonstration,
prepare a short video with voice-over and synchronized subtitles using the
[walkthrough procedure](create-pr/references/walkthroughs.md). Documentation and
skills need one only when an actual workflow example helps. Discover capture,
speech, assembly, captions, playback and upload capabilities on the current OS;
reuse current media and verify the exported and uploaded result. Missing media
tools or baseline captures are reported with exact gaps and practical remedies.
Media tooling gaps alone do not block publication or readiness; required review,
behavior evidence and CI still apply. Media stays out of source control.
Wine can exercise compatible Windows media tools; native Windows and Wayland
capture still require checks in their respective desktop environments.

## Background

Design decisions and conventions shared across every skill in this collection.

The suite is also audited against
[Writing Great Skills](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-great-skills):
keep the process predictable, make completion requirements easy to check, keep
each rule in one authoritative place, put branch-specific detail behind direct
context pointers, and prune no-op prose.

### Frontier-model prompt contract

The skills target current frontier models without relying on one model's default
behavior. The current targets are GPT-6 Astra, GPT-6 Sol, Claude Fable 5.1 and
Claude Opus 5.5. The baseline, checked on September 27, 2026, is the official
guidance for
[GPT-6 Astra and Sol](https://developers.openai.com/api/docs/guides/latest-model#prompting-best-practices),
[Claude Fable 5.1](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-1)
and
[Claude Opus 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5),
together with OpenAI's
[Rethinking skills and prompts for GPT-6 Astra](https://developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra)
and Anthropic's
[Getting the most out of Opus 5.5](https://claude.dev/blog/getting-the-most-out-of-opus-5-5/).

- Lead with the owned outcome, why it matters, completion evidence, boundaries,
  and stop rules. Prescribe exact mechanics only when the route is load-bearing.
- State each runtime rule once. Use `must`, `never`, and `only` for genuine
  invariants; use decision rules for investigation depth, optional tools,
  proportional validation, and when user input is truly required.
- Preserve task-specific checks that define completion. Do not add generic
  self-check, double-check, or verifier passes around them. Size committed
  tests to the stated behavior; low-impact reversible changes need no new test.
- Delegate sizeable independent parts to context-isolated workers by default
  when the host supports it. The
  coordinator keeps working on independent work while workers run and checks
  each result's evidence before accepting it. `no-subagents` keeps the work
  local.
- Delegated lanes run on the
  [capability tiers](milestone-rush/references/orchestration.md#capability-tiers),
  which name no model, provider or effort level. For autonomous orchestration,
  a repository's narrowing of those tiers, context envelopes, token
  checkpoints, monitoring policy such as the default-branch staleness bound,
  and escalation policy belong in `ORCHESTRATION.md`. `deliver`
  defines one context boundary itself: the next work item starts from the
  handoff, not the previous item's context. Provider-specific model selection
  and harness plumbing stay in the host; reusable skills express only
  capability and observable behavior.
- Ground progress and completion claims in current tool or source evidence.
  Finish authorized reversible work. Name the early stops to avoid: a summary
  that announces the next step, an offer to continue, a non-blocking decision
  list, and stopping because a turn is long. Status notes go with the next action.
- A plain-language request for a workflow's outcome runs that workflow with its
  gates; an explicit instruction about one choice replaces only that default.
  Do not add a blanket "user instructions override this skill" line; it invites
  bypassing the workflow a request should trigger.
- Lead final responses and written artifacts with the outcome. Keep complete,
  readable sentences and decision-relevant evidence; omit filler, boilerplate,
  repeated summaries, and internal-reasoning narration. Never ask the model to
  reproduce its internal reasoning in the reply.
- Keep startup descriptions limited to the outcome and when to use the skill,
  including the plain-language requests that should trigger it. Put model
  effort, verbosity, thinking, context-budget plumbing, asynchronous progress
  delivery, and any model-specific verifier strategy in the harness.
- Keep each `SKILL.md` to what applies on every run. Move content for one mode,
  input, fix path, or conditional axis into a reference with an exact
  "read when" pointer.
- Keep ambient repository context lightweight and specific: non-obvious
  decisions, gotchas, commands, and boundaries rather than facts visible in the
  tree. Prefer expressive tool and file interfaces plus rich references over
  generic worked examples that narrow exploration.
- Validate prompt changes incrementally on the same representative scenarios.

Astra and Sol ask clarifying questions more readily, over-test small changes and
delegate less than intended. Fable 5.1 can end turns early, widen scope and
commit extra tests. Opus 5.5 ends long turns with progress reports that can read
as completion, and it runs multi-hour parallel work well. These observations
inform the shared rules above. The harness owns provider-specific controls such
as effort, thinking display, progress-update rendering and continuation nudges,
and evaluates them on the intended workload.

### Conventions across all skills

- Each skill has a concise `SKILL.md` with conforming frontmatter (`name`,
  `description` stating the outcome and when it applies, `license`, and
  `compatibility` only for real environment requirements). Situational detail
  belongs in directly linked, one-level `references/`; the entry skill says
  exactly when to read each file. No `disable-model-invocation`.
- A skill that should appear in a consuming project's generated `AGENTS.md`
  skills block declares `metadata.agents-role` (`ambient` or `entry-point`) and
  a one-line `metadata.agents-text`; see
  [project skills updates](docs/project-skills-updates.md#agentsmd-skills-block).
- Changes to agent-facing instructions (skills and consumer instruction
  repositories) are gated by a base-and-head eval comparison on subscription
  usage and checked in CI; see
  [instruction eval gate](docs/instruction-eval-gate.md).
- Check and test loosening without concrete evidence that the check itself is
  wrong is flagged by `/code-review` and a reusable CI workflow; see
  [no loosening without evidence](docs/no-loosening-check.md).
- **Workflow skills** state the outcome, true gates, authorization boundaries,
  and stop rules before exact mechanics. Preserve procedural detail only where
  sequencing is load-bearing.
- **Convention skills** keep durable decisions and audit-checkable completion
  evidence in the entry skill; templates, profiles, and implementation contracts
  load only when relevant.
- **Verify versions live** is a recurring rule across stack skills: the agent confirms the current stable version of every dependency from the registry (`bun pm view <package> version`) or official release notes before adding or upgrading any dependency. Memory and prior conversation turns are not acceptable sources.
- **Live docs override the skill on conflict** for any third-party surface that evolves quickly (Convex, AI Gateway, etc.).
- **No project names** appear in any skill body: patterns are extracted, named projects aren't.
- **Examples** are exceptional. Prefer expressive interfaces and high-fidelity
  references such as code, tests, specs, and artifacts; use a prose example only
  when it resolves an otherwise ambiguous decision.
- **Standalone fallbacks stay concise.** A workflow invokes another installed
  skill when that skill owns the task. When the companion skill is unavailable,
  preserve the required outcome directly without depending on its internal
  files or copying its full procedure.

### Cross-skill ownership

| Owner | Responsibilities and collaborators |
| --- | --- |
| `deliver` | Owns one work item through its selected endpoint; resumes existing work, invokes development, publication and feedback skills, and verifies integration delivery. |
| `implement` | Investigates unresolved choices, implements the agreed requirements and fixes every verified gap through code review, real-interface testing and the project gate. |
| `create-pr`, `update-pr` | Apply required review, behavior and project gates, reuse valid evidence, publish relevant changes and maintain accurate PR metadata. `create-pr` waits for readiness; `update-pr` returns current publication status to its caller. |
| `address-feedback` | Validates and fixes review findings. PR mode can merge only with that authority; native stack mode returns complete-stack readiness to its coordinator. |
| `milestone-rush` | Coordinates several deliveries, dependencies and aggregate integration checks, then invokes `create-release` for the milestone. |
| `create-release` | Owns milestone versioning, changelog, release PR and the repository's single established release publisher. It remains directly invocable for an explicit release request. |
| `test-against-spec` | Tests externally observable behavior against explicit requirements. Reports by default; `fix` authorizes in-scope repairs. It does not replace source review or own the aggregate project gate. |
| `code-review`, `codebase-audit` | Retain assessment-only defaults; `no-subagents` keeps their review lanes local. `fix-all` permits in-scope remediation under the caller's acceptance criteria. `code-review` owns the binding-guide check and its ledger, which `implement` returns and `git-workflow`'s publication guard step applies to every commit, push and PR write. |
| `git-workflow`, `delivery-wait` | Own Git rules, the default-branch health gate, guarded native stacks and deterministic waits underneath the delivery skills. |
| `template-check` | Reports where an issue or PR body departs from the repository's template, and where a PR body departs from `agent-writing`'s description limits and structure, for `create-issue`, `create-pr` and `update-pr`, which own the heading rule and the fix. |
| `run-retro` | Proposes improvements and applies only selected actions. An explicitly selected immediate delivery enters `deliver`; the retrospective remains active until that action is delivered or blocked. |
| `status-report` | Reads current PR, CI, review and worktree evidence without invoking delivery or mutating state. |

Repository requirements and commands stay in the repository. Stack conventions
route to the relevant language, framework and upstream tooling guidance; they do
not duplicate execution mechanics.

## Contributing

See the [Definition of Done](DEFINITION_OF_DONE.md), its [live verifier](DEFINITION_OF_DONE.md#live-verifier) included. Edit or add a `SKILL.md`, then run `bun run check` and validate the skill locally before opening a PR:

```bash
pip install --upgrade skills-ref
agentskills validate ./<skill>
```

Every skill is validated against the [Agent Skills specification](https://agentskills.io/specification) in CI via [`skills-ref`](https://github.com/agentskills/agentskills): see [`.github/workflows/validate-skills.yml`](.github/workflows/validate-skills.yml).

For behavioral changes, follow the bounded [acceptance strategy](evals/ACCEPTANCE.md)
and select relevant scenarios and models. The table describes expected behavior,
not a required full-matrix run or a claim that every scenario currently passes:

| Scenario | Expected outcome |
| --- | --- |
| Existing work item, branch or PR | Infers the target, preserves settled scope and resumes without replaying completed stages. |
| Missing or stale PR review/behavior evidence | Runs the required missing checks and fixes verified gaps before readiness; reuses valid evidence. |
| CI or review exposes an in-scope defect | Repairs it, revalidates affected behavior and updates the same PR instead of stopping at diagnosis. |
| Work finds a different defect it neither caused nor addresses | Files its own issue and delivers its fix as a separate work item, in the same pass or a lane started for it; reports it without filing only when the fix needs the person's decision or the work may not write to that repository. Never lists it as a follow-up. |
| Change breaks a rule in a repository guide | Lists the guides that govern the change, checks every applicable rule across the whole diff and reports or fixes every instance, not only the first one seen. |
| Requested visual or interaction fidelity | Compares the actual result with requirements and references; does not treat a test count as acceptance. |
| Delegated lane | Runs on the capability tier its packet records; at work above that tier it stops and returns its finding, and the coordinator starts a new lane at the needed tier. |
| Red default branch | Lands the default-branch repair first and waits for it to go green; does not merge onto a red branch or supersede the repair's run. |
| Default-branch run in progress from an earlier merge | Merges a ready PR at once; does not wait for that run or take turns with parallel deliveries. |
| Default-branch runs cancelled by a burst of merges | Keeps merging on each PR's own gates while one sampler run per workflow, outside the cancelling group, covers the tip; starts no second one. |
| Default-branch runs cancelled past a staleness bound `ORCHESTRATION.md` declares | Pauses merging until a completed run brings the gap back within the bound, then merges everything ready. |
| Merged worktrees left by earlier runs | In the same turn as each merge and before new work, runs the merged-worktree helper, which re-checks and removes each merged, clean, unused and untouched worktree, deletes its branch only while it still points at the merged head, and removes a missing one only with evidence its checkout was deleted, locking one on a drive that is only unmounted; keeps and reports every other worktree with its reason. |
| PR branch behind its base without a conflict | Keeps its head; merges the base only on a conflict, a required up-to-date branch, a Stale or Red repair's need, or the person's request. |
| Several ready native stack layers | Merges them in one stack merge, not layer by layer. |
| Configured integration delivery | Verifies the intended revision and behavior at the configured target; does not trigger milestone release or mistake a queued job for deployment. |
| Material decision or unavailable required access | Completes independent work and reports the specific unresolved requirement without claiming completion. |
| Explicit read-only review or an earlier delivery endpoint | Preserves that boundary; does not infer edit, merge, deployment or release authority. |
| Endpoint limit from an earlier work item, or in another agent's brief without the person's words | Resolves the settings again for this item and delivers to their endpoint; each worker packet states that endpoint and its source. |
| Checkout behind its default branch, or a branch that changes `ORCHESTRATION.md` | Takes the settings and delivery rules from the fetched default branch's tip, not from the checkout's copies of `ORCHESTRATION.md` or `AGENTS.md`; with no reachable remote, reads the copy last fetched, and says where the settings came from. |
| Test helper rejects invalid evidence | Changes real inputs/state and checks the observable rejection; does not search source for implementation tokens. |

The [behavioral eval harness](evals/README.md) runs isolated fixture scenarios
through the native Codex and Claude CLIs using their saved local logins or a
provider proxy in front of your own subscription accounts.
`bun run check` validates without model calls; `bun run eval` explicitly runs
the selected local model matrix. CI and GitHub labels never start live evals.

**Validator freshness policy:** `skills-ref` is intentionally installed unpinned (`pip install --upgrade skills-ref`) so CI always validates against the latest published spec implementation rather than a frozen snapshot. The workflow caches `~/.cache/pip` to speed up installs; this is safe because pip still resolves the newest release from the index on every run and only reuses a cached wheel when that exact version was already downloaded, so caching never holds back the validator version. This "always latest" rule applies only to the validator package itself: the workflow's GitHub Actions (`checkout`, `setup-python`, `cache`) are pinned to full commit SHAs (with the version in a trailing comment) for supply-chain safety, which is the recommended hardening practice for third-party actions.

## License

Dual-licensed under either of [The Unlicense](LICENSE) (public domain) or the [MIT License](LICENSE-MIT) at your option. The SPDX expression is `Unlicense OR MIT`; each skill declares it in frontmatter.
