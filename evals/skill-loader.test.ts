import { describe, expect, test } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import {
  formatSkillCatalog,
  loadSkills,
  readSkillReference,
  validateSkillReferences,
} from "./skill-loader.ts";

const repositoryRoot = resolve(import.meta.dir, "..");

describe("skill loader", () => {
  test("discovers every top-level skill", async () => {
    const skills = await loadSkills(repositoryRoot);

    expect(skills.has("deliver")).toBeTrue();
    expect(skills.has("address-feedback")).toBeTrue();
    expect(skills.has("agent-writing")).toBeTrue();
    expect(skills.has("agent-behavior-audit")).toBeTrue();
    expect(skills.has("code-review")).toBeTrue();
    expect(skills.has("codebase-audit")).toBeTrue();
    expect(skills.has("create-pr")).toBeTrue();
    expect(skills.has("milestone-rush")).toBeTrue();
    expect(skills.has("maintain-project-skills")).toBeTrue();
    expect(skills.has("delivery-wait")).toBeTrue();
    expect(skills.has("run-retro")).toBeTrue();
    expect(skills.has("implement")).toBeTrue();
    for (const removed of [
      "implement-issue",
      "implement-idea",
      "address-pr-feedback",
      "address-stack-feedback",
      "render-html",
    ]) {
      expect(skills.has(removed)).toBeFalse();
    }
    expect(skills.has("status-report")).toBeTrue();
    expect(skills.has("test-against-spec")).toBeTrue();
    expect(skills.has("typescript-stack")).toBeTrue();
    expect(formatSkillCatalog(skills)).toContain("<available_skills>");
  });

  test("validates and contains routed references", async () => {
    const skills = await loadSkills(repositoryRoot);
    const references = await validateSkillReferences(skills);

    expect(references.length).toBeGreaterThan(0);
    const projectStructure = skills.get("project-structure");
    expect(projectStructure).toBeDefined();
    if (!projectStructure) {
      return;
    }

    const content = await readSkillReference(
      projectStructure,
      "references/documentation.md",
    );
    expect(content).toContain("# Documentation and repository templates");
    expect(
      readSkillReference(projectStructure, "../README.md"),
    ).rejects.toThrow("escapes");
    expect(
      await readSkillReference(
        projectStructure,
        "references/documentation.md#anything",
      ),
    ).toBe(content);
  });

  test("consolidated skills retain their procedures in standalone copies", async () => {
    const installationRoot = await mkdtemp(join(tmpdir(), "kgr-consolidated-"));
    try {
      for (const name of ["implement", "address-feedback"]) {
        await cp(join(repositoryRoot, name), join(installationRoot, name), {
          recursive: true,
        });
      }
      const skills = await loadSkills(installationRoot);
      expect(await validateSkillReferences(skills)).toEqual([
        "address-feedback/references/pr-readiness.md",
        "address-feedback/references/pr.md",
        "address-feedback/references/stack-readiness.md",
        "address-feedback/references/stack.md",
        "implement/references/approach-selection.md",
      ]);
      const feedback = skills.get("address-feedback")!;
      for (const mode of ["pr", "stack"]) {
        const procedure = await readSkillReference(
          feedback,
          `references/${mode}.md`,
        );
        for (const match of procedure.matchAll(/\]\(([^)]+\.md)\)/g)) {
          expect(
            await readSkillReference(feedback, `references/${match[1]}`),
          ).not.toBeEmpty();
        }
        for (const match of procedure.matchAll(/`(scripts\/[a-z_]+\.py)/g)) {
          expect(
            await Bun.file(join(feedback.directory, match[1]!)).exists(),
          ).toBeTrue();
        }
      }
    } finally {
      await rm(installationRoot, { force: true, recursive: true });
    }
  });

  test("keeps the project-skills runbook inside a standalone skill copy", async () => {
    const installationRoot = await mkdtemp(
      join(tmpdir(), "kgr-installed-skills-"),
    );
    const installedSkill = join(installationRoot, "maintain-project-skills");

    try {
      await cp(
        join(repositoryRoot, "maintain-project-skills"),
        installedSkill,
        {
          recursive: true,
        },
      );
      const skills = await loadSkills(installationRoot);
      expect(await validateSkillReferences(skills)).toEqual([
        "maintain-project-skills/references/project-skills-runbook.md",
      ]);

      const skill = skills.get("maintain-project-skills");
      expect(skill).toBeDefined();
      if (!skill) {
        return;
      }
      expect(skill.body).not.toContain("../docs/");
      const runbook = await readSkillReference(
        skill,
        "references/project-skills-runbook.md",
      );
      expect(runbook).toContain("`actions: write`");
      expect(runbook).toContain("`issues: write`");
      expect(runbook).toContain("full 40-character SHA");
      expect(runbook).toContain(".github/workflows/update-project-skills.yml");
      expect(runbook).toContain('skills-root: "."');
      expect(runbook).toContain('skills-root: "paddy"');
      expect(runbook).toContain("repair-find-skills: true");
      expect(runbook).toMatch(
        /uses: frostney\/known-good-route\/\.github\/workflows\/update-project-skills\.yml@[a-f0-9]{40}/,
      );
      const callerMatch = runbook.match(
        /Use this complete root-inventory caller[\s\S]*?```yaml\n([\s\S]*?)\n```/,
      );
      expect(callerMatch?.[1]).toBeDefined();
      const caller = parse(callerMatch?.[1] ?? "");
      expect(caller.on).toHaveProperty("schedule");
      expect(caller.on).toHaveProperty("workflow_dispatch");
      expect(caller.permissions).toEqual({
        actions: "write",
        contents: "write",
        issues: "write",
        "pull-requests": "write",
      });
      expect(caller.jobs.update.with["skills-root"]).toBe(".");
      expect(caller.jobs.update.with["ci-workflow"]).toBe("ci.yml");
    } finally {
      await rm(installationRoot, { force: true, recursive: true });
    }
  });
});
