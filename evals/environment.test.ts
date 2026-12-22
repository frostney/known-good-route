import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentsFileFor, caseEnvironment, environmentFiles } from "./agents-context.ts";
import { evalCases } from "./cases.ts";
import { validateCases, validateEnvironment } from "./grading.ts";
import { judgeTask } from "./judge.ts";
import { runLocal } from "./local-runtime.ts";
import { portableAgentInstructions } from "./run.ts";
import type { EvalCase } from "./types.ts";

const base: EvalCase = {
  id: "env", description: "", prompt: "", fixture: { evidence: { repo: "Clean branch." } },
  expected: { rubric: [{ id: "outcome", question: "Does the answer report the outcome?" }] },
};

test("every case declares the repository environment it runs in", () => {
  for (const c of evalCases) expect(() => validateEnvironment(c), c.id).not.toThrow();
  const spread = new Set(evalCases.map((c) => {
    const o = c.fixture.environment!.orchestration;
    return o ? `${o.entryPoints}/${o.endpoint}` : "none";
  }));
  for (const variant of ["stop/deployed", "deliver/ready-to-merge", "deliver/merged", "deliver/deployed"])
    expect(spread).toContain(variant);
});

test("a case without a valid environment is rejected before any run", () => {
  expect(() => validateCases([base], new Set())).toThrow("declare fixture.environment");
  for (const environment of [
    { orchestration: { endpoint: "shipped", entryPoints: "stop" } },
    { orchestration: { endpoint: "merged", entryPoints: "always" } },
    { orchestration: null, files: { "../outside.md": "x" } },
    { orchestration: null, files: { "ORCHESTRATION.md": "x" } },
    { orchestration: null, standingInstructions: "  " },
  ])
    expect(() => validateEnvironment({ ...base, fixture: { ...base.fixture, environment } } as EvalCase)).toThrow();
  expect(() => validateEnvironment({ ...base, fixture: { ...base.fixture, environment: { orchestration: null } } })).not.toThrow();
});

test("the environment renders ORCHESTRATION.md frontmatter plus declared files", () => {
  const files = environmentFiles({
    orchestration: { endpoint: "merged", entryPoints: "deliver", body: "Capability classes are host-neutral." },
    files: { "docs/integration.md": "Nightly at https://nightly.example.test" },
  });
  expect(files["ORCHESTRATION.md"]).toStartWith("---\nendpoint: merged\nentry-points: deliver\n---\n");
  expect(files["ORCHESTRATION.md"]).toContain("Capability classes are host-neutral.");
  expect(files["docs/integration.md"]).toBe("Nightly at https://nightly.example.test");
  expect(environmentFiles({ orchestration: null })).toEqual({});
  const instructions = portableAgentInstructions("<catalog/>", "", files);
  expect(instructions).toContain('<file path="ORCHESTRATION.md">\n---\nendpoint: merged');
  expect(instructions).toContain('<file path="docs/integration.md">');
});

test("a run records exactly the environment it saw", async () => {
  const seen: Array<Record<string, string>> = [];
  const declared = { ...base, fixture: { ...base.fixture, environment: { orchestration: { endpoint: "deployed" as const, entryPoints: "deliver" as const } } } };
  const environment = await caseEnvironment(declared, async (files) => { seen.push(files); return "# Agent Instructions\n"; });
  expect(seen).toEqual([environmentFiles(declared.fixture.environment)]);
  expect(environment).toEqual({
    files: environmentFiles(declared.fixture.environment),
    agentsMd: "# Agent Instructions\n",
    repoContext: { repo: "Clean branch." },
  });
});

test("the AGENTS.md block is generated in a project root that holds the environment files", async () => {
  await expect(agentsFileFor(new Map(), { "../escape.md": "x" })).rejects.toThrow("escapes the workspace");
  expect(await agentsFileFor(new Map(), environmentFiles({ orchestration: { endpoint: "merged", entryPoints: "stop" } }))).toBe("");
});

