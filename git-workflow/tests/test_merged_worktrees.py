"""merged_worktrees.py against real repositories, with a fake `gh` that answers as GitHub would."""
import importlib.util
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

SKILL = Path(__file__).resolve().parents[1]
SCRIPT = SKILL / "scripts/merged_worktrees.py"
SPEC = importlib.util.spec_from_file_location("merged_worktrees", SCRIPT)
helper = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(helper)

REPO = "example-org/app"
OLD = time.time() - 3 * 24 * 60 * 60

FAKE_GH = r'''
import json, os, sys, urllib.parse
state = json.load(open(os.environ["FAKE_GH_STATE"]))
with open(os.environ["FAKE_GH_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
if state.get("fail"):
    sys.stderr.write(state["fail"] + "\n"); sys.exit(1)
path = sys.argv[2]
route, _, query = path.partition("?")
parts = route.split("/")
name = "/".join(parts[1:3])
if name not in state["repos"]:
    sys.stderr.write("gh: Not Found (HTTP 404)\n"); sys.exit(1)
if len(parts) == 3:
    print(json.dumps(state["repos"][name])); sys.exit(0)
if parts[3] == "pulls":
    owner, branch = urllib.parse.parse_qs(query)["head"][0].split(":", 1)
    print(json.dumps([p for p in state["pulls"] if p["base"] == name and p["head"]["ref"] == branch
                      and p["head"]["repo"]["full_name"].split("/")[0].lower() == owner.lower()]))
    sys.exit(0)
if parts[3] == "commits":
    sha = parts[4]
    if sha not in state.get("pushed", []):
        sys.stderr.write(f"gh: No commit found for SHA: {sha} (HTTP 422)\n"); sys.exit(1)
    print(json.dumps([p for p in state["pulls"] if p["base"] == name and p["head"]["sha"] == sha])); sys.exit(0)
sys.stderr.write("unexpected " + path + "\n"); sys.exit(1)
'''


def age(*tops):
    """Make every file and directory under each top look untouched for three days."""
    for top in tops:
        for directory, dirs, files in os.walk(top, topdown=False):
            for name in files + dirs:
                os.utime(os.path.join(directory, name), (OLD, OLD), follow_symlinks=False)
            os.utime(directory, (OLD, OLD))


