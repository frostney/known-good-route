# Merged worktrees

Remove every merged worktree that is safe to remove, whichever run created it,
and keep everything else. The rules below decide each worktree separately;
[scripts/merged_worktrees.py](../scripts/merged_worktrees.py) applies them.

## Run the helper

Run it with Python 3.11 or newer from this installed skill, using its actual
installed path, from a directory outside every worktree it should remove,
such as the main worktree:

```sh
python3 /path/to/git-workflow/scripts/merged_worktrees.py --remove [--just-merged WORKTREE] PATH...
```

- Each PATH is the top of a checkout or a bare repository's directory. A
  linked worktree judges that worktree alone; a main worktree or a bare
  repository judges every linked worktree of the repository. Pass the
  repository's main worktree to cover them all.
- Without `--remove` it is a dry run that changes nothing.
- `--just-merged WORKTREE` names a worktree this run merged, which is exempt
  from the no-change-in-a-day rule below.
- `--checkout-deleted WORKTREE` names a registered worktree whose checkout is
  missing and that you have positive evidence was deleted, as
  [Remove, lock and report](#remove-lock-and-report) defines it.
- `--include-clone` also judges a main worktree PATH as a standalone clone
  and deletes it whole, under the same rules and only when no other worktree
  hangs off it, it has no submodule repositories, every commit of its local
  refs, stash included, is on a remote branch or in the merged pull request's
  head, and no checkout beside it uses it as a remote, push URL or object
  alternate.
- `--json` prints one document: `worktrees`, one object per worktree with its
  `path`, `outcome` (`removed`, `would-remove` or `kept`), `reasons`,
  `merged`, `pullRequest`, `branchOutcome` and `lock`, and `errors`.

It exits 0 after it ran, whatever it kept, and 2 on an error, such as a PATH
that is not a checkout's top or a question Git or GitHub could not answer; it
still judges every other worktree and keeps each one it could not judge. Fix
the cause each error names and run it again. Report every worktree it kept
with its reasons, and every branch it kept. It keeps the worktree it runs in
and any a process uses, so a session never removes the worktree it works in.

## Merged

- A detached worktree is merged when the remote default branch contains its
  HEAD. The helper asks GitHub when the local remote-tracking branch does not
  show it, so it needs no fetch.
- A worktree on a branch is merged when a pull request from that branch was
  merged and its head contains the worktree's HEAD, so the worktree has no
  commit the pull request lacks. A squash merge leaves the branch's own commits
  out of the default branch, so find the pull request by branch or head commit;
  default-branch containment alone does not make a branch merged. The branch's
  pull request is from its own name, or from the upstream it pushes to when
  that is not the default branch.
- A worktree on the remote default branch, or on any branch with an open pull
  request, is never merged.

## Safe to remove

A merged worktree is safe to remove only when all of these hold:

- `git status --porcelain --untracked-files=all` is empty: no tracked
  changes and no untracked files. Name `--untracked-files=all`: a
  `status.showUntrackedFiles=no` setting otherwise hides untracked files.
- No tracked file is hidden from status (`git ls-files -v` tags it with a
  lowercase letter for assume-unchanged or `S` for skip-worktree), it has no
  refs of its own (`refs/worktree/*`, `refs/bisect/*`), and it has no
  submodule repositories: removal deletes all of them unseen.
- Every ignored file, listed one by one with
  `git status --porcelain --ignored --untracked-files=all`, is one whose loss
  loses nothing. Without `--untracked-files=all` an ignored directory shows as
  one line, so a new `.env` inside `build/` does not show.
  `git worktree remove` deletes ignored files without asking, so any other
  ignored file, such as an `.env` file, local database, credential or
  `.agent/` note, keeps the worktree. An ignored file loses nothing when it is:
  - inside a dependency directory (`node_modules`, `bower_components`,
    `.venv`, `venv` or `.tox`), nested repositories included;
  - inside a build output or tool cache directory (`build`, `dist`, `out`,
    `target`, `coverage`, `.nyc_output`, `.next`, `.nuxt`, `.svelte-kit`,
    `.turbo`, `.parcel-cache`, `.vite`, `.angular`, `.expo`, `.dart_tool`,
    `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache` or
    `.hypothesis`), or a generated file (`*.tsbuildinfo`, `next-env.d.ts`,
    `*.pyc`, `*.pyo`, `.DS_Store` or `.eslintcache`), unless a part of its
    path marks a secret or local data: `.env*`, `.npmrc`, `.netrc`, `.pgpass`,
    `.htpasswd`, an `id_rsa`-style key, a key, certificate or keystore
    (`*.pem`, `*.key`, `*.crt`, `*.cer`, `*.der`, `*.p12`, `*.pfx`, `*.jks`,
    `*.keystore`, `*.kdbx`), `*.token`, any name containing `secret` or
    `credential`, or a `*.db` or `*.sqlite` database;
  - a path the repository declares regenerable in
    `.github/merged-worktrees.json` at the worktree's HEAD, as
    `{"regenerable": ["dir/", "file"]}`: an entry ending in `/` covers what
    is inside that directory, any other entry that one file, both relative
    to the repository's top. The same secret names keep it, and a
    declaration naming `.agent/` or a path outside the repository keeps the
    worktree;
  - `delivery-wait`'s own state in `.agent/waits/` (`<kind>-<digest>.json`,
    its `.lock` and its `wait.*.tmp`), which says nothing once the pull
    request merged. Every other `.agent/` file keeps the worktree;
  - outside `.agent/`, a regular file byte for byte the same as the regular
    file at the same path in the repository's main worktree, such as an
    `.env.local` copied into each new worktree: the main worktree keeps those
    bytes.

  An entry that still ends in `/`, such as a nested repository, hides its
  contents and keeps the worktree unless it is inside a dependency
  directory; a build output directory does not exempt it, since a nested
  repository there can hold unpushed commits.
