# Merged worktrees

Remove every merged worktree that is safe to remove, whichever run created it,
and keep everything else. List the repository's worktrees with
`git worktree list --porcelain` and decide each one separately.

## Merged

- A detached worktree is merged when the remote default branch contains its
  HEAD.
- A worktree on a branch is merged when a pull request from that branch was
  merged and its head contains the worktree's HEAD, so the worktree has no
  commit the pull request lacks. A squash merge leaves the branch's own commits
  out of the default branch, so find the pull request by branch or head commit;
  default-branch containment alone does not make a branch merged.
- A worktree on the remote default branch, or on any branch with an open pull
  request, is never merged.

## Safe to remove

A merged worktree is safe to remove only when all of these hold:

- `git status --porcelain --untracked-files=all` is empty: no tracked
  changes and no untracked files. Name `--untracked-files=all`: a
  `status.showUntrackedFiles=no` setting otherwise hides untracked files.
- Every ignored file, listed one by one with
  `git status --porcelain --ignored --untracked-files=all`, is dependency or
  build output the project regenerates. Without `--untracked-files=all` an
  ignored directory shows as one line, so a new `.env` inside `build/` does
  not show. `git worktree remove` deletes ignored files without asking, so an
  ignored `.env` file, local database, credential or `.agent/` note keeps the
  worktree.
- It is not locked, and it is neither the main worktree nor the one this
  session is in.
- No running process uses it as its working directory, runs an executable from
  it, or holds a file in it open.
- No file in it changed in the last day, unless this run just merged it:
  another session may have created it for new work and be between commands.

## Remove, prune and report

- Keep the two status listings and the HEAD of each safe worktree from your
  check. Just before removing it, take them again; when anything differs or a
  condition above no longer holds, keep it. Then remove it with
  `git -c status.showUntrackedFiles=all worktree remove <path>`, without
  `--force`. The removal refuses tracked changes and untracked files only,
  and only those its status shows: it deletes ignored files and removes a
  clean worktree whose HEAD moved, which is why the second check comes first.
  The check cannot stop a writer between it and the removal, so keep a
  worktree another session may still be writing to.
- Delete its local branch, if it has one, only after the removal succeeded,
  only while no other worktree has that branch checked out
  (`git worktree list --porcelain`), and only while the branch still points at
  the commit the pull request check proved merged:
  `git update-ref --no-deref -d refs/heads/<branch> <that commit>` fails when
  the branch moved. Then, while `refs/heads/<branch>` still does not exist,
  remove its settings with `git config --remove-section branch.<branch>`, as
  `git branch -D` would, so a branch later created with that name does not
  inherit its upstream. `git branch -D` itself deletes whatever the branch
  holds, and `git branch -d` refuses a squash-merged branch. A branch that
  moved or is checked out elsewhere keeps its commits; report it.
- An entry whose checkout is gone keeps its recorded HEAD and its index in the
  repository's `worktrees/<name>/`, and `git worktree prune` drops every entry
  whose checkout lacks its `.git` file, together with that index. A missing
  checkout does not show it was deleted: a checkout on an unmounted,
  removable or network drive comes back with its files, and its index may
  hold staged work. A drive mounted at the checkout's own path leaves an empty
  directory when unmounted. List the candidates with
  `git worktree prune --dry-run --verbose`. Lock each candidate that is not
  merged by the rules above, and each one whose path is not absent with its
  parent directory present on a mounted filesystem: an empty directory, a
  missing parent or an unmounted mount point all mean it may come back. Run
  the list again; prune only when every candidate left is merged and was shown
  deleted, and otherwise skip the prune and report why.
- Keep every other worktree and report each with its reason: an open or
  unmerged pull request, commits no merged pull request contains, changes,
  ignored files that are not build output, a lock, a running process, recent
  changes, a moved HEAD or branch, or a missing directory that may come back.
- A checkout that must stay, such as a build tree that scripts run from, is
  locked with `git worktree lock --reason`.
