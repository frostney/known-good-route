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

- `git status --porcelain` is empty: no tracked changes and no untracked files.
- Every ignored path (`git status --porcelain --ignored`) is dependency or
  build output the project regenerates. `git worktree remove` deletes ignored
  files without asking, so an ignored `.env` file, local database, credential
  or `.agent/` note keeps the worktree.
- It is not locked, and it is neither the main worktree nor the one this
  session is in.
- No running process uses it as its working directory, runs an executable from
  it, or holds a file in it open.
- No file in it changed in the last day, unless this run just merged it:
  another session may have created it for new work and be between commands.

## Remove, prune and report

- Note each safe worktree's HEAD and ignored paths when you check it. Just
  before removing it, check it again: when its HEAD, its status or its ignored
  paths changed, or anything else above no longer holds, keep it. Then remove
  it with `git worktree remove` without `--force`. That refuses tracked
  changes and untracked files only: it still deletes ignored files and removes
  a clean worktree whose HEAD moved, which is why the second check comes first.
- Delete its local branch, if it has one, only while the branch still points
  at the commit the pull request check proved merged:
  `git update-ref -d refs/heads/<branch> <that commit>`, which fails when the
  branch has moved. `git branch -D` deletes whatever the branch holds, and git
  treats a squash-merged branch as unmerged, so `git branch -d` refuses it. A
  branch that moved keeps its commits; report it.
- An entry whose directory is gone keeps its recorded HEAD in the repository's
  `worktrees/<name>/HEAD`, and `git worktree prune` drops every such entry
  together with its index. A missing directory does not show the checkout was
  deleted: on an unmounted, removable or network drive it comes back with its
  files, and its index may hold staged work. Before pruning, lock each missing
  entry that is not merged by the rules above, and each one whose parent
  directory is also missing or lies on a mount point that is not mounted.
  Prune only after that, so only merged entries whose directory was deleted go.
- Keep every other worktree and report each with its reason: an open or
  unmerged pull request, commits no merged pull request contains, changes,
  ignored files that are not build output, a lock, a running process, recent
  changes, a moved HEAD or branch, or a missing directory that may come back.
- A checkout that must stay, such as a build tree that scripts run from, is
  locked with `git worktree lock --reason`.