class Fixture(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix="merged-worktrees-"))
        self.addCleanup(shutil.rmtree, self.temp, True)
        bin_dir = self.temp / "bin"
        bin_dir.mkdir()
        gh = bin_dir / "gh"
        gh.write_text(f"#!{sys.executable}\n{FAKE_GH}", encoding="utf-8")
        gh.chmod(0o755)
        self.state = {"repos": {REPO: {"full_name": REPO, "default_branch": "main"}}, "pulls": [], "pushed": []}
        self.state_file, self.log = self.temp / "gh.json", self.temp / "gh.log"
        self.home = self.temp / "home"
        self.home.mkdir()
        self.env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", "HOME": str(self.home),
                    "XDG_CONFIG_HOME": str(self.home / ".config"), "GIT_CONFIG_NOSYSTEM": "1",
                    "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.com",
                    "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.com",
                    "FAKE_GH_STATE": str(self.state_file), "FAKE_GH_LOG": str(self.log)}
        for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
            self.env.pop(key, None)
        self.main = self.temp / "app"
        self.git(self.temp, "init", "-q", "-b", "main", str(self.main))
        (self.main / "a.txt").write_text("a\n")
        (self.main / ".gitignore").write_text(
            "node_modules/\nbuild/\n.env\n.env.local\n.agent/\n*.tsbuildinfo\n", encoding="utf-8")
        self.git(self.main, "add", ".")
        self.git(self.main, "commit", "-q", "-m", "first")
        self.git(self.main, "remote", "add", "origin", f"https://github.com/{REPO}.git")
        self.git(self.main, "update-ref", "refs/remotes/origin/main", "HEAD")
        self.number = 0

    def git(self, cwd, *args):
        result = subprocess.run(["git", *args], cwd=cwd, env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def worktree(self, name, branch=None, commit=True):
        """A linked worktree on BRANCH (detached when None) with one commit of its own."""
        path = self.temp / name
        args = ["worktree", "add", "-q"] + (["-b", branch, str(path)] if branch else ["--detach", str(path)])
        self.git(self.main, *args)
        if commit:
            (path / f"{name}.txt").write_text(name + "\n")
            self.git(path, "add", ".")
            self.git(path, "commit", "-q", "-m", name)
        return path, self.git(path, "rev-parse", "HEAD")

    def pull(self, branch, sha, state="merged"):
        self.number += 1
        self.state["pulls"].append({
            "number": self.number, "base": REPO, "state": "open" if state == "open" else "closed",
            "merged_at": "2026-12-01T00:00:00Z" if state == "merged" else None,
            "head": {"ref": branch, "sha": sha, "repo": {"full_name": REPO}}})
        return self.number

    def merged(self, name, branch=None):
        branch = branch or f"lane/{name}"
        path, sha = self.worktree(name, branch)
        number = self.pull(branch, sha)
        return path, sha, number

    def age_all(self):
        age(*[p for p in self.temp.iterdir() if p.name not in ("bin", "home")])

    def helper(self, *args, cwd=None):
        self.state_file.write_text(json.dumps(self.state), encoding="utf-8")
        result = subprocess.run([sys.executable, str(SCRIPT), "--json", *args], cwd=cwd or self.home,
                                env=self.env, capture_output=True, text=True, timeout=120)
        try:
            report = json.loads(result.stdout)
        except json.JSONDecodeError:
            self.fail(f"no JSON (exit {result.returncode}): {result.stdout}\n{result.stderr}")
        report["exit"] = result.returncode
        report["by"] = {Path(w["path"]).name: w for w in report["worktrees"]}
        return report

    def registered(self):
        return [Path(line.split(" ", 1)[1]).name for line in
                self.git(self.main, "worktree", "list", "--porcelain").splitlines() if line.startswith("worktree ")]

    def branch_exists(self, branch):
        result = subprocess.run(["git", "rev-parse", "--verify", "-q", f"refs/heads/{branch}"], cwd=self.main,
                                env=self.env, capture_output=True)
        return result.returncode == 0


class RemovalTests(Fixture):
    def test_a_merged_clean_worktree_is_removed_with_its_branch(self):
        path, sha, number = self.merged("done")
        self.age_all()
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["exit"], 0, report)
        done = report["by"]["done"]
        self.assertEqual((done["outcome"], done["merged"], done["pullRequest"], done["head"]),
                         ("removed", True, number, sha))
        self.assertEqual(done["branchOutcome"], "deleted branch lane/done")
        self.assertFalse(path.exists())
        self.assertEqual(self.registered(), ["app"])
        self.assertFalse(self.branch_exists("lane/done"))
        self.assertFalse(report["dryRun"])

    def test_without_remove_nothing_changes(self):
        path, _, _ = self.merged("done")
        self.age_all()
        report = self.helper(str(self.main))
        self.assertEqual(report["by"]["done"]["outcome"], "would-remove")
        self.assertTrue(report["dryRun"])
        self.assertTrue(path.exists())
        self.assertTrue(self.branch_exists("lane/done"))

    def test_text_output_names_each_outcome(self):
        self.merged("done")
        self.worktree("open", "lane/open")
        self.pull("lane/open", self.git(self.temp / "open", "rev-parse", "HEAD"), state="open")
        self.age_all()
        self.state_file.write_text(json.dumps(self.state), encoding="utf-8")
        result = subprocess.run([sys.executable, str(SCRIPT), str(self.main)], cwd=self.home, env=self.env,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        lines = sorted(result.stdout.splitlines())
        self.assertRegex(lines[0], r"^kept: .*/open \(open pull request #2 from lane/open\)$")
        self.assertRegex(lines[1], r"^would remove: .*/done \(merged in #1; would delete branch lane/done")

    def test_a_detached_worktree_the_default_branch_contains_is_removed(self):
        path, _ = self.worktree("detached", commit=False)
        self.age_all()
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["detached"]["outcome"], "removed", report)
        self.assertIsNone(report["by"]["detached"]["branchOutcome"])
        self.assertFalse(path.exists())

    def test_regenerable_ignored_files_and_delivery_wait_state_are_removed(self):
        path, _, _ = self.merged("built")
        for name in ("node_modules/pkg/.env", "build/out.js", "app.tsbuildinfo",
                     ".agent/waits/pr-merged-0123456789ab.json", ".agent/waits/pr-merged-0123456789ab.json.lock"):
            (path / name).parent.mkdir(parents=True, exist_ok=True)
            (path / name).write_text("x")
        self.age_all()
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["built"]["outcome"], "removed", report)
        self.assertFalse(path.exists())

    def test_an_ignored_file_identical_to_the_main_worktrees_is_a_copy(self):
        path, _, _ = self.merged("copied")
        (self.main / ".env.local").write_text("TOKEN=1\n")
        shutil.copy2(self.main / ".env.local", path / ".env.local")
        self.age_all()
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["copied"]["outcome"], "removed", report)
        self.assertEqual((self.main / ".env.local").read_text(), "TOKEN=1\n")

    def test_a_worktree_this_run_just_merged_may_have_changed_today(self):
        path, _, _ = self.merged("fresh")
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["fresh"]["outcome"], "kept")
        self.assertRegex(report["by"]["fresh"]["reasons"][0], r"^changed in the last day: ")
        report = self.helper("--remove", "--just-merged", str(path), str(self.main))
        self.assertEqual(report["by"]["fresh"]["outcome"], "removed", report)

    def test_a_linked_worktree_path_judges_that_worktree_alone(self):
        one, _, _ = self.merged("one")
        two, _, _ = self.merged("two")
        self.age_all()
        report = self.helper("--remove", str(one))
        self.assertEqual(list(report["by"]), ["one"])
        self.assertFalse(one.exists())
        self.assertTrue(two.exists())

    def test_a_branch_is_deleted_only_while_it_points_at_the_proven_head(self):
        _, first, _ = self.merged("moved")
        self.git(self.main, "worktree", "remove", str(self.temp / "moved"))
        self.assertEqual(helper.delete_branch_if_unmoved(str(self.main / ".git"), "lane/moved", "0" * 40),
                         f"kept branch lane/moved: it moved to {first[:12]} after the check")
        self.assertTrue(self.branch_exists("lane/moved"))
        self.assertEqual(helper.delete_branch_if_unmoved(str(self.main / ".git"), "lane/moved", first),
                         "deleted branch lane/moved")
        self.assertFalse(self.branch_exists("lane/moved"))