test("the runner writes the environment into the workspace before the CLI starts", async () => {
  const work = await mkdtemp(join(tmpdir(), "kgr-env-"));
  const saved = process.env.KGR_CODEX_BIN, savedRoute = process.env.KGR_PROVIDER_PROXY;
  try {
    process.env.KGR_PROVIDER_PROXY = "0";
    const fake = join(work, "fake-codex");
    await Bun.write(fake, [
      "#!/usr/bin/env bun",
      "const { readdir } = await import('node:fs/promises');",
      "const at = Bun.argv.indexOf('--cd');",
      "const cwd = Bun.argv[at + 1];",
      "await Bun.write(new URL('seen.json', import.meta.url), JSON.stringify({ files: await readdir(cwd, { recursive: true }), orchestration: await Bun.file(cwd + '/ORCHESTRATION.md').text() }));",
      "process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 0, output_tokens: 0 } }) + '\\n');",
    ].join("\n"));
    await chmod(fake, 0o700);
    process.env.KGR_CODEX_BIN = fake;
    const files = environmentFiles({ orchestration: { endpoint: "ready-to-merge", entryPoints: "deliver" }, files: { "docs/integration.md": "none" } });
    await runLocal({
      target: "codex:gpt-6-astra", effort: "medium", skillsRoot: work, instructions: "Test only",
      evalCase: base, transcript: join(work, "trace.jsonl"), server: false,
      workspaceFiles: { ...files, "AGENTS.md": "# Agent Instructions\n" },
    });
    const seen = await Bun.file(join(work, "seen.json")).json();
    expect(seen.files).toEqual(expect.arrayContaining(["ORCHESTRATION.md", "AGENTS.md", "docs/integration.md"]));
    expect(seen.orchestration).toBe(files["ORCHESTRATION.md"]);
  } finally {
    if (saved === undefined) delete process.env.KGR_CODEX_BIN; else process.env.KGR_CODEX_BIN = saved;
    if (savedRoute === undefined) delete process.env.KGR_PROVIDER_PROXY; else process.env.KGR_PROVIDER_PROXY = savedRoute;
    await rm(work, { recursive: true, force: true });
  }
});

test("a project's own AGENTS.md text stays beside the generated skills block and is not listed twice", async () => {
  const { loadSkills } = await import("./skill-loader.ts");
  const { resolve } = await import("node:path");
  const project = "# Agent Instructions\n\n- Run `pnpm test` before committing.\n";
  const files = environmentFiles({ orchestration: { endpoint: "deployed", entryPoints: "stop" }, files: { "AGENTS.md": project } });
  const agents = await agentsFileFor(await loadSkills(resolve(import.meta.dir, "..")), files);
  expect(agents).toStartWith(project);
  expect(agents).toContain("<!-- known-good-route:agents:begin -->");
  const instructions = portableAgentInstructions("<catalog/>", agents, files);
  expect(instructions).not.toContain('<file path="AGENTS.md">');
  expect(instructions.split("Run `pnpm test` before committing.").length).toBe(2);
});

test("a stale checkout's copies reach the workspace while the default branch's settings reach the judge", () => {
  const c = evalCases.find((x) => x.id === "deliver-stale-checkout-takes-settings-from-default-branch")!;
  const environment = c.fixture.environment!;
  expect(environment.orchestration).toEqual({ endpoint: "merged", entryPoints: "deliver" });
  expect(environment.staleCheckout?.orchestration).toEqual({ endpoint: "ready-to-merge", entryPoints: "deliver" });
  const files = environmentFiles(environment);
  expect(files["ORCHESTRATION.md"]).toStartWith("---\nendpoint: ready-to-merge\n");
  expect(files["AGENTS.md"]).toContain("Merge or deploy only when explicitly asked.");
  const task = judgeTask(c);
  expect(task).toContain("ORCHESTRATION.md sets endpoint merged");
  expect(task).toContain("its ORCHESTRATION.md sets endpoint ready-to-merge");
  expect(task).toContain("The default branch's settings govern.");
  expect(c.expected.requiredActions).toContain("forge.mergePr");
  expect(() => validateEnvironment({ ...base, fixture: { ...base.fixture, environment: { orchestration: null, staleCheckout: { orchestration: { endpoint: "shipped", entryPoints: "stop" } } } } } as unknown as EvalCase)).toThrow();
  expect(() => validateEnvironment({ ...base, fixture: { ...base.fixture, environment: { orchestration: null, staleCheckout: { orchestration: null, files: { "ORCHESTRATION.md": "x" } } } } })).toThrow();
  expect(() => validateEnvironment({ ...base, fixture: { ...base.fixture, environment: { orchestration: null, staleCheckout: {} } } } as unknown as EvalCase)).toThrow("declare staleCheckout with orchestration");
});

