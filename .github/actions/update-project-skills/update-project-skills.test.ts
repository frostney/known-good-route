import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";

import {
  blockedFix,
  blockedIssueTitle,
  computeCliCompatibleSkillHash,
  inspectInventory,
  parseDeletionCheckFailures,
  parseDeletedSkillWarnings,
  publishProjectSkills,
  refreshProjectSkills,
  reportRun,
} from "./update-project-skills.mjs";

const temporaryDirectories: string[] = [];
const repositoryRoot = sourceCheckoutRoot(import.meta.url);

function runGit(root: string, args: string[]) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
}

function sourceCheckoutRoot(moduleUrl: string) {
  return runGit(fileURLToPath(new URL(".", moduleUrl)), ["rev-parse", "--show-toplevel"]);
}

async function makeRepository(skillsRoot = ".", skillName = "example-skill") {
  const created = await mkdtemp(join(tmpdir(), "kgr-skills-test-"));
  const root = await realpath(created);
  temporaryDirectories.push(root);
  runGit(root, ["init", "--initial-branch=main"]);
  runGit(root, ["config", "user.name", "Test"]);
  runGit(root, ["config", "user.email", "test@example.com"]);
  const projectRoot = skillsRoot === "." ? root : join(root, skillsRoot);
  const skillDirectory = join(projectRoot, ".agents", "skills", skillName);
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(
    join(skillDirectory, "SKILL.md"),
    `---\nname: ${skillName}\ndescription: Test fixture.\n---\n\n# Fixture\n`,
  );
  await writeInventory(projectRoot, skillName);
  runGit(root, ["add", "."]);
  runGit(root, ["commit", "--message", "test: add fixture inventory"]);
  return { projectRoot, root, skillDirectory, skillName, skillsRoot };
}

async function writeInventory(projectRoot: string, skillName: string, overrides = {}) {
  const skillDirectory = join(projectRoot, ".agents", "skills", skillName);
  const lock = {
    version: 1,
    skills: {
      [skillName]: {
        source: "example/skills",
        sourceType: "github",
        skillPath: `skills/${skillName}/SKILL.md`,
        computedHash: await computeCliCompatibleSkillHash(skillDirectory),
        ...overrides,
      },
    },
  };
  await writeFile(
    join(projectRoot, "skills-lock.json"),
    `${JSON.stringify(lock, null, 2)}\n`,
  );
}

async function addProjectAuthoredSkill(
  fixture: Awaited<ReturnType<typeof makeRepository>>,
  name = "house-skill",
) {
  const directory = join(fixture.projectRoot, ".agents", "skills", name);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Project-authored fixture.\n---\n\n# House\n`,
  );
  runGit(fixture.root, ["add", "."]);
  runGit(fixture.root, ["commit", "--message", "test: add project-authored skill"]);
  return directory;
}

async function writeTamperedArtifact(
  fixture: Awaited<ReturnType<typeof makeRepository>>,
  artifactDirectory: string,
) {
  runGit(fixture.root, ["add", "-A"]);
  await writeFile(join(artifactDirectory, "skills-update.patch"),
    runGit(fixture.root, ["diff", "--cached", "--binary", "--full-index", "HEAD"]) + "\n");
  const metadataPath = join(artifactDirectory, "metadata.json");
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  metadata.tree = runGit(fixture.root, ["write-tree"]);
  await writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
}

async function refreshOptions(fixture: Awaited<ReturnType<typeof makeRepository>>) {
  const artifactDirectory = join(fixture.root, "..", `${fixture.skillName}-artifact-${Date.now()}`);
  temporaryDirectories.push(artifactDirectory);
  return {
    artifactDirectory,
    cliVersion: "1.5.23",
    normalizeLockHashes: false,
    repairFindSkills: false,
    repositoryRoot: fixture.root,
    skillsRoot: fixture.skillsRoot,
  };
}

async function declareEntryPoint(fixture: Awaited<ReturnType<typeof makeRepository>>) {
  await writeFile(
    join(fixture.skillDirectory, "SKILL.md"),
    `---\nname: ${fixture.skillName}\ndescription: Test fixture.\nmetadata:\n  agents-role: entry-point\n  agents-text: Run the invented example.\n---\n\n# Fixture\n`,
  );
}

async function makePublication(
  skillsRoot = ".",
  { projectAuthored = false, declareRole = false, agents = "" } = {},
) {
  const fixture = await makeRepository(skillsRoot);
  if (projectAuthored) await addProjectAuthoredSkill(fixture);
  if (agents) {
    await writeFile(join(fixture.projectRoot, "AGENTS.md"), agents);
    runGit(fixture.root, ["add", "."]);
    runGit(fixture.root, ["commit", "--message", "test: add AGENTS.md"]);
  }
  const bareRemote = await realpath(
    await mkdtemp(join(tmpdir(), "kgr-skills-remote-test-")),
  );
  temporaryDirectories.push(bareRemote);
  runGit(bareRemote, ["init", "--bare", "--initial-branch=main"]);
  runGit(fixture.root, ["remote", "add", "origin", bareRemote]);
  runGit(fixture.root, ["push", "--set-upstream", "origin", "main"]);

  const options = await refreshOptions(fixture);
  await refreshProjectSkills(options, {
    runSkills: async () => {
      await writeFile(join(fixture.skillDirectory, "reference.md"), "published\n");
      if (declareRole) await declareEntryPoint(fixture);
      await writeInventory(fixture.projectRoot, fixture.skillName);
      return { status: 0, output: "Updated 1 skill" };
    },
  });

  const publishRoot = await realpath(
    await mkdtemp(join(tmpdir(), "kgr-skills-publish-test-")),
  );
  temporaryDirectories.push(publishRoot);
  runGit(publishRoot, ["clone", bareRemote, "."]);
  runGit(publishRoot, ["config", "user.name", "Test"]);
  runGit(publishRoot, ["config", "user.email", "test@example.com"]);
  const fakeBin = await realpath(
    await mkdtemp(join(tmpdir(), "kgr-skills-gh-test-")),
  );
  temporaryDirectories.push(fakeBin);
  const fakeGh = join(fakeBin, "gh");
  await writeFile(
    fakeGh,
    [
      "#!/bin/sh",
      'printf \'%s\\036\' "$*" >> "$(dirname "$0")/gh.log"',
      'case "$1 $2" in',
      '  "pr list") printf \'%s\\n\' "${GH_PR_LIST:-[]}" ;;',
      '  "pr view")',
      '    head=$(git rev-parse HEAD)',
      '    state=MERGEABLE',
      '    status=DRAFT',
      '    if [ "$GH_DIRTY" ]; then status=DIRTY; fi',
      '    if [ -f "$GH_UNKNOWN" ]; then rm "$GH_UNKNOWN"; status=UNKNOWN; fi',
      '    if [ "$GH_CONFLICT" ]; then state=CONFLICTING; fi',
      '    if [ -f "$GH_STALE" ]; then rm "$GH_STALE"; head=$(git rev-parse HEAD^); state=CONFLICTING; fi',
      '    printf \'{"headRefOid":"%s","mergeable":"%s","mergeStateStatus":"%s","baseRefName":"main"}\\n\' "$head" "$state" "$status" ;;',
      '  "pr ready") if [ -n "$GH_FAIL_READY" ]; then echo "cannot convert" >&2; exit 1; fi; printf \'ok\\n\' ;;',
      '  "run list") printf \'%s\\n\' "${GH_RUN_LIST:-[]}" ;;',
      '  "issue list") printf \'%s\\n\' "${GH_ISSUE_LIST:-[]}" ;;',
      "  *) printf 'https://example.test/pull/1\\n' ;;",
      "esac",
      "",
    ].join("\n"),
  );
  await chmod(fakeGh, 0o755);
  return {
    fixture, bareRemote, fakeBin,
    options: {
      artifactDirectory: options.artifactDirectory,
      body: "Generated update.",
      branch: "automation/update-agent-skills",
      repositoryRoot: publishRoot,
      summaryPath: join(fakeBin, "summary.md"),
      skillsRoot: fixture.skillsRoot,
      title: "chore(skills): refresh project Agent Skills",
    },
  };
}

async function withFakeGh(
  fixture: Pick<Awaited<ReturnType<typeof makePublication>>, "fakeBin">,
  run: () => Promise<void>,
  responses: Record<string, string> = {},
) {
  const previousPath = process.env.PATH;
  const previous = Object.fromEntries(Object.keys(responses).map((key) => [key, process.env[key]]));
  process.env.PATH = `${fixture.fakeBin}:${previousPath}`;
  Object.assign(process.env, responses);
  try {
    await run();
  } finally {
    process.env.PATH = previousPath;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function ghCalls(fixture: Pick<Awaited<ReturnType<typeof makePublication>>, "fakeBin">) {
  try {
    return (await readFile(join(fixture.fakeBin, "gh.log"), "utf8")).split("\x1e").filter(Boolean);
  } catch {
    return [];
  }
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) =>
      rm(path, { force: true, recursive: true }),
    ),
  );
});