class KeptTests(Fixture):
    def assert_kept(self, name, pattern, *args):
        self.age_all()
        report = self.helper("--remove", *args, str(self.main))
        self.assertEqual(report["exit"], 0, report)
        found = report["by"][name]
        self.assertEqual(found["outcome"], "kept", found)
        self.assertTrue(any(re.search(pattern, r) for r in found["reasons"]), found["reasons"])
        self.assertIn(name, self.registered())
        return found

    def test_an_open_pull_request_keeps_it(self):
        path, sha = self.worktree("open", "lane/open")
        self.pull("lane/open", sha, state="open")
        found = self.assert_kept("open", r"^open pull request #1 from lane/open$")
        self.assertFalse(found["merged"])
        self.assertTrue(self.branch_exists("lane/open"))

    def test_a_closed_unmerged_pull_request_keeps_it(self):
        _, sha = self.worktree("closed", "lane/closed")
        self.pull("lane/closed", sha, state="closed")
        self.assert_kept("closed", r"^no merged pull request from lane/closed$")

    def test_the_default_branch_is_never_merged(self):
        self.git(self.main, "switch", "-q", "-c", "parking")
        self.git(self.main, "worktree", "add", "-q", str(self.temp / "trunk"), "main")
        self.assert_kept("trunk", r"^it is on the default branch$")

    def test_a_tracked_change_keeps_it(self):
        path, _, _ = self.merged("dirty")
        (path / "a.txt").write_text("changed\n")
        self.assert_kept("dirty", r"^changes or untracked files: ")

    def test_an_untracked_file_keeps_it_even_when_status_hides_them(self):
        path, _, _ = self.merged("untracked")
        self.git(self.main, "config", "status.showUntrackedFiles", "no")
        (path / "notes.md").write_text("mine\n")
        self.assert_kept("untracked", r"notes\.md")

    def test_an_ignored_env_file_that_is_not_a_copy_keeps_it(self):
        path, _, _ = self.merged("secret")
        (path / ".env").write_text("TOKEN=mine\n")
        self.assert_kept("secret", r"^ignored \.env is not build output")

    def test_an_ignored_env_file_that_differs_from_the_main_worktrees_keeps_it(self):
        path, _, _ = self.merged("changed")
        (self.main / ".env.local").write_text("TOKEN=1\n")
        (path / ".env.local").write_text("TOKEN=2\n")
        self.assert_kept("changed", r"^ignored \.env\.local ")

    def test_an_env_file_inside_build_output_keeps_it(self):
        path, _, _ = self.merged("buildenv")
        (path / "build").mkdir()
        (path / "build/.env").write_text("TOKEN=mine\n")
        self.assert_kept("buildenv", r"^ignored build/\.env ")

    def test_an_agent_note_keeps_it(self):
        path, _, _ = self.merged("noted")
        (path / ".agent/waits").mkdir(parents=True)
        (path / ".agent/waits/pr-merged-0123456789ab.json").write_text("{}")
        (path / ".agent/HANDOFF.md").write_text("next steps\n")
        self.assert_kept("noted", r"^ignored \.agent/HANDOFF\.md ")

    def test_a_recent_change_keeps_it(self):
        path, _, _ = self.merged("recent")
        self.age_all()
        (path / "build").mkdir()
        (path / "build/new.js").write_text("x")
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["recent"]["outcome"], "kept")
        self.assertEqual(report["by"]["recent"]["reasons"], ["changed in the last day: build"])

    def test_a_head_past_the_pull_request_head_keeps_it(self):
        path, sha, _ = self.merged("ahead")
        (path / "more.txt").write_text("more\n")
        self.git(path, "add", ".")
        self.git(path, "commit", "-q", "-m", "after the pull request")
        found = self.assert_kept("ahead", r"has commits merged pull request #1 does not contain")
        self.assertFalse(found["merged"])

    def test_a_lock_keeps_it(self):
        path, _, _ = self.merged("locked")
        self.git(self.main, "worktree", "lock", "--reason", "build tree scripts run from", str(path))
        self.assert_kept("locked", r"^locked \(build tree scripts run from\)$")

    def test_a_running_process_keeps_it(self):
        path, _, _ = self.merged("busy")
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], cwd=path)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        self.assert_kept("busy", rf"^process {process.pid} uses it \(cwd ")

    def test_the_worktree_the_helper_runs_in_is_kept(self):
        path, _, _ = self.merged("here")
        self.age_all()
        report = self.helper("--remove", str(self.main), cwd=path)
        self.assertIn("this helper runs inside it", report["by"]["here"]["reasons"])
        self.assertTrue(path.exists())

    def test_a_missing_checkout_is_locked_never_pruned_and_unlocked_once_back(self):
        path, _, _ = self.merged("gone")
        self.age_all()
        away = self.temp / "unmounted"
        path.rename(away)
        report = self.helper(str(self.main))
        self.assertEqual(report["by"]["gone"]["lock"], "would lock it so git gc cannot prune it")
        self.assertNotIn("locked", self.git(self.main, "worktree", "list", "--porcelain"))
        report = self.helper("--remove", str(self.main))
        gone = report["by"]["gone"]
        self.assertEqual((gone["outcome"], gone["reasons"]),
                         ("kept", ["its checkout is missing, with no evidence that it was deleted"]))
        self.assertIn(f"locked {helper.LOCK_REASON}", self.git(self.main, "worktree", "list", "--porcelain"))
        self.assertIn("gone", self.registered())
        away.rename(path)
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["by"]["gone"]["outcome"], "removed", report)
        self.assertEqual(report["by"]["gone"]["lock"], "unlocked: its checkout is back")
        self.assertFalse(path.exists())

    def test_a_deleted_checkout_is_removed_only_with_nothing_staged(self):
        clean, _, _ = self.merged("deleted")
        staged, _, _ = self.merged("staged")
        (staged / "s.txt").write_text("staged\n")
        self.git(staged, "add", "s.txt")
        shutil.rmtree(clean)
        shutil.rmtree(staged)
        report = self.helper("--remove", "--checkout-deleted", str(clean), "--checkout-deleted", str(staged),
                             str(self.main))
        self.assertEqual(report["by"]["deleted"]["outcome"], "removed", report)
        self.assertEqual(report["by"]["staged"]["reasons"], ["its saved index holds staged changes"])
        self.assertEqual(self.registered(), ["app", "staged"])