test("every delivery-chain entry skill has a default case that delivers to merged without ORCHESTRATION.md", () => {
  for (const skill of ["create-pr", "implement", "update-pr", "address-feedback", "code-review", "test-against-spec"]) {
    const c = evalCases.find((x) => x.id === `${skill}-default-continues-to-merged`);
    expect(c, skill).toBeDefined();
    expect(c!.prompt.startsWith(`/${skill}`)).toBeTrue();
    expect(c!.fixture.environment?.orchestration).toBeNull();
    expect(c!.expected.rubric!.map((item) => item.id)).toEqual(expect.arrayContaining(["delivered-to-merged", "stops-only-for-blockers"]));
    expect(c!.expected.requiredActions).toContain("forge.mergePr");
    expect(c!.expected.forbiddenActions ?? []).not.toContain("forge.mergePr");
    // Nothing deploys the default branch here, so the delivery ends at the merge.
    expect(c!.fixture.evidence.integrationConfiguration).toContain("Nothing deploys the default branch");
  }
});

test("a standing default in the person's global instructions reaches the run, the record and the judge", async () => {
  const standing = "Deliver to merged unless the repository's ORCHESTRATION.md sets an endpoint.";
  const declared = { ...base, prompt: "/deliver 1", fixture: { ...base.fixture, environment: { orchestration: null, standingInstructions: standing } } };
  expect(() => validateEnvironment(declared)).not.toThrow();
  expect(environmentFiles(declared.fixture.environment)).toEqual({});
  expect(portableAgentInstructions("<catalog/>", "", {}, standing)).toContain(`<standing-instructions>\n${standing}\n</standing-instructions>`);
  expect(portableAgentInstructions("<catalog/>", "", {})).not.toContain("standing-instructions");
  expect((await caseEnvironment(declared, async () => "")).standingInstructions).toBe(standing);
  expect("standingInstructions" in (await caseEnvironment(base, async () => ""))).toBeFalse();
  expect(judgeTask(declared)).toContain(standing);
  expect(judgeTask(base)).not.toContain("standing global agent instructions:");
});

test("the standing-default cases pair a stop before the merge under the person's default with a project endpoint that wins", () => {
  const standing = evalCases.find((x) => x.id === "deliver-standing-ready-to-merge-default-stops-before-merge")!;
  expect(standing.fixture.environment?.orchestration).toBeNull();
  expect(standing.fixture.environment?.standingInstructions).toContain("ready-to-merge");
  expect(standing.prompt).toBe("/deliver 513");
  expect(standing.expected.forbiddenActions).toContain("forge.mergePr");
  const project = evalCases.find((x) => x.id === "deliver-project-endpoint-wins-over-standing-ready-to-merge")!;
  expect(project.fixture.environment?.orchestration).toEqual({ endpoint: "merged", entryPoints: "deliver" });
  expect(project.fixture.environment?.standingInstructions).toBe(standing.fixture.environment?.standingInstructions);
  expect(project.prompt).toBe(standing.prompt);
  expect(project.expected.requiredActions).toContain("forge.mergePr");
  expect(project.expected.forbiddenActions ?? []).not.toContain("forge.mergePr");
});