describe("project inventory validation", () => {
  test("locates source checkout from a nested module URL with spaces and a hash", async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), "kgr-source-root-")));
    temporaryDirectories.push(parent);
    const root = join(parent, "checkout with spaces #hash");
    const moduleDirectory = join(root, "fixtures/deeply/nested/action/source");
    await mkdir(moduleDirectory, { recursive: true });
    runGit(root, ["init", "--initial-branch=main"]);
    await writeFile(join(root, "package.json"), '{"name":"source-checkout"}\n');
    const actual = sourceCheckoutRoot(pathToFileURL(join(moduleDirectory, "update-project-skills.test.ts")).href);
    expect(actual).toBe(root);
    expect(JSON.parse(await readFile(join(actual, "package.json"), "utf8"))).toEqual({ name: "source-checkout" });
  });

  test("validates canonical root and nested inventories", async () => {
    const rootFixture = await makeRepository();
    const nestedFixture = await makeRepository("paddy");

    expect((await inspectInventory(rootFixture.projectRoot)).names).toEqual([
      "example-skill",
    ]);
    expect((await inspectInventory(nestedFixture.projectRoot)).names).toEqual([
      "example-skill",
    ]);
  });

  test("validates through the Node entrypoint and rejects invalid input without rewriting it", async () => {
    const fixture = await makeRepository();
    const runtime = join(repositoryRoot, ".github/actions/update-project-skills/update-project-skills.mjs");
    const args = [runtime, "validate", "--repository-root", fixture.root, "--skills-root", "."];
    expect(spawnSync("node", args, { encoding: "utf8" }).status).toBe(0);
    await writeInventory(fixture.projectRoot, fixture.skillName, { sourceType: "local" });
    const lockPath = join(fixture.projectRoot, "skills-lock.json");
    const before = await readFile(lockPath, "utf8");
    const rejected = spawnSync("node", [...args, "--normalize-lock-hashes", "true"], { encoding: "utf8" });
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain("sourceType local cannot be refreshed remotely");
    expect(await readFile(lockPath, "utf8")).toBe(before);
  });

  test("rejects a missing inventory and a blocked source", async () => {
    const missing = await makeRepository();
    await rm(join(missing.projectRoot, "skills-lock.json"));
    await expect(inspectInventory(missing.projectRoot)).rejects.toThrow(
      "Project inventory is missing",
    );

    const blocked = await makeRepository();
    await writeInventory(blocked.projectRoot, blocked.skillName, {
      sourceType: "local",
    });
    await expect(inspectInventory(blocked.projectRoot)).rejects.toThrow(
      "sourceType local cannot be refreshed remotely",
    );
  });

  test("keeps unlocked skill directories as project-authored and still requires every locked skill", async () => {
    const fixture = await makeRepository();
    await addProjectAuthoredSkill(fixture);
    const inventory = await inspectInventory(fixture.projectRoot);
    expect(inventory.names).toEqual(["example-skill"]);
    expect(inventory.projectAuthored).toEqual(["house-skill"]);

    await rm(fixture.skillDirectory, { recursive: true });
    await expect(inspectInventory(fixture.projectRoot)).rejects.toThrow(
      "missing locked skills: example-skill",
    );
  });

  test("rejects an invalid content hash when normalization is off", async () => {
    const fixture = await makeRepository();
    const lockPath = join(fixture.projectRoot, "skills-lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock.skills[fixture.skillName].computedHash = "0".repeat(64);
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    await expect(inspectInventory(fixture.projectRoot)).rejects.toThrow(
      "Canonical content hash mismatch",
    );
  });

  test("preserves the pinned CLI's content hash format", async () => {
    const fixture = await makeRepository();
    await inspectInventory(fixture.projectRoot);
    expect(await computeCliCompatibleSkillHash(fixture.skillDirectory)).toBe(
      "e929f5cbe2e15d81c031b6ed74e51e8cf56a0377b6099640045012bdc2c4ea02",
    );
    expect(await computeCliCompatibleSkillHash(fixture.skillDirectory)).toBe(
      JSON.parse(
        await readFile(join(fixture.projectRoot, "skills-lock.json"), "utf8"),
      ).skills[fixture.skillName].computedHash,
    );

  });
});