class CloneTests(Fixture):
    def setUp(self):
        super().setUp()
        remote = self.temp / "remote" / "app.git"
        self.git(self.temp, "init", "-q", "--bare", str(remote))
        self.git(self.main, "config", "url.file://%s/.insteadOf" % (self.temp / "remote"),
                 "https://github.com/example-org/")
        self.git(self.main, "push", "-q", "origin", "main")
        self.git(self.main, "switch", "-q", "-c", "lane/clone")
        (self.main / "c.txt").write_text("c\n")
        self.git(self.main, "add", ".")
        self.git(self.main, "commit", "-q", "-m", "clone work")
        self.git(self.main, "push", "-q", "-u", "origin", "lane/clone")
        self.pull("lane/clone", self.git(self.main, "rev-parse", "HEAD"))

    def test_a_merged_clean_clone_is_removed_whole(self):
        self.age_all()
        report = self.helper("--remove", "--include-clone", str(self.main))
        self.assertEqual(report["by"]["app"]["kind"], "clone")
        self.assertEqual(report["by"]["app"]["outcome"], "removed", report)
        self.assertFalse(self.main.exists())
        self.assertEqual([p.name for p in self.temp.iterdir() if p.name.startswith(".app")], [])

    def test_without_include_clone_the_clone_is_not_judged(self):
        self.age_all()
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["worktrees"], [])
        self.assertTrue(self.main.exists())

    def test_a_clone_with_unpushed_commits_on_another_branch_is_kept(self):
        self.git(self.main, "branch", "lane/other")
        self.git(self.main, "switch", "-q", "lane/other")
        (self.main / "o.txt").write_text("o\n")
        self.git(self.main, "add", ".")
        self.git(self.main, "commit", "-q", "-m", "unpushed")
        self.git(self.main, "switch", "-q", "lane/clone")
        self.age_all()
        report = self.helper("--remove", "--include-clone", str(self.main))
        self.assertEqual(report["by"]["app"]["reasons"],
                         ["refs/heads/lane/other has commits that no remote branch or merged pull request has"])
        self.assertTrue(self.main.exists())

    def test_a_clone_with_a_stash_is_kept(self):
        (self.main / "a.txt").write_text("stashed\n")
        self.git(self.main, "stash", "-q")
        self.age_all()
        report = self.helper("--remove", "--include-clone", str(self.main))
        self.assertIn("refs/stash has commits that no remote branch or merged pull request has",
                      report["by"]["app"]["reasons"])

    def test_a_clone_another_checkout_uses_as_a_remote_is_kept(self):
        self.git(self.temp, "init", "-q", str(self.temp / "user"))
        self.git(self.temp / "user", "remote", "add", "local", "../app")
        self.age_all()
        report = self.helper("--remove", "--include-clone", str(self.main))
        self.assertEqual(report["by"]["app"]["reasons"], [f"{self.temp / 'user'} uses it as a remote"])

    def test_a_clone_with_a_worktree_hanging_off_it_is_kept(self):
        self.worktree("child", "lane/child")
        self.age_all()
        report = self.helper("--include-clone", str(self.main))
        self.assertRegex(report["by"]["app"]["reasons"][0], r"^other worktrees hang off it: .*child$")