- It is not locked, and it is neither the main worktree nor the one this
  session is in.
- No running process uses it as its working directory, runs an executable from
  it, maps a file from it, or holds a file in it open. The helper sees only the
  processes it may inspect, normally the user's own.
- No file or directory in it, and none of the `HEAD`, `index`, `ORIG_HEAD` and
  `logs/HEAD` files in its Git admin directory, changed in the last day, unless
  this run just merged it: another session may have created it for new work
  and be between commands.

## Remove, lock and report

- Keep the two status listings, the HEAD and the branch of each safe worktree
  from your check. Just before removing it, take them again; when anything
  differs or a condition above no longer holds, keep it. Then remove it with
  `git -c status.showUntrackedFiles=all worktree remove <path>`, without
  `--force`. The removal refuses tracked changes and untracked files only,
  and only those its status shows: it deletes ignored files and removes a
  clean worktree whose HEAD moved, which is why the second check comes first.
  The check cannot stop a writer between it and the removal, so keep a
  worktree another session may still be writing to.
- Delete its local branch, if it has one, only after the removal succeeded:
  check that the branch still points at the commit the pull request check
  proved merged, then at once run `git branch -D <branch>`. `git branch -D`
  refuses a branch that a worktree has checked out or is rebasing or
  bisecting, and removes its `branch.<name>` settings; `git branch -d` refuses
  a squash-merged branch. A branch that moved or is in use keeps its commits;
  report it.
- A registered worktree whose checkout is missing keeps its recorded HEAD and
  its index, which may hold staged work, in the repository's
  `worktrees/<name>/`. A missing checkout is not a deleted one: a checkout on
  an unmounted, removable or network drive comes back with its files, and a
  moved one can be reconnected with `git worktree repair`. Remove such an
  entry only when it is merged by the rules above and you have positive
  evidence its checkout was deleted, such as a record of the run that deleted
  it, a temporary filesystem cleared since it was created, or the person
  saying so, and only when its saved index holds nothing staged: the index
  file `worktrees/<name>/index` exists and
  `GIT_INDEX_FILE=<that file> git diff-index --cached --quiet <recorded HEAD>`
  exits 0. `git worktree remove` skips its cleanliness check for a missing
  checkout and deletes that index. Then remove it only by its path:
  `git worktree remove <path>`. Never run
  `git worktree prune`, which drops every missing entry, including one that
  went missing after your check. Lock every other missing entry with
  `git worktree lock --reason`, and do it before the first fetch, pull or
  fast-forward of the run: automatic maintenance any of them can start runs
  `git gc`, which prunes unlocked missing entries older than
  `gc.worktreePruneExpire` (three months by default). The helper locks with
  its own reason, and lifts only a lock with that reason once the checkout is
  back; every other lock stays.
- Keep every other worktree and report each with its reason: an open or
  unmerged pull request, commits no merged pull request contains, changes,
  ignored files that are not regenerable or copies, a lock, a running
  process, recent changes, a moved HEAD or branch, or a missing checkout with
  no evidence that it was deleted.
- A checkout that must stay, such as a build tree that scripts run from, is
  locked with `git worktree lock --reason`.