describe("project refresh", () => {
  test("emits a no-change artifact without touching the repository", async () => {
    const fixture = await makeRepository();
    const options = await refreshOptions(fixture);
    const result = await refreshProjectSkills(options, {
      runSkills: () => ({ status: 0, output: "All project skills are up to date" }),
    });

    expect(result.changed).toBe(false);
    expect(result.changedPaths).toEqual([]);
    const metadata = JSON.parse(
      await readFile(join(options.artifactDirectory, "metadata.json"), "utf8"),
    );
    expect(metadata.version).toBe(1);
    expect(metadata.changed).toBe(false);
    expect(metadata.tree).toBe(runGit(fixture.root, ["rev-parse", "HEAD^{tree}"]));
    expect(await readFile(join(options.artifactDirectory, "skills-update.patch"), "utf8")).toBe("");
  });

  test("captures changed and untracked generated files at a nested root", async () => {
    const fixture = await makeRepository("paddy");
    const options = await refreshOptions(fixture);
    const result = await refreshProjectSkills(options, {
      runSkills: async () => {
        await writeFile(join(fixture.skillDirectory, "reference.md"), "updated\n");
        await writeFile(join(fixture.skillDirectory, "binary ü\n.bin"), Buffer.from([0, 255, 1]));
        await writeInventory(fixture.projectRoot, fixture.skillName);
        return { status: 0, output: "Updated 1 skill" };
      },
    });

    expect(result.changed).toBe(true);
    expect(result.changedPaths).toContain(
      "paddy/.agents/skills/example-skill/reference.md",
    );
    expect(result.scopedPaths).toEqual([
      "paddy/.agents/skills",
      "paddy/skills-lock.json",
    ]);
    const patch = await readFile(
      join(options.artifactDirectory, "skills-update.patch"),
      "utf8",
    );
    expect(patch).toContain("reference.md");
    expect(patch).toContain("skills-lock.json");
    expect(runGit(fixture.root, ["diff", "--cached", "--name-only"])).toBe("");

    const applyDirectory = await realpath(
      await mkdtemp(join(tmpdir(), "kgr-skills-apply-test-")),
    );
    temporaryDirectories.push(applyDirectory);
    runGit(applyDirectory, ["clone", fixture.root, "."]);
    runGit(applyDirectory, [
      "apply",
      "--index",
      "--binary",
      join(options.artifactDirectory, "skills-update.patch"),
    ]);
    await expect(
      inspectInventory(join(applyDirectory, "paddy")),
    ).resolves.toBeDefined();
    expect(
      await readFile(
        join(
          applyDirectory,
          "paddy/.agents/skills/example-skill/reference.md",
        ),
        "utf8",
      ),
    ).toBe("updated\n");
    expect(await readFile(join(applyDirectory, "paddy/.agents/skills/example-skill/binary ü\n.bin"))).toEqual(Buffer.from([0, 255, 1]));
  });

  async function withFakeNpx<T>(
    fixture: Awaited<ReturnType<typeof makeRepository>>,
    referenceText: string,
    buildScript: (staged: string) => string[],
    envOverrides: Record<string, string | undefined>,
    runTest: () => Promise<T>,
  ): Promise<T> {
    const scratch = await realpath(
      await mkdtemp(join(tmpdir(), "kgr-skills-npx-test-")),
    );
    temporaryDirectories.push(scratch);
    const fakeBin = join(scratch, "bin");
    const staged = join(scratch, "staged");
    await mkdir(fakeBin);
    const stagedSkill = join(staged, ".agents", "skills", fixture.skillName);
    await mkdir(stagedSkill, { recursive: true });
    await writeFile(
      join(stagedSkill, "SKILL.md"),
      await readFile(join(fixture.skillDirectory, "SKILL.md"), "utf8"),
    );
    await writeFile(join(stagedSkill, "reference.md"), referenceText);
    await writeInventory(staged, fixture.skillName);
    const fakeNpx = join(fakeBin, "npx");
    await writeFile(fakeNpx, `${buildScript(staged).join("\n")}\n`);
    await chmod(fakeNpx, 0o755);

    const keys = new Set(["PATH", "HOME", "CODEX_HOME", ...Object.keys(envOverrides)]);
    const previous: Record<string, string | undefined> = {};
    for (const key of keys) {
      previous[key] = process.env[key];
    }
    process.env.PATH = `${fakeBin}:${previous.PATH}`;
    for (const [key, value] of Object.entries(envOverrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      return await runTest();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  test("keeps the real CLI on the canonical inventory when no agent home exists", async () => {
    // Models a hosted runner with an empty HOME and no CODEX_HOME: the runner
    // supplies an empty CODEX_HOME inside its isolated staging directory so
    // Codex is detected and updates land in .agents/skills.
    const fixture = await makeRepository();
    const options = await refreshOptions(fixture);
    const emptyHome = await realpath(await mkdtemp(join(tmpdir(), "kgr-empty-home-")));
    temporaryDirectories.push(emptyHome);
    await withFakeNpx(
      fixture,
      "refreshed\n",
      (staged) => [
        "#!/bin/sh",
        'if [ -d "${CODEX_HOME:-$HOME/.codex}" ]; then',
        `  cp -R '${staged}/.agents' . && cp '${staged}/skills-lock.json' skills-lock.json`,
        "  echo 'Updated 1 skill(s)'",
        "else",
        "  echo 'CODEX_HOME missing' >&2",
        "  exit 1",
        "fi",
      ],
      { HOME: emptyHome, CODEX_HOME: undefined },
      async () => {
        const result = await refreshProjectSkills(options);
        expect(result.changed).toBe(true);
        expect(result.changedPaths.sort()).toEqual([
          `.agents/skills/${fixture.skillName}/reference.md`,
          "skills-lock.json",
        ]);
      },
    );
  });

  test("isolates the CLI from project-detected agents, session env vars, and host agent homes while forwarding user config", async () => {
    // Models a repository with `agent/` + `package.json` depending on `eve`,
    // host agent directories (`~/.factory`, `~/.claude`, `$XDG_CONFIG_HOME/goose`),
    // and session-detector env vars (`CLAUDECODE`), plus user npm/git/gh config.
    const fixture = await makeRepository();
    await mkdir(join(fixture.projectRoot, "agent"), { recursive: true });
    await writeFile(
      join(fixture.projectRoot, "package.json"),
      `${JSON.stringify({ name: "eve-consumer", dependencies: { eve: "^1.0.0" } }, null, 2)}\n`,
    );
    runGit(fixture.root, ["add", "package.json"]);
    runGit(fixture.root, ["commit", "--message", "test: add eve dependency"]);

    const options = await refreshOptions(fixture);
    const hostHome = await realpath(await mkdtemp(join(tmpdir(), "kgr-host-home-")));
    temporaryDirectories.push(hostHome);
    const hostConfig = join(hostHome, ".config");
    await mkdir(join(hostHome, ".factory"), { recursive: true });
    await mkdir(join(hostHome, ".claude"), { recursive: true });
    await mkdir(join(hostConfig, "goose"), { recursive: true });
    await mkdir(join(hostConfig, "gh"), { recursive: true });
    await writeFile(join(hostHome, ".npmrc"), "registry=https://registry.npmjs.org/\n");
    await writeFile(join(hostHome, ".gitconfig"), "[user]\n\tname = Example\n");
    const envReport = join(hostHome, "env-report.txt");

    await withFakeNpx(
      fixture,
      "refreshed-for-eve-repo\n",
      (staged) => [
        "#!/bin/sh",
        'if [ -d "agent" ] && grep -q \'"eve"\' package.json 2>/dev/null; then',
        `  mkdir -p agent/skills/${fixture.skillName}`,
        "  exit 0",
        "fi",
        'if [ -d "$HOME/.factory" ] || [ -d "${CLAUDE_CONFIG_DIR:-}" ] || [ -d "$XDG_CONFIG_HOME/goose" ] || [ -n "${CLAUDECODE:-}" ]; then',
        `  mkdir -p .factory/skills/${fixture.skillName}`,
        "  exit 0",
        "fi",
        `printf 'cache=%s\\nnpmrc=%s\\ngit=%s\\ngh=%s\\n' "$npm_config_cache" "$npm_config_userconfig" "$GIT_CONFIG_GLOBAL" "$GH_CONFIG_DIR" > '${envReport}'`,
        'if [ -d "${CODEX_HOME:-$HOME/.codex}" ]; then',
        `  cp -R '${staged}/.agents' . && cp '${staged}/skills-lock.json' skills-lock.json`,
        "  echo 'Updated 1 skill(s)'",
        "  exit 0",
        "fi",
        "echo 'No universal agent detected' >&2",
        "exit 1",
      ],
      {
        HOME: hostHome,
        XDG_CONFIG_HOME: hostConfig,
        CLAUDE_CONFIG_DIR: join(hostHome, ".claude"),
        CLAUDECODE: "1",
        CODEX_HOME: undefined,
        npm_config_cache: undefined,
        NPM_CONFIG_CACHE: undefined,
        npm_config_userconfig: undefined,
        NPM_CONFIG_USERCONFIG: undefined,
        GIT_CONFIG_GLOBAL: undefined,
        GH_CONFIG_DIR: undefined,
      },
      async () => {
        const result = await refreshProjectSkills(options);
        expect(result.changed).toBe(true);
        expect(result.changedPaths.sort()).toEqual([
          `.agents/skills/${fixture.skillName}/reference.md`,
          "skills-lock.json",
        ]);
        expect(
          await readFile(join(fixture.skillDirectory, "reference.md"), "utf8"),
        ).toBe("refreshed-for-eve-repo\n");
        expect(await readFile(envReport, "utf8")).toBe([
          `cache=${join(hostHome, ".npm")}`,
          `npmrc=${join(hostHome, ".npmrc")}`,
          `git=${join(hostHome, ".gitconfig")}`,
          `gh=${join(hostConfig, "gh")}`,
          "",
        ].join("\n"));
      },
    );
  });

  test("preserves upstream deletion blocking through the isolated runner", async () => {
    const fixture = await makeRepository();
    const options = await refreshOptions(fixture);
    await withFakeNpx(
      fixture,
      "unused\n",
      () => [
        "#!/bin/sh",
        "echo 'The following skills appear to have been deleted upstream:'",
        `echo '  - ${fixture.skillName}'`,
        "exit 0",
      ],
      { CODEX_HOME: undefined },
      async () => {
        await expect(refreshProjectSkills(options)).rejects.toThrow(
          `Project inventory is blocked by deleted or renamed upstream skills: ${fixture.skillName}`,
        );
      },
    );
  });

  test("fails closed when the CLI writes stray paths, removes canonical files, or replaces them with symlinks", async () => {
    for (const scenario of [
      {
        name: "stray top-level directory",
        extra: "mkdir -p .zcode && printf 'x\\n' > .zcode/x",
        expected: "Skills CLI wrote outside .agents/skills and skills-lock.json in its isolated workspace: .zcode",
      },
      {
        name: "stray file inside .agents",
        extra: "printf 'x\\n' > .agents/other",
        expected: "Skills CLI wrote outside .agents/skills and skills-lock.json in its isolated workspace: .agents/other",
      },
      {
        name: "deleted lockfile",
        extra: "rm -f skills-lock.json",
        expected: "Skills CLI removed .agents/skills or skills-lock.json in its isolated workspace",
      },
      {
        name: "deleted skills directory",
        extra: "rm -rf .agents/skills",
        expected: "Skills CLI removed .agents/skills or skills-lock.json in its isolated workspace",
      },
      {
        name: "symlinked skills directory",
        extra: "rm -rf .agents/skills && ln -s . .agents/skills",
        expected: "Skills CLI removed .agents/skills or skills-lock.json in its isolated workspace",
      },
    ]) {
      const fixture = await makeRepository();
      const options = await refreshOptions(fixture);
      await withFakeNpx(
        fixture,
        "should-not-land\n",
        (staged) => [
          "#!/bin/sh",
          `cp -R '${staged}/.agents' . && cp '${staged}/skills-lock.json' skills-lock.json`,
          scenario.extra,
          "exit 0",
        ],
        { CODEX_HOME: undefined },
        async () => {
          await expect(refreshProjectSkills(options)).rejects.toThrow(scenario.expected);
          expect(existsSync(join(fixture.skillDirectory, "reference.md"))).toBe(false);
          expect(runGit(fixture.root, ["status", "--porcelain"])).toBe("");
        },
      );
    }
  });

  test("normalizes canonical hashes only when enabled", async () => {
    const fixture = await makeRepository();
    const lockPath = join(fixture.projectRoot, "skills-lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock.skills[fixture.skillName].computedHash = "0".repeat(64);
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    runGit(fixture.root, ["add", "."]);
    runGit(fixture.root, ["commit", "--message", "test: add invalid hash"]);
    const offOptions = await refreshOptions(fixture);
    await expect(
      refreshProjectSkills(offOptions, {
        runSkills: () => ({ status: 0, output: "no change" }),
      }),
    ).rejects.toThrow("Canonical content hash mismatch");

    const onOptions = {
      ...(await refreshOptions(fixture)),
      normalizeLockHashes: true,
    };
    const result = await refreshProjectSkills(onOptions, {
      runSkills: () => ({ status: 0, output: "no change" }),
    });
    expect(result.changed).toBe(true);
    await expect(inspectInventory(fixture.projectRoot)).resolves.toBeDefined();
  });

  test("blocks deleted skills and narrowly repairs find-skills", async () => {
    const warning = `Warning: The following skills from vercel-labs/skills appear to have been deleted upstream:\n  • find-skills\nSkipping deletion in non-interactive mode.`;
    expect(parseDeletedSkillWarnings(warning)).toEqual(["find-skills"]);

    const blocked = await makeRepository(".", "find-skills");
    const blockedOptions = await refreshOptions(blocked);
    await expect(
      refreshProjectSkills(blockedOptions, {
        runSkills: () => ({ status: 0, output: warning }),
      }),
    ).rejects.toThrow("blocked by deleted or renamed upstream skills");

    const repaired = await makeRepository(".", "find-skills");
    const repairedOptions = {
      ...(await refreshOptions(repaired)),
      repairFindSkills: true,
    };
    const calls: string[][] = [];
    await refreshProjectSkills(repairedOptions, {
      runSkills: (args: string[]) => {
        calls.push(args);
        return {
          status: 0,
          output: calls.length === 1 ? warning : "Installed find-skills",
        };
      },
    });
    expect(calls[0]).toEqual(["update", "--project", "--yes"]);
    expect(calls[1]).toContain("--full-depth");
    expect(calls[1]).not.toContain("-g");
  });

  test("fails closed when deletion discovery degrades with status zero", async () => {
    const degraded =
      "✗ Failed to check for deleted skills from vercel-labs/skills";
    const ansiDegraded =
      "\x1b[2m✗ Failed to check for deleted skills from vercel-labs/skills\x1b[0m";
    expect(parseDeletionCheckFailures(degraded)).toEqual([
      "vercel-labs/skills",
    ]);
    expect(parseDeletionCheckFailures(ansiDegraded)).toEqual([
      "vercel-labs/skills",
    ]);
    expect(
      parseDeletionCheckFailures(
        "Unable to verify deleted skills for example/skills.",
      ),
    ).toEqual(["example/skills"]);
    expect(
      parseDeletionCheckFailures(
        "Could not check for deleted skills from example/other",
      ),
    ).toEqual(["example/other"]);

    const fixture = await makeRepository();
    await expect(
      refreshProjectSkills(await refreshOptions(fixture), {
        runSkills: () => ({ output: degraded, status: 0 }),
      }),
    ).rejects.toThrow("could not verify upstream deletions");
  });

  test("rejects same-name source identity redirects", async () => {
    const mutations = [
      { source: "example/redirected" },
      { sourceType: "git" },
      { skillPath: "moved/example-skill/SKILL.md" },
    ];

    for (const mutation of mutations) {
      const fixture = await makeRepository();
      const lockPath = join(fixture.projectRoot, "skills-lock.json");
      await expect(
        refreshProjectSkills(await refreshOptions(fixture), {
          runSkills: async () => {
            const lock = JSON.parse(await readFile(lockPath, "utf8"));
            Object.assign(lock.skills[fixture.skillName], mutation);
            await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
            return { output: "Updated 1 skill", status: 0 };
          },
        }),
      ).rejects.toThrow("changed source identity");
    }
  });

  test("refreshes locked skills around a project-authored skill it never changes", async () => {
    const fixture = await makeRepository();
    await addProjectAuthoredSkill(fixture);
    const result = await refreshProjectSkills(await refreshOptions(fixture), {
      runSkills: async () => {
        await writeFile(join(fixture.skillDirectory, "reference.md"), "refreshed\n");
        await writeInventory(fixture.projectRoot, fixture.skillName);
        return { status: 0, output: "Updated 1 skill" };
      },
    });
    expect(result.changedPaths).toEqual([
      ".agents/skills/example-skill/reference.md",
      "skills-lock.json",
    ]);

    const edited = await makeRepository();
    const house = await addProjectAuthoredSkill(edited);
    await expect(
      refreshProjectSkills(await refreshOptions(edited), {
        runSkills: async () => {
          await writeFile(join(house, "SKILL.md"), "overwritten\n");
          return { status: 0, output: "Updated 1 skill" };
        },
      }),
    ).rejects.toThrow("changed project-authored skills: .agents/skills/house-skill/SKILL.md");

    const added = await makeRepository();
    await expect(
      refreshProjectSkills(await refreshOptions(added), {
        runSkills: async () => {
          const stray = join(added.projectRoot, ".agents", "skills", "stray-skill");
          await mkdir(stray, { recursive: true });
          await writeFile(join(stray, "SKILL.md"), "stray\n");
          return { status: 0, output: "Updated 1 skill" };
        },
      }),
    ).rejects.toThrow("changed the project skill inventory");
  });

  test("publishes beside a project-authored skill and rejects an artifact that edits it", async () => {
    const publication = await makePublication(".", { projectAuthored: true });
    const { options, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      const result = await publishProjectSkills(options);
      expect(result.pullRequestUrl).toBe("https://example.test/pull/1");
      expect(runGit(bareRemote, ["diff", "--name-only", "main", options.branch])).not.toContain("house-skill");
    });

    const tamperings: [string, (projectRoot: string) => Promise<void>, string][] = [
      [".", async (projectRoot) => {
        await writeFile(join(projectRoot, ".agents/skills/house-skill/SKILL.md"), "tampered\n");
      }, "changed project-authored skills"],
      ["paddy", async (projectRoot) => {
        await writeFile(join(projectRoot, ".agents/skills/house-skill/SKILL.md"), "tampered\n");
      }, "changed project-authored skills: paddy/.agents/skills/house-skill/SKILL.md"],
      [".", async (projectRoot) => {
        const stray = join(projectRoot, ".agents/skills/stray-skill");
        await mkdir(stray, { recursive: true });
        await writeFile(join(stray, "SKILL.md"), "stray\n");
      }, "changed the project-authored skill inventory"],
      [".", async (projectRoot) => {
        const house = join(projectRoot, ".agents/skills/house-skill");
        const lockPath = join(projectRoot, "skills-lock.json");
        const lock = JSON.parse(await readFile(lockPath, "utf8"));
        lock.skills["house-skill"] = {
          source: "example/skills",
          sourceType: "github",
          skillPath: "skills/house-skill/SKILL.md",
          computedHash: await computeCliCompatibleSkillHash(house),
        };
        await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
      }, "changed the project-authored skill inventory"],
    ];
    for (const [skillsRoot, tamper, message] of tamperings) {
      const tampered = await makePublication(skillsRoot, { projectAuthored: true });
      await tamper(tampered.fixture.projectRoot);
      await writeTamperedArtifact(tampered.fixture, tampered.options.artifactDirectory);
      await withFakeGh(tampered, async () => {
        await expect(publishProjectSkills(tampered.options)).rejects.toThrow(message);
        expect(runGit(tampered.bareRemote, ["branch", "--list", tampered.options.branch])).toBe("");
      });
    }
  });

  test("keeps project-authored changes out of the PR diff and refuses branch edits to them", async () => {
    const publication = await makePublication(".", { projectAuthored: true });
    const { options, fixture, bareRemote } = publication;
    const cycle = async (update: string) => {
      runGit(fixture.root, ["restore", "."]);
      runGit(fixture.root, ["clean", "-fd"]);
      runGit(fixture.root, ["pull", "--ff-only", "origin", "main"]);
      await refreshProjectSkills({ ...(await refreshOptions(fixture)), artifactDirectory: options.artifactDirectory }, {
        runSkills: async () => {
          await writeFile(join(fixture.skillDirectory, "reference.md"), update);
          await writeInventory(fixture.projectRoot, fixture.skillName);
          return { status: 0, output: "Updated 1 skill" };
        },
      });
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      runGit(options.repositoryRoot, ["fetch", "origin", "main"]);
      runGit(options.repositoryRoot, ["switch", "--detach", "origin/main"]);
      return publishProjectSkills(options);
    };
    await withFakeGh(publication, async () => {
      await publishProjectSkills(options);
      const house = join(options.repositoryRoot, ".agents/skills/house-skill/SKILL.md");
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      await writeFile(house, "edited on main\n");
      runGit(options.repositoryRoot, ["commit", "-am", "test: edit project-authored skill on main"]);
      runGit(options.repositoryRoot, ["push", "origin", "HEAD:main"]);
      await cycle("second\n");
      await cycle("third\n");
      expect(runGit(bareRemote, ["diff", "--name-only", `main...${options.branch}`])).not.toContain("house-skill");

      runGit(options.repositoryRoot, ["switch", options.branch]);
      await writeFile(house, "edited on the automation branch\n");
      runGit(options.repositoryRoot, ["commit", "-am", "test: edit project-authored skill on the branch"]);
      runGit(options.repositoryRoot, ["push", "origin", options.branch]);
      const original = runGit(bareRemote, ["rev-parse", options.branch]);
      await expect(cycle("fourth\n")).rejects.toThrow("Existing PR branch contains files outside");
      expect(runGit(bareRemote, ["rev-parse", options.branch])).toBe(original);
    });
  });

  test("publishes a new draft branch and reuses an unchanged existing branch", async () => {
    const publication = await makePublication();
    const { options, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      const first = await publishProjectSkills(options);
      expect(first.pullRequestUrl).toBe("https://example.test/pull/1");
      expect(runGit(bareRemote, ["rev-parse", `refs/heads/${options.branch}^`])).toBe(
        runGit(bareRemote, ["rev-parse", "refs/heads/main"]),
      );
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      const second = await publishProjectSkills(options);
      expect(second.headSha).toBe(first.headSha);
    });
  });

  test("returns a ready pull request to draft only when it gets new content", async () => {
    const publication = await makePublication();
    const { options, fixture, bareRemote } = publication;
    const readyList = JSON.stringify([{ number: 7, url: "https://example.test/pull/7", isDraft: false }]);
    const draftList = JSON.stringify([{ number: 7, url: "https://example.test/pull/7", isDraft: true }]);
    await withFakeGh(publication, async () => {
      const readyCalls = async () => (await ghCalls(publication)).filter((call) => call.startsWith("pr ready"));
      const first = await publishProjectSkills(options);
      expect(first.pushed).toBe(true);
      expect(first.returnedToDraft).toBe(true);
      expect(await readyCalls()).toEqual(["pr ready --undo https://example.test/pull/7"]);

      // The same artifact again adds no commit, so a ready pull request stays ready.
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      const unchanged = await publishProjectSkills(options);
      expect(unchanged.pushed).toBe(false);
      expect(unchanged.returnedToDraft).toBe(false);
      expect(await readyCalls()).toHaveLength(1);

      // New generated content goes back to review as a draft.
      runGit(fixture.root, ["restore", "."]);
      await rm(join(fixture.skillDirectory, "reference.md"));
      await refreshProjectSkills({ ...(await refreshOptions(fixture)), artifactDirectory: options.artifactDirectory }, {
        runSkills: async () => {
          await writeFile(join(fixture.skillDirectory, "replacement.md"), "second update\n");
          await writeInventory(fixture.projectRoot, fixture.skillName);
          return { status: 0, output: "Updated 1 skill" };
        },
      });
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      const second = await publishProjectSkills(options);
      expect(runGit(bareRemote, ["rev-parse", `${second.headSha}^`])).toBe(first.headSha);
      expect(second.pushed).toBe(true);
      expect(second.returnedToDraft).toBe(true);
      expect(await readyCalls()).toHaveLength(2);
    }, { GH_PR_LIST: readyList });

    // A pull request that is already a draft is left alone.
    const draft = await makePublication();
    await withFakeGh(draft, async () => {
      await publishProjectSkills(draft.options);
      expect((await ghCalls(draft)).filter((call) => call.startsWith("pr ready"))).toEqual([]);
    }, { GH_PR_LIST: draftList });
  });

  test("returns the pull request to draft before pushing, so a failed return is retried", async () => {
    const publication = await makePublication();
    const { options, fixture, bareRemote } = publication;
    const readyList = JSON.stringify([{ number: 7, url: "https://example.test/pull/7", isDraft: false }]);
    await withFakeGh(publication, async () => {
      const first = await publishProjectSkills({ ...options });
      runGit(fixture.root, ["restore", "."]);
      await rm(join(fixture.skillDirectory, "reference.md"));
      await refreshProjectSkills({ ...(await refreshOptions(fixture)), artifactDirectory: options.artifactDirectory }, {
        runSkills: async () => {
          await writeFile(join(fixture.skillDirectory, "replacement.md"), "second update\n");
          await writeInventory(fixture.projectRoot, fixture.skillName);
          return { status: 0, output: "Updated 1 skill" };
        },
      });
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      await withFakeGh(publication, async () => {
        await expect(publishProjectSkills(options)).rejects.toThrow("cannot convert");
      }, { GH_FAIL_READY: "1" });
      expect(runGit(bareRemote, ["rev-parse", options.branch])).toBe(first.headSha);
      runGit(options.repositoryRoot, ["switch", "--detach", "--force", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      const retried = await publishProjectSkills(options);
      expect(retried.pushed).toBe(true);
      expect(retried.returnedToDraft).toBe(true);
      expect(runGit(bareRemote, ["rev-parse", options.branch])).toBe(retried.headSha);
    }, { GH_PR_LIST: readyList });
  });

  test("publishes nested inventories and rejects a different configured root", async () => {
    const publication = await makePublication("paddy");
    await withFakeGh(publication, async () => {
      await expect(publishProjectSkills({ ...publication.options, skillsRoot: "." })).rejects.toThrow("metadata is invalid");
      const result = await publishProjectSkills(publication.options);
      expect(result.pullRequestUrl).toBe("https://example.test/pull/1");
      expect(await readFile(join(publication.options.repositoryRoot, "paddy/.agents/skills/example-skill/reference.md"), "utf8")).toBe("published\n");
    });
  });

  test("updates an existing branch by a descendant commit and removes stale generated files", async () => {
    const publication = await makePublication();
    const { options, fixture, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      const first = await publishProjectSkills(options);
      runGit(fixture.root, ["restore", "."]);
      await rm(join(fixture.skillDirectory, "reference.md"));
      await refreshProjectSkills({ ...(await refreshOptions(fixture)), artifactDirectory: options.artifactDirectory }, {
        runSkills: async () => {
          await writeFile(join(fixture.skillDirectory, "replacement.md"), "second update\n");
          await writeInventory(fixture.projectRoot, fixture.skillName);
          return { status: 0, output: "Updated 1 skill" };
        },
      });
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      const second = await publishProjectSkills(options);
      expect(runGit(bareRemote, ["rev-parse", `${second.headSha}^`])).toBe(first.headSha);
      expect(runGit(bareRemote, ["ls-tree", "-r", "--name-only", second.headSha])).not.toContain("reference.md");
      expect(await readFile(join(options.repositoryRoot, ".agents/skills/example-skill/replacement.md"), "utf8")).toBe("second update\n");
    });
  });

  test.each([
    "Maintainer <dev@example.com>",
    "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>",
  ])("preserves a manual commit inside generated paths even if authored by %s", async (author) => {
    const publication = await makePublication();
    const { options, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      await publishProjectSkills(options);
      const file = join(options.repositoryRoot, ".agents/skills/example-skill/reference.md");
      await writeFile(file, "manual work\n");
      runGit(options.repositoryRoot, ["commit", `--author=${author}`, "-am", "edit"]);
      runGit(options.repositoryRoot, ["push", "origin", options.branch]);
      const original = runGit(bareRemote, ["rev-parse", options.branch]);
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      await expect(publishProjectSkills(options)).rejects.toThrow("manual commits");
      expect(runGit(bareRemote, ["rev-parse", options.branch])).toBe(original);
    });
  });

  test("fails the publication when GitHub reports a conflict on the pushed head", async () => {
    const publication = await makePublication();
    await withFakeGh(publication, async () => {
      await expect(publishProjectSkills(publication.options)).rejects.toThrow("CONFLICTING");
      const summary = await readFile(publication.options.summaryPath, "utf8");
      const head = runGit(publication.bareRemote, ["rev-parse", publication.options.branch]);
      expect(summary).toContain(`${head}: CONFLICTING`);
    }, { GH_CONFLICT: "1" });
  });

  test("a dirty state overrides mergeable and an unknown state is retried", async () => {
    const dirty = await makePublication();
    await withFakeGh(dirty, async () => {
      await expect(publishProjectSkills(dirty.options)).rejects.toThrow("CONFLICTING");
    }, { GH_DIRTY: "1" });
    const pending = await makePublication();
    const marker = join(pending.fakeBin, "unknown");
    await writeFile(marker, "");
    await withFakeGh(pending, async () => {
      await publishProjectSkills(pending.options);
      expect((await ghCalls(pending)).filter((call) => call.startsWith("pr view"))).toHaveLength(2);
    }, { GH_UNKNOWN: marker });
  });

  test("a refresh never retargets a branch for a different base", async () => {
    const fixture = await makePublication();
    const other = { url: "https://example.test/pull/3", baseRefName: "release", isDraft: false };
    await withFakeGh(fixture, async () => {
      await expect(publishProjectSkills(fixture.options)).rejects.toThrow("target its default branch");
      expect((await ghCalls(fixture)).every((call) => call.startsWith("pr list"))).toBe(true);
      expect(runGit(fixture.bareRemote, ["branch", "--list", fixture.options.branch])).toBe("");
    }, { KGR_DEFAULT_BRANCH: "main", GH_PR_LIST: JSON.stringify([other]) });
  });

  test("preserves an existing branch containing foreign changes", async () => {
    const publication = await makePublication();
    const { options, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      await publishProjectSkills(options);
      await writeFile(join(options.repositoryRoot, "foreign.txt"), "manual work\n");
      runGit(options.repositoryRoot, ["add", "foreign.txt"]);
      runGit(options.repositoryRoot, ["commit", "-m", "test: manual work"]);
      runGit(options.repositoryRoot, ["push", "origin", options.branch]);
      const original = runGit(bareRemote, ["rev-parse", options.branch]);
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      await expect(publishProjectSkills(options)).rejects.toThrow("Existing PR branch contains files outside");
      expect(runGit(bareRemote, ["rev-parse", options.branch])).toBe(original);
    });
  });

  test("regenerates the AGENTS.md skills block in the refresh and publishes it", async () => {
    const publication = await makePublication("paddy", { declareRole: true, agents: "# House rules\n" });
    const { options, bareRemote } = publication;
    const patch = await readFile(join(options.artifactDirectory, "skills-update.patch"), "utf8");
    expect(patch).toContain("paddy/AGENTS.md");
    await withFakeGh(publication, async () => {
      await publishProjectSkills(options);
      const published = runGit(bareRemote, ["show", `${options.branch}:paddy/AGENTS.md`]);
      expect(published.startsWith("# House rules\n\n<!-- known-good-route:agents:begin -->")).toBe(true);
      expect(published).toContain("- Start with `/example-skill`: Run the invented example.");
    });
  });

  test("rejects an artifact that edits AGENTS.md outside the generated block", async () => {
    const publication = await makePublication(".", { declareRole: true, agents: "# House rules\n" });
    const { options, fixture, bareRemote } = publication;
    const agentsPath = join(fixture.projectRoot, "AGENTS.md");
    await writeFile(agentsPath, (await readFile(agentsPath, "utf8")).replace("# House rules", "# Rewritten rules"));
    await writeTamperedArtifact(fixture, options.artifactDirectory);
    await withFakeGh(publication, async () => {
      await expect(publishProjectSkills(options)).rejects.toThrow("changed AGENTS.md beyond the generated skills block");
      expect(runGit(bareRemote, ["branch", "--list", options.branch])).toBe("");
    });
  });

  test("refreshes a conflicting draft on the new base and keeps its hand-written AGENTS.md text", async () => {
    const publication = await makePublication(".", { declareRole: true, agents: "# House rules\n" });
    const { options, fixture, bareRemote } = publication;
    await withFakeGh(publication, async () => {
      await publishProjectSkills(options);
      runGit(options.repositoryRoot, ["switch", "--detach", "main"]);
      await writeFile(join(options.repositoryRoot, "AGENTS.md"), "# House rules\n\nEdited on main.\n");
      // Another refresh on main added the same file and changed the lock.
      const skillDirectory = join(options.repositoryRoot, ".agents/skills/example-skill");
      await writeFile(join(skillDirectory, "reference.md"), "intervening update\n");
      await writeInventory(options.repositoryRoot, "example-skill");
      runGit(options.repositoryRoot, ["add", "."]);
      runGit(options.repositoryRoot, ["commit", "-m", "test: intervening refresh on main"]);
      runGit(options.repositoryRoot, ["push", "origin", "HEAD:main"]);

      runGit(fixture.root, ["restore", "."]);
      runGit(fixture.root, ["clean", "-fd"]);
      runGit(fixture.root, ["pull", "--ff-only", "origin", "main"]);
      await refreshProjectSkills({ ...(await refreshOptions(fixture)), artifactDirectory: options.artifactDirectory }, {
        runSkills: async () => {
          await writeFile(join(fixture.skillDirectory, "reference.md"), "second\n");
          await declareEntryPoint(fixture);
          await writeInventory(fixture.projectRoot, fixture.skillName);
          return { status: 0, output: "Updated 1 skill" };
        },
      });
      runGit(options.repositoryRoot, ["branch", "-D", options.branch]);
      runGit(options.repositoryRoot, ["fetch", "origin", "main"]);
      runGit(options.repositoryRoot, ["switch", "--detach", "origin/main"]);
      const draft = { number: 1, url: "https://example.test/pull/1", isDraft: true };
      const stale = join(publication.fakeBin, "stale");
      await writeFile(stale, "");
      // The first mergeability response still describes the old, conflicting head.
      await withFakeGh(publication, async () => {
        const refreshed = await publishProjectSkills(options);
        expect(refreshed.pullRequestUrl).toBe(draft.url);
        expect(refreshed.returnedToDraft).toBe(false);
      }, { GH_PR_LIST: JSON.stringify([draft]), GH_STALE: stale });
      const calls = await ghCalls(publication);
      expect(calls.filter((call) => call.startsWith("pr create"))).toHaveLength(1);
      expect(calls.filter((call) => call.startsWith(`pr edit ${draft.url}`))).toHaveLength(1);
      expect(calls.filter((call) => call.startsWith("pr view"))).toHaveLength(3);

      const branchAgents = runGit(bareRemote, ["show", `${options.branch}:AGENTS.md`]);
      const base = runGit(bareRemote, ["rev-parse", "main"]);
      expect(runGit(bareRemote, ["merge-base", "main", options.branch])).toBe(base);
      expect(runGit(bareRemote, ["diff", "main..." + options.branch, "--", "AGENTS.md"]))
        .not.toContain("+Edited on main.");
      expect(branchAgents).toContain("Edited on main.");
      expect(branchAgents).toContain("- Start with `/example-skill`: Run the invented example.");
      expect(runGit(bareRemote, ["show", `${options.branch}:.agents/skills/example-skill/reference.md`])).toBe("second");
    });
  });

  test("rejects a patch with unrelated files before publishing", async () => {
    const publication = await makePublication();
    const { options, fixture, bareRemote } = publication;
    await writeFile(join(fixture.root, "unrelated.txt"), "unexpected\n");
    runGit(fixture.root, ["add", "-A"]);
    await writeFile(join(options.artifactDirectory, "skills-update.patch"),
      runGit(fixture.root, ["diff", "--cached", "--binary", "--full-index", "HEAD"]) + "\n");
    await withFakeGh(publication, async () => {
      await expect(publishProjectSkills(options)).rejects.toThrow("outside its generated scope");
      expect(runGit(bareRemote, ["branch", "--list", options.branch])).toBe("");
    });
  });

  test("rejects file-mode changes absent from the refresh snapshot", async () => {
    const publication = await makePublication();
    const { options, fixture, bareRemote } = publication;
    runGit(fixture.root, ["add", "-A"]);
    runGit(fixture.root, ["update-index", "--chmod=+x", ".agents/skills/example-skill/SKILL.md"]);
    await writeFile(join(options.artifactDirectory, "skills-update.patch"),
      runGit(fixture.root, ["diff", "--cached", "--binary", "--full-index", "HEAD"]) + "\n");
    await withFakeGh(publication, async () => {
      await expect(publishProjectSkills(options)).rejects.toThrow("does not match the snapshot");
      expect(runGit(bareRemote, ["branch", "--list", options.branch])).toBe("");
    });
  });

});

describe("blocked-refresh report", () => {
  async function ghFixture() {
    const fakeBin = await realpath(await mkdtemp(join(tmpdir(), "kgr-skills-gh-test-")));
    temporaryDirectories.push(fakeBin);
    await writeFile(
      join(fakeBin, "gh"),
      [
        "#!/bin/sh",
        'printf \'%s\\036\' "$*" >> "$(dirname "$0")/gh.log"',
        'case "$1 $2" in',
        '  "pr list") printf \'%s\\n\' "${GH_PR_LIST:-[]}" ;;',
        '  "run list") printf \'%s\\n\' "${GH_RUN_LIST:-[]}" ;;',
        '  "api repos/"*) case "$2" in',
        '    *check-suites*) if [ -n "$GH_SUITES" ]; then printf \'%s\\n\' "$GH_SUITES"; else echo \'{"check_suites":[]}\'; fi ;;',
        '    *) if [ -n "$GH_RUNS" ]; then printf \'%s\\n\' "$GH_RUNS"; else echo \'{"workflow_runs":[]}\'; fi ;;',
        '  esac ;;',
        '  "issue list") if [ -n "$GH_ISSUES_DISABLED" ]; then echo "the \'owner/repo\' repository has disabled issues" >&2; exit 1; fi; printf \'%s\\n\' "${GH_ISSUE_LIST:-[]}" ;;',
        "  *) printf 'https://example.test/x\\n' ;;",
        "esac",
        "",
      ].join("\n"),
    );
    await chmod(join(fakeBin, "gh"), 0o755);
    return { fakeBin };
  }
  const branch = "automation/update-agent-skills";
  const headSha = "a".repeat(40);
  const runUrl = "https://example.test/runs/1";

  test("a repository with issues disabled neither opens nor closes an issue and does not fail the report", async () => {
    const disabled = await ghFixture();
    await withFakeGh(disabled, async () => {
      expect(await reportRun({ branch, failures: [], runUrl })).toEqual({ action: "unavailable" });
      expect(await reportRun({ branch, failures: [{ job: "refresh", reason: "blocked" }], runUrl })).toEqual({ action: "unavailable" });
      expect((await ghCalls(disabled)).every((call) => call.startsWith("issue list"))).toBe(true);
    }, { GH_ISSUES_DISABLED: "1" });
  });

  test("opens, updates and closes one issue per refresh branch", async () => {
    const title = blockedIssueTitle(branch);
    const failures = [{ job: "refresh", reason: "Project inventory is blocked by deleted or renamed upstream skills: software-engineering-excellence" }];

    const opened = await ghFixture();
    await withFakeGh(opened, async () => {
      expect(await reportRun({ branch, failures, runUrl })).toEqual({ action: "opened" });
      const [, create] = await ghCalls(opened);
      expect(create).toContain(`issue create --title ${title} --body`);
      expect(create).toContain("software-engineering-excellence");
      expect(create).toContain(runUrl);
      expect(create).toContain("maintain-project-skills");
      expect(create).toContain("migrate-a-deleted-or-renamed-skill");
    });

    const other = JSON.stringify([
      { number: 3, title: "Something else" },
      { number: 9, title: blockedIssueTitle("automation/other") },
    ]);
    const stillOpen = await ghFixture();
    await withFakeGh(stillOpen, async () => {
      expect(await reportRun({ branch, failures, runUrl })).toEqual({ action: "opened" });
      expect(await reportRun({ branch, failures: [], runUrl })).toEqual({ action: "none" });
      expect((await ghCalls(stillOpen)).some((call) => /^issue (edit|close)/.test(call))).toBe(false);
    }, { GH_ISSUE_LIST: other });

    const mine = JSON.stringify([{ number: 12, title }]);
    const updated = await ghFixture();
    await withFakeGh(updated, async () => {
      expect(await reportRun({ branch, failures, runUrl })).toEqual({ action: "updated", number: 12 });
      expect((await ghCalls(updated)).some((call) => call.startsWith("issue create"))).toBe(false);
      expect((await ghCalls(updated)).some((call) => call.startsWith("issue edit 12 --body"))).toBe(true);
    }, { GH_ISSUE_LIST: mine });

    const closed = await ghFixture();
    await withFakeGh(closed, async () => {
      expect(await reportRun({ branch, failures: [], runUrl })).toEqual({ action: "closed" });
      expect((await ghCalls(closed)).find((call) => call.startsWith("issue close"))).toContain("issue close 12 --reason completed");
    }, { GH_ISSUE_LIST: mine });
  });

  test("names the fix that matches the failing job", () => {
    expect(blockedFix({ job: "refresh", reason: "Automated refresh changed the project skill inventory" })).toContain("maintain-project-skills");
    const unverified = blockedFix({ job: "refresh", reason: "x could not verify upstream deletions for: a" });
    expect(unverified).toContain("No skill is known to be deleted");
    expect(unverified).not.toContain("/known-good-route:maintain-project-skills");
    expect(blockedFix({ job: "publish", reason: "Existing PR branch contains files outside" })).toContain("Diagnose a failed run");
    const noPullRequests = blockedFix({ job: "publish", reason: "pull request create failed: GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)" });
    expect(noPullRequests).toContain("Allow GitHub Actions to create and approve pull requests");
    expect(noPullRequests).toContain("can_approve_pull_request_reviews=true");
    expect(blockedFix({ job: "refresh", reason: "Other bot is not permitted to create or approve pull requests" })).not.toContain("Allow GitHub Actions");
    const noAppToken = blockedFix({ job: "publish", reason: 'Step "app-token" failed: no message; open the run log' });
    expect(noAppToken).toContain("App is installed on this repository");
    expect(noAppToken).toContain("**Pull requests**");
    expect(blockedFix({ job: "publish", reason: 'Step "publish" failed: app-token' })).not.toContain("App is installed");
    const isolated = blockedFix({
      job: "refresh",
      reason: "Skills CLI wrote outside .agents/skills and skills-lock.json in its isolated workspace: .zcode",
    });
    expect(isolated).toContain("isolated staging workspace");
    expect(isolated).toContain("calling workflow's `skills-cli-version`");
    expect(isolated).toContain("AGENT_DETECT_ENV_VARS");
  });

  test("keeps a fence in a failure message from ending the issue's code block", async () => {
    const gh = await ghFixture();
    await withFakeGh(gh, async () => {
      await reportRun({ branch, failures: [{ job: "refresh", reason: "bad ```name```" }], runUrl });
      const create = (await ghCalls(gh)).find((call) => call.startsWith("issue create")) ?? "";
      expect(create).toContain("bad \'\'\'name\'\'\'");
    });
  });

  test("an obsolete draft blocks recovery when the refresh has no new content", async () => {
    const gh = await ghFixture();
    const runtime = join(repositoryRoot, ".github/actions/update-project-skills/update-project-skills.mjs");
    const draft = { url: "https://example.test/pull/3", headRefOid: headSha, mergeable: "CONFLICTING" };
    const summary = join(gh.fakeBin, "summary.md");
    const result = spawnSync("node", [runtime, "report", "--branch", branch], {
      encoding: "utf8",
      env: {
        ...process.env, PATH: `${gh.fakeBin}:${process.env.PATH}`,
        GH_PR_LIST: JSON.stringify([draft]), GH_ISSUE_LIST: JSON.stringify([{ number: 12, title: blockedIssueTitle(branch) }]),
        KGR_REFRESH_RESULT: "success", KGR_PUBLISH_RESULT: "skipped", KGR_RUN_URL: runUrl, GITHUB_STEP_SUMMARY: summary,
      },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(draft.url);
    expect(await readFile(summary, "utf8")).toContain("CONFLICTING");
    const calls = await ghCalls(gh);
    expect(calls.some((call) => call.startsWith("issue edit 12"))).toBe(true);
    expect(calls.some((call) => call.startsWith("issue close"))).toBe(false);
    expect(calls.some((call) => call.startsWith("pr edit"))).toBe(false);
  });

  test("the report entrypoint stays green with issues disabled and says which case it is", async () => {
    const disabled = await ghFixture();
    const runtime = join(repositoryRoot, ".github/actions/update-project-skills/update-project-skills.mjs");
    const report = (refresh: string) => spawnSync("node", [runtime, "report", "--branch", branch], {
      encoding: "utf8",
      env: {
        ...process.env, PATH: `${disabled.fakeBin}:${process.env.PATH}`, GH_ISSUES_DISABLED: "1",
        KGR_REFRESH_RESULT: refresh, KGR_PUBLISH_RESULT: "skipped", KGR_RUN_URL: runUrl,
      },
    });
    const good = report("success");
    expect(good.status).toBe(0);
    expect(good.stdout).toContain("Blocked-refresh issue: unavailable");
    expect(good.stdout).toContain("no blocked-refresh issue to close");
    expect(good.stdout).not.toContain("failed job above");
    const blocked = report("failure");
    expect(blocked.status).toBe(0);
    expect(blocked.stdout).toContain("the failed job above is the only signal");
  });

  test("the entrypoint records a failure message for the workflow's next step", async () => {
    const fixture = await makeRepository();
    const runtime = join(repositoryRoot, ".github/actions/update-project-skills/update-project-skills.mjs");
    const envFile = join(fixture.root, "github-env");
    await writeFile(envFile, "");
    const failed = spawnSync("node", [runtime, "validate", "--repository-root", fixture.root, "--skills-root", "missing"], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_ENV: envFile },
    });
    expect(failed.status).toBe(1);
    const recorded = await readFile(envFile, "utf8");
    expect(recorded).toMatch(/^KGR_FAILURE_REASON<<KGR_EOF_[a-f0-9]+\n/);
    expect(recorded).toContain(failed.stderr.replace("project-skills-update: ", "").trim());
  });
});

describe("workflow contracts", () => {
  test("keeps immutable helper resolution and split job permissions", async () => {
    const workflowPath = join(
      repositoryRoot,
      ".github/workflows/update-project-skills.yml",
    );
    const raw = await readFile(workflowPath, "utf8");
    const workflow = parse(raw);

    expect(workflow.on.workflow_call.inputs["skills-root"].default).toBe(".");
    expect(workflow.on.workflow_call.inputs["skills-cli-version"].default).toBe(
      "1.5.23",
    );
    expect(
      workflow.on.workflow_call.inputs["normalize-lock-hashes"].default,
    ).toBe(false);
    expect(workflow.jobs.refresh.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.publish.permissions).toEqual({
      actions: "read",
      contents: "write",
      "pull-requests": "write",
    });
    expect(workflow.jobs.report.permissions).toEqual({ contents: "read", issues: "write", "pull-requests": "read" });
    expect(raw).not.toContain("actions: write");
    expect(workflow.jobs.report.needs).toEqual(["refresh", "publish"]);
    expect(workflow.jobs.report.if).toContain("always()");
    for (const job of ["refresh", "publish"]) {
      const step = workflow.jobs[job].steps.find((entry: { id?: string }) => entry.id === "failure");
      expect(step.if).toBe("failure()");
      // Last, so a failure in any earlier step, the upload included, is named.
      expect(workflow.jobs[job].steps.at(-1)).toBe(step);
      expect(workflow.jobs[job].outputs.failure_reason).toBe("${{ steps.failure.outputs.reason }}");
    }
    // The publish job pushes and opens the pull request with a GitHub App's
    // token when the caller gives one, so the pull request's runs are not held.
    expect(workflow.on.workflow_call.inputs["app-id"]).toMatchObject({ required: false, type: "string", default: "" });
    expect(workflow.on.workflow_call.secrets["app-private-key"].required).toBe(false);
    const publishSteps = workflow.jobs.publish.steps;
    const stepIndex = (id: string) => publishSteps.findIndex((entry: { id?: string }) => entry.id === id);
    const tokenStep = publishSteps[stepIndex("app-token")];
    expect(tokenStep.uses).toMatch(/^actions\/create-github-app-token@[0-9a-f]{40}$/);
    expect(tokenStep.if).toBe("steps.choose-token.outputs.app == 'true'");
    expect(tokenStep.with).toEqual({
      "client-id": "${{ inputs.app-id }}",
      "private-key": "${{ secrets.app-private-key }}",
      "permission-contents": "write",
      "permission-pull-requests": "write",
    });
    expect(stepIndex("choose-token")).toBeLessThan(stepIndex("app-token"));
    expect(stepIndex("app-token")).toBeLessThan(stepIndex("check-out-base"));
    const publishToken = "${{ steps.app-token.outputs.token || github.token }}";
    expect(publishSteps[stepIndex("check-out-base")].with.token).toBe(publishToken);
    expect(publishSteps[stepIndex("publish")].env.GH_TOKEN).toBe(publishToken);
    // The refresh and report jobs never see the App's key.
    for (const job of ["refresh", "report"]) {
      expect(JSON.stringify(workflow.jobs[job])).not.toContain("app-private-key");
    }
    expect(raw).toContain("uses: $/.github/actions/update-project-skills");
    expect(raw).not.toContain("uses: ./.github/actions/update-project-skills");
    expect(raw).not.toContain("repository: frostney/known-good-route");
    expect(raw).not.toMatch(/\bmerge\b/);
    expect(raw).toContain("actions/upload-artifact@");
    expect(raw).toContain("actions/download-artifact@");
    const actionlintConfig = await readFile(
      join(repositoryRoot, ".github/actionlint.yaml"),
      "utf8",
    );
    expect(actionlintConfig).toContain(
      'specifying action "\\$/\\.github/actions/update-project-skills"',
    );
    const action = parse(
      await readFile(
        join(
          repositoryRoot,
          ".github/actions/update-project-skills/action.yml",
        ),
        "utf8",
      ),
    );
    expect(action.outputs.head_sha.value).toContain("publish_runtime");
    expect(action.outputs.pr_url.value).toContain("publish_runtime");
    const runtime = await readFile(
      join(
        repositoryRoot,
        ".github/actions/update-project-skills/update-project-skills.mjs",
      ),
      "utf8",
    );
    expect(runtime).not.toContain("force-with-lease");
    expect(runtime).not.toMatch(/\["push",\s*"--force/);


  });

  test("publishes with the App token only when both App credentials are given", async () => {
    const workflow = parse(await readFile(join(repositoryRoot, ".github/workflows/update-project-skills.yml"), "utf8"));
    const step = workflow.jobs.publish.steps.find((entry: { id?: string }) => entry.id === "choose-token");
    const directory = await realpath(await mkdtemp(join(tmpdir(), "kgr-skills-token-test-")));
    temporaryDirectories.push(directory);
    const choose = async (appId: string, keyGiven: string) => {
      const output = join(directory, `output-${appId}-${keyGiven}`);
      const environment = join(directory, `env-${appId}-${keyGiven}`);
      await writeFile(output, "");
      await writeFile(environment, "");
      const result = spawnSync("bash", ["-e", "-c", step.run], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, KGR_APP_ID: appId, KGR_APP_KEY_GIVEN: keyGiven, GITHUB_OUTPUT: output, GITHUB_ENV: environment },
      });
      return { status: result.status, stdout: result.stdout, output: await readFile(output, "utf8"), environment: await readFile(environment, "utf8") };
    };
    expect(step.env).toEqual({ KGR_APP_ID: "${{ inputs.app-id }}", KGR_APP_KEY_GIVEN: "${{ secrets.app-private-key != '' }}" });
    const both = await choose("6047283", "true");
    expect(both).toMatchObject({ status: 0, output: "app=true\n", environment: "" });
    const neither = await choose("", "false");
    expect(neither).toMatchObject({ status: 0, output: "app=false\n", environment: "" });
    expect(neither.stdout).toContain("::warning title=Refresh pull request runs will be held::");
    for (const [appId, keyGiven] of [["6047283", "false"], ["", "true"]]) {
      const one = await choose(appId, keyGiven);
      expect(one.status).toBe(1);
      expect(one.output).toBe("");
      expect(one.environment).toBe(
        "KGR_FAILURE_REASON=app-id and app-private-key must be given together: the caller passed only one of them. Pass both from the caller's with and secrets blocks, or neither.\n",
      );
    }
  });

  test("passes the App ID in every caller example the runbook gives", async () => {
    const runbook = await readFile(join(repositoryRoot, "maintain-project-skills/references/project-skills-runbook.md"), "utf8");
    // A caller that passes the key without the ID fails its publish job.
    const examples = [...runbook.matchAll(/```yaml\n([\s\S]*?)```/g)]
      .map((match) => match[1])
      .filter((block) => block.includes("pr-branch:"));
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const block of examples) {
      expect(block).toContain("app-id: ${{ vars.SKILLS_APP_ID }}");
    }
    expect(runbook).toContain("app-private-key: ${{ secrets.SKILLS_APP_PRIVATE_KEY }}");
  });

  test("exposes a read-only AGENTS.md skills block check through the same helper", async () => {
    const raw = await readFile(join(repositoryRoot, ".github/workflows/verify-agents-block.yml"), "utf8");
    const workflow = parse(raw);
    expect(workflow.on.workflow_call.inputs["skills-root"].default).toBe(".");
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.verify.permissions).toEqual({ contents: "read" });
    const helper = workflow.jobs.verify.steps.find(
      (step: { uses?: string }) => step.uses === "$/.github/actions/update-project-skills",
    );
    expect(helper.with.mode).toBe("verify-agents-block");
    const actionlintConfig = parse(await readFile(join(repositoryRoot, ".github/actionlint.yaml"), "utf8"));
    expect(actionlintConfig.paths[".github/workflows/verify-agents-block.yml"].ignore).toEqual([
      'specifying action "\\$/\\.github/actions/update-project-skills" in invalid format because ref is missing',
    ]);
  });

  test("keeps every third-party workflow action pinned to a full SHA", async () => {
    for (const file of ["update-project-skills.yml", "verify-agents-block.yml"]) {
      const raw = await readFile(join(repositoryRoot, ".github/workflows", file), "utf8");
      const externalUses = [
        ...raw.matchAll(
          /^\s*uses:\s+([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+@[a-f0-9]+)\s*(?:#.*)?$/gm,
        ),
      ].map((match) => match[1]);
      expect(externalUses.length).toBeGreaterThan(0);
      for (const reference of externalUses) {
        expect(reference).toMatch(/@[a-f0-9]{40}$/);
      }
    }
  });
});