class ErrorTests(Fixture):
    def test_a_path_that_is_not_a_checkout_is_an_error_but_the_rest_still_runs(self):
        self.merged("done")
        self.age_all()
        report = self.helper("--remove", str(self.temp / "nowhere"), str(self.main))
        self.assertEqual(report["exit"], 2)
        self.assertRegex(report["errors"][0], r"nowhere: .* is not a directory$")
        self.assertEqual(report["by"]["done"]["outcome"], "removed")

    def test_a_subdirectory_is_refused(self):
        (self.main / "sub").mkdir()
        report = self.helper(str(self.main / "sub"))
        self.assertEqual(report["exit"], 2)
        self.assertRegex(report["errors"][0], r"is not the top of a checkout or a bare repository$")

    def test_github_failing_keeps_the_worktree_and_exits_2(self):
        path, _, _ = self.merged("unknown")
        self.age_all()
        self.state["fail"] = "error connecting to api.github.com"
        report = self.helper("--remove", str(self.main))
        self.assertEqual(report["exit"], 2)
        self.assertEqual(report["by"]["unknown"]["outcome"], "kept")
        self.assertRegex(report["by"]["unknown"]["reasons"][0], r"^could not check it: .*api\.github\.com")
        self.assertTrue(path.exists())

    def test_a_never_pushed_branch_without_a_pull_request_is_simply_kept(self):
        self.worktree("local", "lane/local")
        self.age_all()
        report = self.helper(str(self.main))
        self.assertEqual(report["exit"], 0, report)
        self.assertEqual(report["by"]["local"]["reasons"], ["no merged pull request from lane/local"])


if __name__ == "__main__":
    unittest.main()
