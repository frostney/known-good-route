# Reusable project Agent Skills updates

The `update-project-skills.yml` reusable workflow refreshes one project-owned
`.agents/skills` inventory, regenerates the skills block in that project's
`AGENTS.md`, and opens or updates a draft pull request. It never
installs Known Good Route globally, changes the caller's inventory membership,
marks a pull request ready, or merges it.

## Configure a caller

The [portable maintenance runbook](../maintain-project-skills/references/project-skills-runbook.md)
is the single reference for caller examples, inputs, permissions, immutable
pins, and failure handling. It ships with the `maintain-project-skills` skill so
consumer installations retain the complete instructions.

## Runtime and safety model

The called workflow loads its composite helper with GitHub's
[`$/` self repository reference](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#example-using-an-action-in-the-same-repository-as-the-workflow-at-the-running-commit-recommended).
GitHub resolves that helper from the same immutable revision as the reusable workflow, outside the caller checkout. The caller
therefore does not need a copied helper or a global KGR installation, and helper
files cannot appear in its diff.

The read-only refresh job:

1. Requires a clean checkout and a canonical, non-symlinked skills root.
2. Verifies that every lock entry has its `.agents/skills/<name>` directory,
   a safe source path, and an exact content hash. A directory the lock does not
   list is project-authored: the workflow keeps it and never refreshes it.
3. Runs `skills update --project --yes` (and any narrow `find-skills` repair)
   inside an isolated temporary workspace containing only `skills-lock.json`
   and `.agents/skills`, with fresh `HOME`/`XDG_CONFIG_HOME`/`CODEX_HOME`
   directories, agent-detection environment variables cleared, and npm/git/gh
   config forwarded. It copies `.agents/skills` and `skills-lock.json` back
   into the configured project root only after the CLI exits 0 cleanly, leaving
   existing `.claude/skills` symlinks pointing at `.agents/skills/<name>` intact.
4. Rejects stray paths written inside the isolated workspace outside
   `.agents/skills` and `skills-lock.json`, inventory additions, deletions,
   renames, same-name source identity changes, degraded upstream-deletion
   checks, blocked sources, hash mismatches, changes to project-authored
   skills, and changes outside `.agents/skills` plus `skills-lock.json`.
5. Writes the `AGENTS.md` skills block from the refreshed inventory, changing
   only the text between its markers (see below).
6. Creates a binary Git patch through an alternate index, so new untracked
   generated files are included without staging the caller checkout.
7. Uploads the patch, exact base SHA, and Git tree ID as a one-day artifact.

The separately permissioned publish job downloads that artifact, checks out the
exact base SHA, applies the patch, rejects changes outside the configured scope
or inside a project-authored skill, rejects an `AGENTS.md` that differs from
the block regenerated over the base file, and checks the resulting Git tree ID. This
covers file contents, paths, modes, and the lockfile without maintaining a
second hashing format.

For an existing draft the publisher checks that the automation account is
both author and committer and that changes stay in the generated paths. It stops
on manual commits, including edits inside a generated skill. When the base
has moved, the publisher records both the old draft and the refresh base as
parents. It uses the verified tree for the result, so project-authored
skills and hand-written `AGENTS.md` text match the base. An intervening
refresh on the default branch can no longer leave conflicting copies of the
same skill on both sides. The push is a fast-forward.

A new commit returns a ready PR to draft. An unchanged rerun reuses the
existing commit and leaves its review state alone. The job checks GitHub's
mergeability for the published head and writes the result to the job
summary. A conflict, a persistent head mismatch or an unknown result
fails publication. The workflow never merges the PR.

The publish job declares `actions: read` as its explicit
artifact-read capability. The default same-run artifact transport also uses
runtime-scoped credentials; upload therefore does not require `actions: write`,
and the refresh job remains `contents: read` only.

## Checks on the pull request

GitHub holds the `pull_request` runs of a push or pull request made with a
workflow's `GITHUB_TOKEN` as `action_required`, so a required check on the
refresh pull request would not report until someone approved them. A caller
that passes a GitHub App's ID as `app-id` and its private key as the
`app-private-key` secret avoids that: the publish job then creates an
installation token for the App, limited to `contents: write` and
`pull-requests: write` on the calling repository, and pushes, opens and edits
the pull request with it, so its runs start as they do for a person's push.
The App must be installed on the repository with those two permissions. Only
the publish job sees the key; the refresh and report jobs keep the workflow's
own token. Giving one of the two without the other fails the publish job.

A caller that passes neither keeps the workflow's own token, and the publish
job warns that the pull request's runs will be held. They then start only once
someone approves them: **Approve workflows to run** in the merge box, or
`gh api -X POST repos/<owner>/<repo>/actions/runs/<run id>/approve`. A
`workflow_dispatch` run does not stand in: GitHub evaluates the checks of
workflow jobs for a pull request only when the run came from `push`,
`pull_request` and a few other events, so a dispatched run's checks show on the
head commit but leave a required check "expected" ([GitHub's required-checks
troubleshooting](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#checks-from-some-workflow-jobs-are-not-evaluated)).

## A blocked run

A refresh that stops, such as when upstream deleted a skill the project locks,
or a publish that fails, ends red. The `report` job, the only one
with `issues: write`, then opens one issue in the consumer titled
`Project Agent Skills refresh is blocked (<pr-branch>)`. It holds the failing
job's message, the run link and the fix, and a later run that finishes closes
it. A failing job writes its message to the job environment, which a composite
action's failure does not hide, and the next step turns it into a job output.

When the refresh finds no changes on the default branch, publication is
skipped. The report job uses `pull-requests: read` to check for an older
pull request on the refresh branch. If one is still open, the run fails
and records its URL, head and mergeability. Review any changes worth
keeping before closing that obsolete pull request. The workflow never
closes or edits it on this path.

When a repository disables issues, an ordinary refresh or publish failure
still marks the run red. The report job logs that it cannot open or close
an issue and leaves the outcome alone. An obsolete pull request is a
failure of the report job itself, even when issues are disabled. Its
details remain in the job summary.

## AGENTS.md skills block

A skill opts into the block by declaring two string entries under its
frontmatter `metadata`, which `agentskills validate` accepts:

```yaml
metadata:
  agents-role: entry-point
  agents-text: Carry one work item to its verified delivery endpoint.
```

`agents-role` is `ambient` (always applies) or `entry-point` (a command to
start from); `agents-text` is one short line. The generator reads every
`.agents/skills/<name>/SKILL.md` installed at the project root, whatever its
source, and lists `Always apply` lines for ambient skills before
`Start with /<name>` lines for entry points, each sorted by name. Skills
without `agents-role` do not appear. A declaration with an unknown role, no
text, or a multi-line value fails the run.

One line above the skills states the project's delivery settings, read from the
frontmatter of the `ORCHESTRATION.md` beside `AGENTS.md` in the checkout being
updated, by `readDeliverySettings` in `deliver/scripts/delivery-settings.mjs`,
or the defaults when it is absent. The block is committed with that file, so it
reads the working tree rather than the remote default branch. When
a setting is defaulted, the line adds that the default the person states in
their standing global agent instructions takes precedence. An unknown setting
fails the run, and a changed setting makes the block stale.

The block sits between `<!-- known-good-route:agents:begin -->` and
`<!-- known-good-route:agents:end -->`, each on its own line and at most once.
Text outside the markers is kept byte for byte, and the output has no
timestamp, so a second run changes nothing. A missing `AGENTS.md` is created
with a heading and the block; an existing file without markers gets the block
appended after a blank line. A project with no declared role and no block is
left untouched. A lone, repeated, or out-of-order marker, or a symlinked
`AGENTS.md` that needs a write, is an error.

The `verify-agents-block.yml` reusable workflow checks the block without
writing. It fails when the block is missing or differs from the installed
skills. The runbook has the caller shape.

## Validation

`bun run check` includes the updater's tests under `.github/actions`, which Bun's
default test discovery skips. The tests use disposable Git repositories and a
local bare remote to exercise refresh, publication, repeat runs, and rejection
of altered artifacts. GitHub PR calls are stubbed; hosted workflow execution
still requires a consumer run.

For a local inventory check, run the same Node entrypoint with `validate`:

```sh
node .github/actions/update-project-skills/update-project-skills.mjs validate \
  --repository-root /absolute/path/to/consumer --skills-root .
```

The same entrypoint writes or verifies the `AGENTS.md` skills block with
`write-agents-block` or `verify-agents-block` and the same two options.
`verify-agents-block` exits 1 and writes nothing when the block is stale.
