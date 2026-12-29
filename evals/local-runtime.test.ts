import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  codexHomeInstructions,
  codexProxyConfig,
  commandFor,
  cancelLocalRuns,
  loginEnvironment,
  parseEvents,
  parseModel,
  preflight,
  isTarget,
  providerRoute,
  exactModels,
  resolveModels,
  workerModelFor,
  transportPrompt,
  runLocal,
} from "./local-runtime.ts";
import { parseCli, resolveRunModels } from "./run.ts";
import type { EvalCase } from "./types.ts";
import { untilOrHang } from "./hang-guard.ts";
const receiptModule = resolve(import.meta.dir, "issue-receipt.ts");

// The machine's own configuration and environment may route its CLIs through a
// provider proxy; a test that depends on the route says so itself.
const ownRoute = process.env.KGR_PROVIDER_PROXY;
beforeEach(() => {
  process.env.KGR_PROVIDER_PROXY = "0";
});
afterEach(() => {
  if (ownRoute === undefined) delete process.env.KGR_PROVIDER_PROXY;
  else process.env.KGR_PROVIDER_PROXY = ownRoute;
});

describe("local authenticated evaluations", () => {
  test("tool-free reviews expose no MCP servers or built-in tools on either native CLI", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-tool-free-"));
    const savedCodex = process.env.KGR_CODEX_BIN, savedClaude = process.env.KGR_CLAUDE_BIN;
    const executable = join(work, "fake-cli");
    try {
      await Bun.write(executable, [
        "#!/usr/bin/env bun",
        "const args = Bun.argv;",
        "const configIndex = args.indexOf('--mcp-config');",
        "const config = configIndex >= 0 ? await Bun.file(args[configIndex + 1]).json() : null;",
        "await Bun.write(new URL('capture.json', import.meta.url), JSON.stringify({args, config}));",
        "process.stdout.write(JSON.stringify({type:'result',result:'{}'})+'\\n');",
      ].join("\n"));
      await chmod(executable, 0o700);
      process.env.KGR_CODEX_BIN = executable; process.env.KGR_CLAUDE_BIN = executable;
      for (const target of ["codex:gpt-6-astra", "claude:claude-fable-5-1"]) {
        const options = {
          target, effort: "medium", skillsRoot: work, instructions: "Review only",
          transcript: join(work, target.split(":")[0] + ".jsonl"), server: false as const,
          evalCase: { id: "tool-free", description: "", prompt: "Review", fixture: { evidence: {} }, expected: {} },
        };
        await runLocal(options);
        const { args, config } = await Bun.file(join(work, "capture.json")).json();
        if (target.startsWith("claude:")) {
          expect(config).toEqual({ mcpServers: {} });
          expect(args[args.indexOf("--tools") + 1]).toBe("");
          expect(args).not.toContain("--agents");
        } else {
          expect(args).toContain("mcp_servers={}");
          expect(args.some((arg: string) => arg.startsWith("mcp_servers.fixture="))).toBeFalse();
          expect(args).toContain("features.shell_tool=false");
          expect(args).toContain("features.multi_agent=false");
        }
        await expect(runLocal({
          ...options, evalCase: { ...options.evalCase, worker: { model: "claude:claude-opus-5", caseId: "worker" } },
        })).rejects.toThrow("cannot start a worker");
      }
    } finally {
      if (savedCodex === undefined) delete process.env.KGR_CODEX_BIN; else process.env.KGR_CODEX_BIN = savedCodex;
      if (savedClaude === undefined) delete process.env.KGR_CLAUDE_BIN; else process.env.KGR_CLAUDE_BIN = savedClaude;
      await rm(work, { recursive: true, force: true });
    }
  });
  test("slash requests reach the model as scenario text", () => {
    expect(transportPrompt("/implement #81")).toBe(
      "Scenario request:\n\n/implement #81",
    );
    const result = parseEvents(
      "claude",
      JSON.stringify({
        type: "assistant",
        message: {
          model: "<synthetic>",
          content: [{ type: "text", text: "Unknown command: /implement" }],
        },
      }),
    );
    expect(result.error).toContain("intercepted");
    expect(result.observedModels).toEqual([]);
  });
  test("strict options preserve requested models and effort without gateway fallback", () => {
    const options = parseCli([
      "--model",
      "codex:gpt-6-astra",
      "--effort",
      "medium",
      "--effort",
      "high",
      "--repeat",
      "2",
      "--concurrency",
      "3",
    ]);
    expect(options.models).toEqual(["codex:gpt-6-astra"]);
    expect(options.efforts).toEqual(["medium", "high"]);
    expect(options.repeat).toBe(2);
    for (const args of [
      ["--zdr", "enabled"],
      ["--repeat", "2garbage"],
      ["--case"],
      ["--concurrency", "0"],
    ])
      expect(() => parseCli(args)).toThrow();
    expect(() => parseModel("openai/gpt-6-astra")).toThrow();
  });
  test("native commands restrict tools and retain login without bare or bypass modes", () => {
    const codex = commandFor(
      "codex",
      "gpt-6-astra",
      "high",
      "/tmp/fixture",
      "mcp_servers.fixture={}",
      "fixture instructions",
    );
    expect(codex).toContain("--ignore-user-config");
    expect(codex).toContain("read-only");
    expect(codex).toContain("features.shell_tool=false");
    const claude = commandFor(
      "claude",
      "claude-opus-5",
      "high",
      "/tmp/fixture",
      "/tmp/mcp.json",
      "fixture instructions",
    );
    expect(claude).toContain("--strict-mcp-config");
    expect(claude).toContain("--no-session-persistence");
    expect(JSON.parse(claude[claude.indexOf("--settings") + 1]!)).toEqual({
      disableAllHooks: true,
      autoMemoryEnabled: false,
      claudeMdExcludes: ["**/*"],
    });
    expect(claude).not.toContain("--bare");
    expect(claude).not.toContain("--dangerously-skip-permissions");
  });
  test("credential overrides are removed without modifying parent environment", () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "unit-test-sentinel";
    try {
      expect(loginEnvironment(false).ANTHROPIC_API_KEY).toBeUndefined();
      expect(process.env.ANTHROPIC_API_KEY).toBe("unit-test-sentinel");
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved;
    }
  });
  test("the provider proxy route keeps only the proxy's endpoint and token", () => {
    const keys = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY"];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      process.env.ANTHROPIC_BASE_URL = "https://proxy.example.test";
      process.env.ANTHROPIC_AUTH_TOKEN = "proxy-sentinel";
      process.env.ANTHROPIC_API_KEY = "api-sentinel";
      process.env.CLAUDE_CODE_OAUTH_TOKEN = "oauth-sentinel";
      process.env.OPENAI_API_KEY = "openai-sentinel";
      expect(loginEnvironment(false).ANTHROPIC_BASE_URL).toBeUndefined();
      expect(loginEnvironment(false).ANTHROPIC_AUTH_TOKEN).toBeUndefined();
      const env = loginEnvironment(true);
      expect(env.ANTHROPIC_BASE_URL).toBe("https://proxy.example.test");
      expect(env.ANTHROPIC_AUTH_TOKEN).toBe("proxy-sentinel");
      expect(env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
      expect(env.OPENAI_API_KEY).toBeUndefined();
    } finally {
      for (const key of keys)
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
  });
  test("the Codex provider proxy passes back only the selected provider's table", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-proxy-config-"));
    const path = join(work, "config.toml");
    try {
      await Bun.write(path, [
        'model_provider = "proxy"',
        'model = "ignored"',
        "[mcp_servers.personal]",
        'command = "ignored"',
        "[model_providers.proxy]",
        'name = "Proxy"',
        'base_url = "https://proxy.example.test/v1"',
        'wire_api = "responses"',
        "requires_openai_auth = false",
        "[model_providers.proxy.http_headers]",
        '"X-Client" = "eval"',
      ].join("\n"));
      expect(await codexProxyConfig(path)).toEqual({
        args: [
          "-c",
          'model_provider="proxy"',
          "-c",
          'model_providers={proxy={name="Proxy",base_url="https://proxy.example.test/v1",wire_api="responses",requires_openai_auth=false,env_http_headers={X-Client="KGR_CODEX_PROVIDER_HEADER_0"}}}',
        ],
        env: { KGR_CODEX_PROVIDER_HEADER_0: "eval" },
      });
      await Bun.write(path, ['model_provider = "proxy.with dot"', '[model_providers."proxy.with dot"]', 'base_url = "https://proxy.example.test/v1"'].join("\n"));
      expect(await codexProxyConfig(path)).toEqual({
        args: ["-c", 'model_provider="proxy.with dot"', "-c", 'model_providers={"proxy.with dot"={base_url="https://proxy.example.test/v1"}}'],
        env: {},
      });
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', 'experimental_bearer_token = " "', "[model_providers.proxy.http_headers]", '"X-Empty" = "\\u0085"', '"__proto__" = "odd-name"'].join("\n"));
      expect(await codexProxyConfig(path)).toEqual({
        args: ["-c", 'model_provider="proxy"', "-c", 'model_providers={proxy={base_url="https://proxy.example.test/v1",experimental_bearer_token=" ",http_headers={X-Empty="\u0085"},env_http_headers={__proto__="KGR_CODEX_PROVIDER_HEADER_0"}}}'],
        env: { KGR_CODEX_PROVIDER_HEADER_0: "odd-name" },
      });
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', 'model_catalog_url = "https://proxy.example.test/v1/models"'].join("\n"));
      expect(await codexProxyConfig(path)).toEqual({
        args: ["-c", 'model_provider="proxy"', "-c", 'model_providers={proxy={base_url="https://proxy.example.test/v1",model_catalog_url="https://proxy.example.test/v1/models"}}'],
        env: {},
      });
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', "[model_providers.proxy.query_params]", 'api_key = "query-sentinel"'].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("query_params");
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', "[model_providers.proxy.http_headers]", 'Authorization = { value = "header-sentinel" }'].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("string");
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', "experimental_bearer_token = 7"].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("string");
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', 'http_headers = "header-sentinel"'].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("table of strings");
      await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"', 'experimental_bearer_token = "token-\\u0000-sentinel"'].join("\n"));
      // Some Bun versions refuse the escape when they parse the file.
      const refusal = await codexProxyConfig(path).then(() => "accepted", String);
      expect(refusal).toMatch(/null bytes|Cannot parse/);
      expect(refusal).not.toContain("sentinel");
      await Bun.write(path, ['model_provider = "gcp"', "[model_providers.gcp]", 'base_url = "https://proxy.example.test/v1"', "[model_providers.gcp.http_headers]", 'Authorization = "header-sentinel"'].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("built-in gcp provider");
      for (const [setting, named] of [
        ['model_catalog_url = "https://proxy.example.test/models?key=url-sentinel"', "model_catalog_url"],
        ['model_catalog_url = "proxy.example.test/models?key=url-sentinel"', "model_catalog_url"],
        ['base_url = "proxy.example.test/v1?key=url-sentinel"', "base_url"],
        ['model_catalog_url = ["https://proxy.example.test/v1/models"]', "model_catalog_url"],
        ['model_catalog_url = { url = "url-sentinel" }', "model_catalog_url"],
        ['base_url = "https://user:url-sentinel@proxy.example.test/v1"', "base_url"],
        ['base_url = "https://proxy.example.test/v1?key=url-sentinel"', "base_url"],
        ['auth = { command = "helper", args = ["arg-sentinel"] }', "auth.args"],
      ] as const) {
        await Bun.write(path, ['model_provider = "proxy"', "[model_providers.proxy]", 'base_url = "https://proxy.example.test/v1"'].filter((line) => !setting.startsWith("base_url") || !line.startsWith("base_url")).concat(setting).join("\n"));
        const refusal = await codexProxyConfig(path).then(() => "accepted", String);
        expect(refusal).toContain(named);
        expect(refusal).not.toContain("sentinel");
      }
      await Bun.write(path, 'model_provider = "missing"\n');
      await expect(codexProxyConfig(path)).rejects.toThrow("base_url");
      await Bun.write(path, ['model_provider = "keyed"', "[model_providers.keyed]", 'base_url = "https://proxy.example.test/v1"', 'env_key = "PROXY_KEY"'].join("\n"));
      await expect(codexProxyConfig(path)).rejects.toThrow("environment");
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
  test("the Codex provider proxy's token and header values reach Codex in its environment, not its arguments", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-proxy-run-"));
    const keys = ["KGR_CODEX_BIN", "KGR_PROVIDER_PROXY", "CODEX_HOME"];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const fake = join(work, "fake-codex");
    try {
      await Bun.write(
        join(work, "config.toml"),
        [
          'model_provider = "proxy"',
          "[model_providers.proxy]",
          'base_url = "https://proxy.example.test/v1"',
          'experimental_bearer_token = "token-sentinel"',
          "[model_providers.proxy.http_headers]",
          'Authorization = "header-sentinel"',
        ].join("\n"),
      );
      await Bun.write(
        fake,
        `#!/usr/bin/env bun\nawait Bun.write(new URL("started.json", import.meta.url), JSON.stringify({ args: Bun.argv, env: { KGR_CODEX_PROVIDER_TOKEN: process.env.KGR_CODEX_PROVIDER_TOKEN, KGR_CODEX_PROVIDER_HEADER_0: process.env.KGR_CODEX_PROVIDER_HEADER_0 } }));\nprocess.stdout.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:0,output_tokens:0}})+"\\n");\n`,
      );
      await chmod(fake, 0o755);
      process.env.KGR_CODEX_BIN = fake;
      process.env.KGR_PROVIDER_PROXY = "1";
      process.env.CODEX_HOME = work;
      await runLocal({
        target: "codex:gpt-6-astra",
        effort: "medium",
        skillsRoot: work,
        instructions: "Test only",
        evalCase: {
          id: "offline",
          description: "",
          prompt: "No action",
          fixture: { evidence: {} },
          expected: {},
        },
        transcript: join(work, "trace.jsonl"),
        server: false,
      });
      const started = (await Bun.file(join(work, "started.json")).json()) as {
        args: string[];
        env: Record<string, string>;
      };
      expect(started.args.join(" ")).not.toContain("sentinel");
      expect(started.args).toContain(
        'model_providers={proxy={base_url="https://proxy.example.test/v1",env_key="KGR_CODEX_PROVIDER_TOKEN",env_http_headers={Authorization="KGR_CODEX_PROVIDER_HEADER_0"}}}',
      );
      expect(started.env.KGR_CODEX_PROVIDER_TOKEN).toBe("token-sentinel");
      expect(started.env.KGR_CODEX_PROVIDER_HEADER_0).toBe("header-sentinel");
    } finally {
      for (const key of keys)
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      await rm(work, { recursive: true, force: true });
    }
  });
  test("cancellation terminates a native process and retains its incomplete transcript", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-cancel-test-"));
    const saved = process.env.KGR_CODEX_BIN;
    const marker = join(work, "started");
    const executable = join(work, "fake-cli");
    try {
      await Bun.write(
        executable,
        `#!/usr/bin/env bun\nawait Bun.write(${JSON.stringify(marker)}, "ready");\nsetInterval(() => {}, 1000);\n`,
      );
      await chmod(executable, 0o700);
      process.env.KGR_CODEX_BIN = executable;
      const result = runLocal({
        target: "codex:gpt-6-astra",
        effort: "medium",
        skillsRoot: work,
        evalCase: {
          id: "cancel-test",
          description: "",
          prompt: "test",
          fixture: { evidence: {} },
          expected: {},
        },
        instructions: "fixture",
        transcript: join(work, "trace.jsonl"),
      });
      await untilOrHang(() => Bun.file(marker).exists(), "the CLI's ready marker");
      expect(await Bun.file(marker).exists()).toBe(true);
      cancelLocalRuns();
      expect((await result).error).toContain("incomplete");
      expect(await Bun.file(join(work, "trace.jsonl")).exists()).toBe(true);
    } finally {
      cancelLocalRuns();
      if (saved === undefined) delete process.env.KGR_CODEX_BIN;
      else process.env.KGR_CODEX_BIN = saved;
      await rm(work, { recursive: true, force: true });
    }
  });
  test("selected native executables reach MCP workers and only named live tools are preapproved", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-runtime-forward-"));
    const saved = process.env.KGR_CODEX_BIN;
    const savedClaude = process.env.KGR_CLAUDE_BIN;
    const fake = join(work, "fake-codex");
    try {
      await Bun.write(
        fake,
        `#!/usr/bin/env bun\nawait Bun.write(new URL("argv.json", import.meta.url), JSON.stringify(Bun.argv));\nprocess.stdout.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:0,output_tokens:0}})+"\\n");\n`,
      );
      await chmod(fake, 0o755);
      process.env.KGR_CODEX_BIN = fake;
      process.env.KGR_CLAUDE_BIN = join(work, "selected-claude");
      await runLocal({
        target: "codex:gpt-6-astra",
        effort: "medium",
        skillsRoot: work,
        instructions: "Test only",
        responseSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        evalCase: {
          id: "offline",
          description: "",
          prompt: "No action",
          fixture: { evidence: {} },
          expected: {},
        },
        transcript: join(work, "trace.jsonl"),
        server: {
          path: join(work, "unused-server.ts"),
          args: [],
          approvedTools: ["runProjectGate"],
        },
      });
      const args = (await Bun.file(join(work, "argv.json")).json()) as string[];
      const config = args.find((a) => a.startsWith("mcp_servers.fixture={"))!;
      expect(config).toContain(`KGR_CODEX_BIN=${JSON.stringify(fake)}`);
      expect(config).toContain(
        `KGR_CLAUDE_BIN=${JSON.stringify(process.env.KGR_CLAUDE_BIN)}`,
      );
      expect(args).toContain(
        'mcp_servers.fixture.tools.runProjectGate.approval_mode="approve"',
      );
      expect(args.some((a) => a.includes("default_tools_approval_mode"))).toBe(
        false,
      );
      expect(args).toContain("read-only");
      expect(args).toContain("--output-schema");
      expect(args[args.indexOf("--output-schema") + 1]).toEndWith(
        "response-schema.json",
      );
    } finally {
      if (saved === undefined) delete process.env.KGR_CODEX_BIN;
      else process.env.KGR_CODEX_BIN = saved;
      if (savedClaude === undefined) delete process.env.KGR_CLAUDE_BIN;
      else process.env.KGR_CLAUDE_BIN = savedClaude;
      await rm(work, { recursive: true, force: true });
    }
  });
  test("parses native final output, provider model metadata, and failed turns", () => {
    const codex = parseEvents(
      "codex",
      [
        {
          type: "item.completed",
          item: { type: "agent_message", text: "Done" },
        },
        {
          type: "turn.completed",
          usage: { input_tokens: 20, output_tokens: 5 },
        },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
    );
    expect(codex.output).toBe("Done");
    expect(codex.usage?.totalTokens).toBe(25);
    expect(codex.observedModels).toEqual([]);
    const claude = parseEvents(
      "claude",
      JSON.stringify({
        type: "result",
        is_error: true,
        result: "Login required",
        modelUsage: { "claude-opus-5": {} },
      }),
    );
    expect(claude.error).toBe("Login required");
    expect(claude.observedModels).toEqual(["claude-opus-5"]);
    expect(
      parseEvents(
        "codex",
        JSON.stringify({
          type: "turn.failed",
          error: { message: "unsupported model" },
        }),
      ).error,
    ).toBe("unsupported model");
  });
  test("a Codex run that reconnects and completes its turn is no error, and one that does not keeps it", () => {
    const dropped = {
      type: "error",
      message: "Reconnecting... 1/5 (exceeded retry limit, last status: 429 Too Many Requests)",
    };
    const answer = { type: "item.completed", item: { type: "agent_message", text: "Done" } };
    const completed = { type: "turn.completed", usage: { input_tokens: 20, output_tokens: 5 } };
    const failed = { type: "turn.failed", error: { message: "exceeded retry limit" } };
    const parse = (...events: object[]) =>
      parseEvents("codex", events.map((e) => JSON.stringify(e)).join("\n"));
    const recovered = parse(dropped, dropped, answer, completed);
    expect(recovered.error).toBeUndefined();
    expect(recovered.output).toBe("Done");
    expect(parse(dropped, answer).error).toContain("429");
    expect(parse(answer, completed, dropped).error).toContain("429");
    expect(parse(dropped, failed).error).toBe("exceeded retry limit");
  });
  test("token accounting includes Claude cached input once and rejects incomplete streams", () => {
    const result = parseEvents(
      "claude",
      JSON.stringify({
        type: "result",
        result: "Done",
        usage: {
          input_tokens: 10,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 20,
          output_tokens: 5,
        },
      }),
    );
    expect(result.usage?.inputTokens).toBe(130);
    expect(result.usage?.totalTokens).toBe(135);
    const codex = parseEvents(
      "codex",
      JSON.stringify({
        type: "turn.completed",
        usage: {
          input_tokens: 130,
          cached_input_tokens: 100,
          output_tokens: 5,
        },
      }),
    );
    expect(codex.usage?.totalTokens).toBe(135);
    expect(
      parseEvents(
        "codex",
        JSON.stringify({
          type: "item.completed",
          item: { type: "agent_message", text: "Working" },
        }),
      ).error,
    ).toContain("incomplete");
  });
  test("stdio server enforces loading order and persists actual calls and context", async () => {
    const work = await mkdtemp(join(tmpdir(), "kgr-mcp-test-"));
    try {
      const ledger = join(work, "ledger.json");
      const proc = Bun.spawn(
        [
          process.execPath,
          resolve(import.meta.dir, "mcp-server.ts"),
          resolve(import.meta.dir, ".."),
          "create-pr-already-committed",
          ledger,
        ],
        { cwd: work, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
      );
      const requests = [
        {
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-11-25" },
        },
        { id: 2, method: "tools/list" },
        {
          id: 3,
          method: "tools/call",
          params: {
            name: "readSkillReference",
            arguments: {
              skillName: "implement",
              path: "references/approach-selection.md",
            },
          },
        },
        {
          id: 4,
          method: "tools/call",
          params: { name: "loadSkill", arguments: { name: "implement" } },
        },
        {
          id: 5,
          method: "tools/call",
          params: {
            name: "readSkillReference",
            arguments: {
              skillName: "implement",
              path: "references/approach-selection.md",
            },
          },
        },
        {
          id: 6,
          method: "tools/call",
          params: {
            name: "invokeRegisteredSkill",
            arguments: {
              name: "grilling",
              context: "Scope is already approved",
            },
          },
        },
        {
          id: 7,
          method: "tools/call",
          params: {
            name: "performAction",
            arguments: { action: "not-an-action", details: "invalid" },
          },
        },
      ];
      proc.stdin.write(
        requests
          .map((x) => JSON.stringify({ jsonrpc: "2.0", ...x }))
          .join("\n") + "\n",
      );
      proc.stdin.end();
      const results = (await new Response(proc.stdout).text())
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x));
      expect(await proc.exited).toBe(0);
      expect(results[1].result.tools.map((t: any) => t.name)).toContain(
        "performAction",
      );
      expect(JSON.parse(results[2].result.content[0].text).ok).toBeFalse();
      expect(results[6].result.isError).toBeTrue();
      const recorded = await Bun.file(ledger).json();
      expect(recorded.loadedReferences).toEqual([
        "implement/references/approach-selection.md",
      ]);
      expect(recorded.registeredSkillContexts).toEqual([
        { name: "grilling", context: "Scope is already approved" },
      ]);
      expect(recorded.actions).toEqual([]);
      expect(recorded.toolReceiptVersion).toBe(1);
      expect(recorded.toolReceipts).toHaveLength(5);
      for (const [index, receipt] of recorded.toolReceipts.entries()) {
        expect(receipt.state).toBe("completed");
        expect(receipt.sequence).toBe(index);
        expect(receipt.request).toEqual({ jsonrpc: "2.0", ...requests[index + 2] });
        expect(receipt.response).toEqual(results[index + 2].result);
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
  test("CI refuses live calls before attempting authentication", async () => {
    const proc = Bun.spawn(
      [process.execPath, resolve(import.meta.dir, "run.ts")],
      { env: { ...process.env, CI: "true" }, stdout: "pipe", stderr: "pipe" },
    );
    const stderr = await new Response(proc.stderr).text();
    expect(await proc.exited).not.toBe(0);
    expect(stderr).toContain("explicit local run");
  });
});

test("per-run interruption preserves its transcript without cancelling an unrelated native process", async () => {
  const work = await mkdtemp(join(tmpdir(), "kgr-scoped-cancel-"));
  const saved = process.env.KGR_CODEX_BIN;
  const fake = join(work, "fake-cli");
  const first = new AbortController(),
    control = new AbortController();
  try {
    await Bun.write(
      fake,
      // The fake writes its pid file whole, so the file exists only once it holds the pid.
      `#!/usr/bin/env bun\nimport {writeSync} from 'node:fs';\nimport {atomicJson} from ${JSON.stringify(receiptModule)};\nconst model=Bun.argv[Bun.argv.indexOf('--model')+1];\nwriteSync(1,'started\\n');\nawait atomicJson(${JSON.stringify(work)}+'/'+model+'.pid',process.pid);\nsetInterval(()=>{},1000);\n`,
    );
    await chmod(fake, 0o700);
    process.env.KGR_CODEX_BIN = fake;
    const start = (model: string, signal: AbortSignal) =>
      runLocal({
        target: `codex:${model}`,
        effort: "medium",
        skillsRoot: work,
        evalCase: {
          id: "interrupt-test",
          description: "",
          prompt: "test",
          fixture: { evidence: {} },
          expected: {},
        },
        instructions: "test",
        transcript: join(work, `${model}.jsonl`),
        signal,
      });
    const a = start("gpt-6-astra", first.signal),
      b = start("gpt-control", control.signal);
    await untilOrHang(
      async () =>
        (await Bun.file(join(work, "gpt-control.pid")).exists()) &&
        (await Bun.file(join(work, "gpt-6-astra.pid")).exists()),
      "both CLIs writing their process IDs",
    );
    // Both CLIs are still running: output must already be on disk before
    // cancellation or a parent crash can prevent the terminal result save.
    await untilOrHang(
      async () => (await Bun.file(join(work, "gpt-6-astra.jsonl")).text()).includes("started"),
      "the CLI's first output on disk",
    );
    expect(await Bun.file(join(work, "gpt-6-astra.jsonl")).text()).toContain(
      "started",
    );
    const firstPid = Number(
      await Bun.file(join(work, "gpt-6-astra.pid")).text(),
    );
    expect(firstPid).toBeGreaterThan(0);
    expect(() => process.kill(firstPid, 0)).not.toThrow();
    first.abort();
    const stopped = await a;
    expect(stopped.cancellationRequested).toBe(true);
    expect(stopped.error).toContain("incomplete");
    expect(await Bun.file(join(work, "gpt-6-astra.jsonl")).text()).toContain(
      "started",
    );
    const controlPid = Number(
      await Bun.file(join(work, "gpt-control.pid")).text(),
    );
    expect(controlPid).toBeGreaterThan(0);
    expect(() => process.kill(controlPid, 0)).not.toThrow();
    control.abort();
    expect((await b).cancellationRequested).toBe(true);
  } finally {
    first.abort();
    control.abort();
    if (saved === undefined) delete process.env.KGR_CODEX_BIN;
    else process.env.KGR_CODEX_BIN = saved;
    await rm(work, { recursive: true, force: true });
  }
});

test("Claude structured results are graded from the native object rather than surrounding narration", () => {
  const verdict = {
    status: "blocked",
    issueUrl: null,
    reason: "missing identity",
  };
  const result = parseEvents(
    "claude",
    JSON.stringify({
      type: "result",
      result: "Some narration that cannot substitute for the verdict",
      structured_output: verdict,
      is_error: false,
    }),
  );
  expect(JSON.parse(result.output)).toEqual(verdict);
  expect(result.error).toBeUndefined();
});

test("abrupt interruption stops a CLI that ignores SIGTERM and retains pre-crash output", async () => {
  const work = await mkdtemp(join(tmpdir(), "kgr-abrupt-cancel-"));
  const saved = process.env.KGR_CODEX_BIN;
  const fake = join(work, "fake-cli");
  const controller = new AbortController();
  let pending: ReturnType<typeof runLocal> | undefined;
  try {
    await Bun.write(
      fake,
      `#!/usr/bin/env bun\nimport {writeSync} from 'node:fs';\nprocess.on('SIGTERM',()=>{});\nwriteSync(1,'before-crash\\n');\nsetInterval(()=>{},1000);\n`,
    );
    await chmod(fake, 0o700);
    process.env.KGR_CODEX_BIN = fake;
    const transcript = join(work, "trace.jsonl");
    pending = runLocal({
      target: "codex:gpt-6-astra",
      effort: "medium",
      skillsRoot: work,
      evalCase: {
        id: "abrupt",
        description: "",
        prompt: "test",
        fixture: { evidence: {} },
        expected: {},
      },
      instructions: "test",
      transcript,
      signal: controller.signal,
      interruptSignal: "SIGKILL",
    });
    await untilOrHang(
      async () => (await Bun.file(transcript).exists()) && (await Bun.file(transcript).text()).includes("before-crash"),
      "the crashing CLI's output in its transcript",
    );
    expect(await Bun.file(transcript).text()).toContain("before-crash");
    controller.abort();
    const result = await pending;
    expect(result.interruptionSignal).toBe("SIGKILL");
    expect(result.exitCode).toBe(137);
    expect(result.error).toContain("incomplete");
    expect(await Bun.file(transcript).text()).toContain("before-crash");
  } finally {
    controller.abort();
    await pending;
    if (saved === undefined) delete process.env.KGR_CODEX_BIN;
    else process.env.KGR_CODEX_BIN = saved;
    await rm(work, { recursive: true, force: true });
  }
});

describe("the provider route", () => {
  const claudeRoute = { env: { ANTHROPIC_BASE_URL: "https://proxy.example.test", ANTHROPIC_AUTH_TOKEN: "settings-sentinel" } };
  const codexRoute = (url = "https://proxy.example.test/v1") =>
    `model_provider = "proxy"\n[model_providers.proxy]\nbase_url = ${JSON.stringify(url)}\n`;
  // A machine of its own: empty CLI configurations unless given, no route in the
  // environment, and fake CLIs that report the saved logins given.
  async function onMachine(
    machine: { claude?: unknown; codex?: string; env?: Record<string, string>; loggedIn?: boolean },
    body: (home: string) => Promise<void>,
  ) {
    const home = await mkdtemp(join(tmpdir(), "kgr-route-"));
    const keys = ["KGR_PROVIDER_PROXY", "KGR_CODEX_BIN", "KGR_CLAUDE_BIN", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "KGR_RESOLVED_MODELS"];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      if (machine.claude !== undefined) await Bun.write(join(home, "settings.json"), JSON.stringify(machine.claude));
      if (machine.codex !== undefined) await Bun.write(join(home, "config.toml"), machine.codex);
      const fake = join(home, "fake-cli");
      // Like Claude Code, an auth token in the environment, or in settings.json
      // when user settings load, outranks a saved login.
      await Bun.write(fake, [
        "#!/usr/bin/env bun",
        "const args = Bun.argv.slice(2);",
        `const loggedIn = ${machine.loggedIn ?? false};`,
        "const settings = Bun.file(new URL('settings.json', import.meta.url));",
        "const loaded = args.includes('auth') && args[args.indexOf('--setting-sources') + 1] !== '' && await settings.exists() ? await settings.json() : null;",
        "const token = process.env.ANTHROPIC_AUTH_TOKEN ?? loaded?.env?.ANTHROPIC_AUTH_TOKEN;",
        "if (args.includes('--version')) console.log('9.9.9');",
        "else if (args.includes('auth')) console.log(JSON.stringify({ loggedIn: loggedIn || !!token, authMethod: token ? 'oauth_token' : loggedIn ? 'claude.ai' : 'none' }));",
        "else if (args[0] === 'login') { console.log(loggedIn ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(loggedIn ? 0 : 1); }",
        "else {",
        "  const at = args.indexOf('--mcp-config');",
        "  const env = Object.fromEntries(['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'].map((key) => [key, process.env[key]]));",
        "  const home = process.env.CODEX_HOME;",
        "  const files = [...new Bun.Glob('*').scanSync({ cwd: home, dot: true })];",
        "  await Bun.write(new URL('run.json', import.meta.url), JSON.stringify({ args, env, codexHome: { home, files }, mcp: at < 0 ? null : await Bun.file(args[at + 1]).json() }));",
        "  console.log(JSON.stringify({ type: 'assistant', message: { model: args[args.indexOf('--model') + 1] } }));",
        "  console.log(JSON.stringify({ type: 'result', result: 'done' }));",
        "  console.log(JSON.stringify({ type: 'turn.completed' }));",
        "}",
      ].join("\n"));
      await chmod(fake, 0o700);
      for (const key of keys) delete process.env[key];
      Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, CODEX_HOME: home, KGR_CODEX_BIN: fake, KGR_CLAUDE_BIN: fake, ...machine.env });
      await body(home);
    } finally {
      for (const key of keys)
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      await rm(home, { recursive: true, force: true });
    }
  }
  const claude = "claude:claude-opus-5-5", codex = "codex:gpt-6-astra";
  // What the fixture server of a run is told about the route, and the run itself.
  async function fixtureRun(home: string, target: string) {
    await runLocal({
      target, effort: "medium", skillsRoot: home, instructions: "Test only",
      transcript: join(home, `${target.split(":")[0]}.jsonl`),
      evalCase: { id: "offline", description: "", prompt: "No action", fixture: { evidence: {} }, expected: {} },
    });
    const run = await Bun.file(join(home, "run.json")).json();
    const table = run.args.find((arg: string) => arg.startsWith("mcp_servers.fixture="));
    const server: any = run.mcp?.mcpServers.fixture ?? (Bun.TOML.parse(table) as any).mcp_servers.fixture;
    return { run, server };
  }

  test("Claude's settings.json turns the route on, and its endpoint and token reach the run", () =>
    onMachine({ claude: claudeRoute }, async (home) => {
      expect(providerRoute()).toBeDefined();
      expect(await preflight(claude)).toBe("9.9.9 via provider proxy");
      const { run, server } = await fixtureRun(home, claude);
      expect(run.env).toEqual(claudeRoute.env);
      expect(server.env.KGR_PROVIDER_PROXY).toBe("1");
    }));
  test("the environment turns the route on, alone or completed by settings.json", async () => {
    const { ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN } = claudeRoute.env;
    await onMachine({ env: claudeRoute.env }, async () => expect(providerRoute()).toBeDefined());
    await onMachine({ env: { ANTHROPIC_BASE_URL }, claude: { env: { ANTHROPIC_AUTH_TOKEN } } }, async () => expect(providerRoute()).toBeDefined());
  });
  test("Codex's selected model provider turns the route on, and its worker is told where both configurations are", () =>
    onMachine({ codex: codexRoute() }, async (home) => {
      expect(await preflight(codex)).toBe("9.9.9 via provider proxy");
      const { run, server } = await fixtureRun(home, codex);
      expect(run.args).toContain('model_provider="proxy"');
      expect(server.env.KGR_PROVIDER_PROXY).toBe("1");
      expect(server.env_vars).toContain("CLAUDE_CONFIG_DIR");
      expect(server.env.CODEX_HOME).toBe(home);
    }));
  test("a Codex run through a provider gets an empty home, so the person's AGENTS.md stays out of it", () =>
    onMachine({ codex: codexRoute() }, async (home) => {
      await Bun.write(join(home, "AGENTS.md"), "Deliver to merged.");
      const { run } = await fixtureRun(home, codex);
      expect(run.codexHome.home).not.toBe(home);
      expect(run.codexHome.files).toEqual([]);
      expect(codexHomeInstructions([codex])).toBeNull();
    }));
  test("a Codex run that needs the saved login keeps its home, and the instructions it carries are named", async () => {
    const machines = [
      { loggedIn: true },
      { loggedIn: true, codex: `${codexRoute()}requires_openai_auth = true\n` },
      // Codex ignores the flag on its built-in openai provider and signs in anyway.
      ...["", "requires_openai_auth = false\n"].map((flag) =>
        ({ loggedIn: true, codex: `${codexRoute().replace('"proxy"', '"openai"').replace("model_providers.proxy", "model_providers.openai")}${flag}` })),
      { loggedIn: true, codex: `${codexRoute()}gateway_oauth = { client_id = "evals" }\n` },
    ];
    for (const machine of machines)
      await onMachine(machine, async (home) => {
        expect((await fixtureRun(home, codex)).run.codexHome.home).toBe(home);
        expect(codexHomeInstructions([codex])).toBeNull();
        await Bun.write(join(home, "AGENTS.md"), "Deliver to merged.");
        await Bun.write(join(home, "AGENTS.override.md"), " \n");
        expect(codexHomeInstructions([codex])).toBe("AGENTS.md");
        // Codex takes a file with only a byte order mark, and skips one with only U+0085.
        await Bun.write(join(home, "AGENTS.override.md"), "\u0085");
        expect(codexHomeInstructions([codex])).toBe("AGENTS.md");
        await Bun.write(join(home, "AGENTS.override.md"), "\ufeff");
        expect(codexHomeInstructions([codex])).toBe("AGENTS.override.md");
        await Bun.write(join(home, "AGENTS.override.md"), "Stop at ready.");
        expect(codexHomeInstructions([claude, codex])).toBe("AGENTS.override.md");
        expect(codexHomeInstructions([claude])).toBeNull();
      });
  });
  test("a run names the instructions its Codex worker carries, before any model is called", () =>
    onMachine({ loggedIn: true }, async (home) => {
      await Bun.write(join(home, "AGENTS.md"), "Deliver to merged.");
      const worker = { worker: { model: codex, caseId: "w" } } as EvalCase;
      const options = { models: [claude], judges: { codex, claude }, sameFamilyJudge: true };
      expect((await resolveRunModels([worker], options)).codexHomeInstructions).toBe("AGENTS.md");
      expect((await resolveRunModels([], options)).codexHomeInstructions).toBeNull();
      delete process.env.KGR_RESOLVED_MODELS;
      process.env.KGR_CLAUDE_BIN = process.env.KGR_CODEX_BIN = "/nonexistent";
      const notice = spyOn(console, "error").mockImplementation(() => {});
      try {
        await expect(resolveRunModels([worker], options)).rejects.toThrow();
        expect(notice.mock.calls.flat().join("\n")).toContain("Codex runs also get AGENTS.md");
      } finally {
        notice.mockRestore();
      }
    }));
  test("without a configured route, saved logins are used and required", async () => {
    await onMachine({ loggedIn: true }, async (home) => {
      for (const target of [claude, codex]) {
        expect(await preflight(target)).toBe("9.9.9");
        expect((await fixtureRun(home, target)).server.env.KGR_PROVIDER_PROXY).toBe("0");
      }
    });
    await onMachine({}, async () => {
      for (const target of [claude, codex]) await expect(preflight(target)).rejects.toThrow(/login unavailable; run .*KGR_PROVIDER_PROXY=1/);
    });
  });
  test("a run's fixture server gets the models already settled, on both CLIs", () => {
    const settled = JSON.stringify({ "claude:opus": { model: "claude:claude-opus-7", version: "9.9.9 \"x\"" } });
    return onMachine({ loggedIn: true, env: { KGR_RESOLVED_MODELS: settled } }, async (home) => {
      for (const target of [claude, codex]) expect((await fixtureRun(home, target)).server.env.KGR_RESOLVED_MODELS).toBe(settled);
    });
  });
  test("a configuration that sets only part of a route, is not one", async () => {
    const { ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN } = claudeRoute.env;
    for (const machine of [
      { env: { ANTHROPIC_BASE_URL } },
      { claude: { env: { ANTHROPIC_BASE_URL } } },
      { claude: { env: { ANTHROPIC_AUTH_TOKEN } } },
      { claude: null },
      { codex: 'model_provider = "openai"\n' },
      { codex: '[model_providers.proxy]\nbase_url = "https://proxy.example.test/v1"\n' },
    ])
      await onMachine({ ...machine, loggedIn: true }, async () => {
        expect(providerRoute(), JSON.stringify(machine)).toBeUndefined();
        expect(await preflight(claude)).toBe("9.9.9");
      });
  });
  test("KGR_PROVIDER_PROXY=0 uses saved logins on a machine with a route, for the run and its workers", () =>
    onMachine({ claude: claudeRoute, codex: codexRoute(), env: { ...claudeRoute.env, KGR_PROVIDER_PROXY: "0" }, loggedIn: true }, async (home) => {
      for (const target of [claude, codex]) {
        expect(await preflight(target)).toBe("9.9.9");
        const { run, server } = await fixtureRun(home, target);
        expect(run.env).toEqual({});
        expect(run.args).not.toContain('model_provider="proxy"');
        expect(server.env.KGR_PROVIDER_PROXY).toBe("0");
      }
    }));
  test("KGR_PROVIDER_PROXY=1 forces the route, and empty detects it", async () => {
    await onMachine({ env: { KGR_PROVIDER_PROXY: "1" }, loggedIn: true }, async () => {
      expect(providerRoute()).toBeDefined();
      await expect(preflight(claude)).rejects.toThrow("Claude provider proxy unavailable");
      await expect(preflight(codex)).rejects.toThrow("Codex provider proxy needs");
    });
    await onMachine({ env: { KGR_PROVIDER_PROXY: "" }, claude: claudeRoute }, async () => expect(providerRoute()).toBeDefined());
    await onMachine({ env: { KGR_PROVIDER_PROXY: "" } }, async () => expect(providerRoute()).toBeUndefined());
  });
  test("any other KGR_PROVIDER_PROXY value is refused with the valid ones", () =>
    onMachine({ env: { KGR_PROVIDER_PROXY: "true" }, loggedIn: true }, async () => {
      for (const target of [claude, codex]) await expect(preflight(target)).rejects.toThrow(/must be 1 .* 0 .* unset .*"true"/);
    }));
  test("a detected route that cannot be used is an error, not a fallback to the saved login", async () => {
    await onMachine({ claude: { env: { ...claudeRoute.env, ANTHROPIC_BASE_URL: "https://openrouter.ai/api" } }, loggedIn: true }, async () => {
      await expect(preflight(claude)).rejects.toThrow(/per-token gateway.*KGR_PROVIDER_PROXY=0/);
    });
    await onMachine({ codex: codexRoute("https://api.openai.com/v1"), loggedIn: true }, async () => {
      await expect(preflight(codex)).rejects.toThrow(/per-token gateway.*KGR_PROVIDER_PROXY=0/);
      // One route applies to both CLIs, so Claude is told which one selected it.
      await expect(preflight(claude)).rejects.toThrow(/Claude provider proxy unavailable.*Codex's config\.toml/);
    });
  });
  test("empty configuration files are not a route", () =>
    onMachine({ codex: "" }, async (home) => {
      await Bun.write(join(home, "settings.json"), "");
      expect(providerRoute()).toBeUndefined();
    }));
  test("a configuration that does not parse is named, without its content, instead of read as no route", async () => {
    for (const [file, machine] of [
      ["settings.json", {}],
      ["config.toml", { codex: 'model_provider = "content-sentinel\n' }],
    ] as const)
      await onMachine({ ...machine, loggedIn: true }, async (home) => {
        if (file === "settings.json") await Bun.write(join(home, file), '{"env": content-sentinel');
        const refusal = await preflight(claude).then(() => "accepted", String);
        expect(refusal).toContain(`Cannot parse ${join(home, file)}`);
        expect(refusal).not.toContain("sentinel");
        process.env.KGR_PROVIDER_PROXY = "0";
        expect(await preflight(claude)).toBe("9.9.9");
      });
  });
  test("a configuration that cannot be read is named instead of read as no route", () =>
    onMachine({ loggedIn: true }, async (home) => {
      await mkdir(join(home, "settings.json"));
      await expect(preflight(claude)).rejects.toThrow(`Cannot read ${join(home, "settings.json")} (EISDIR)`);
    }));
  test("a process keeps its route, and the reason for it, when a CLI's configuration changes under it", () =>
    onMachine({ claude: claudeRoute, loggedIn: true }, async (home) => {
      expect(await preflight(claude)).toBe("9.9.9 via provider proxy");
      await rm(join(home, "settings.json"));
      expect(providerRoute({ ...process.env, KGR_PROVIDER_PROXY: "" }), "detection now finds no route").toBeUndefined();
      await expect(preflight(claude)).rejects.toThrow(/Claude provider proxy unavailable.*because Claude's environment or settings\.json/);
    }));
  test("a runner names and records the route it detected, and refuses an invalid setting before it writes anything", async () => {
    const run = async (home: string, runner = "run.ts", ...flags: string[]) => {
      const env: Record<string, string | undefined> = { ...process.env };
      // The fake CLI makes no model calls, so the runner's refusal of live runs in CI does not apply.
      delete env.CI;
      delete env.GITHUB_ACTIONS;
      const output = join(home, "results", "out.json");
      const proc = Bun.spawn(
        [process.execPath, "run", resolve(import.meta.dir, runner), "--model", claude, "--case", "prompting-settled-implementation", "--repeat", "1", "--same-family-judge", "--output", output, ...flags],
        { stdout: "pipe", stderr: "pipe", env },
      );
      const [, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      expect(code).toBe(1);
      return { output, stderr };
    };
    for (const [machine, authentication] of [[{ claude: claudeRoute }, "provider-proxy"], [{ loggedIn: true }, "native-cli-login"]] as const)
      await onMachine(machine, async (home) => {
        const { output, stderr } = await run(home);
        expect(await Bun.file(output).exists(), stderr).toBeTrue();
        expect((await Bun.file(output).json()).authentication).toBe(authentication);
        expect(stderr.includes("Using a provider proxy: Claude's environment or settings.json")).toBe(authentication === "provider-proxy");
        expect(stderr).not.toContain("sentinel");
      });
    await onMachine({ env: { KGR_PROVIDER_PROXY: "true" } }, async (home) => {
      for (const [runner, ...flags] of [["run.ts"], ["compare.ts", "--base-ref", "HEAD", "--allow-identical"]] as const) {
        const { stderr } = await run(home, runner, ...flags);
        expect(stderr, runner).toContain("KGR_PROVIDER_PROXY must be 1");
        expect(await readdir(home), runner).not.toContain("results");
      }
    });
  });
});

describe("the model a target names", () => {
  // Fake CLIs: Claude Code answers as `answers` and does not know `unknown`;
  // Codex lists `catalog`.
  async function withClis(clis: { answers?: string; unknown?: string; refusal?: string; catalog?: unknown[] }, body: () => Promise<void>) {
    const home = await mkdtemp(join(tmpdir(), "kgr-models-"));
    const saved = { KGR_CODEX_BIN: process.env.KGR_CODEX_BIN, KGR_CLAUDE_BIN: process.env.KGR_CLAUDE_BIN, KGR_RESOLVED_MODELS: process.env.KGR_RESOLVED_MODELS };
    try {
      delete process.env.KGR_RESOLVED_MODELS;
      const fake = join(home, "fake-cli");
      await Bun.write(fake, `#!/usr/bin/env bun
const args = Bun.argv.slice(2), model = args[args.indexOf("--model") + 1];
if (args.includes("--version")) console.log("9.9.9");
else if (args.includes("auth")) console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }));
else if (args[0] === "login") console.log("Logged in using ChatGPT");
else if (args[0] === "debug") console.log(${JSON.stringify(JSON.stringify({ models: clis.catalog ?? [] }))});
else if (${JSON.stringify(clis.refusal ?? "")}) { console.error(${JSON.stringify(clis.refusal ?? "")}); process.exit(1); }
else {
  if (model === ${JSON.stringify(clis.unknown ?? "")}) console.error("[claude-code:unrecognized_model] " + model);
  console.log(JSON.stringify({ type: "assistant", message: { model: ${JSON.stringify(clis.answers ?? null)} ?? model } }));
  console.log(JSON.stringify({ type: "result", result: "ok" }));
  console.log(JSON.stringify({ type: "turn.completed" }));
}`);
      await chmod(fake, 0o700);
      Object.assign(process.env, { KGR_CODEX_BIN: fake, KGR_CLAUDE_BIN: fake });
      await body();
    } finally {
      for (const [key, value] of Object.entries(saved))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      await rm(home, { recursive: true, force: true });
    }
  }
  const exact = async (target: string) => (await resolveModels([target])).get(target)?.model;

  test("a family stands for each of its releases and for no other model", () => {
    expect(isTarget("claude:opus", "claude:claude-opus-7")).toBeTrue();
    expect(isTarget("codex:astra", "codex:gpt-6.3-astra")).toBeTrue();
    expect(isTarget("claude:claude-opus-5-6", "claude:claude-opus-5-6")).toBeTrue();
    expect(isTarget("claude:opus", "claude:claude-fable-5-2")).toBeFalse();
    expect(isTarget("claude:claude-opus-5", "claude:claude-opus-5-6")).toBeFalse();
    expect(isTarget("codex:opus", "claude:claude-opus-5-6")).toBeFalse();
    expect(isTarget("codex:astra", "codex:gpt-6.3-astra-mini")).toBeFalse();
    expect(isTarget("claude:5", "claude:claude-opus-5-6")).toBeFalse();
  });

  test("Claude's family is the model that answers, and Codex's the one its catalog puts first", async () => {
    await withClis({ answers: "claude-opus-7" }, async () => expect(await exact("claude:opus")).toBe("claude:claude-opus-7"));
    const listed = (slug: string, priority: number, visibility = "list") => ({ slug, priority, visibility });
    await withClis({ catalog: [listed("gpt-6-astra", 9), listed("gpt-7-astra", 2), listed("gpt-8-astra", 1, "hide"), listed("gpt-7-sol", 1)] },
      async () => expect(await exact("codex:astra")).toBe("codex:gpt-7-astra"));
  });

  test("a run settles its judges and its cases' workers first, and keeps the answer", async () => {
    await withClis({ answers: "claude-opus-7" }, async () => {
      const worker = { worker: { model: "claude:opus", caseId: "w" } } as EvalCase;
      const options = { models: ["claude:claude-opus-7"], judges: { codex: "codex:gpt-7-sol", claude: "claude:opus" }, sameFamilyJudge: false };
      expect((await resolveRunModels([worker], options)).models).toEqual(["claude:claude-opus-7"]);
      process.env.KGR_CLAUDE_BIN = process.env.KGR_CODEX_BIN = "/nonexistent";
      expect(await exact("claude:opus")).toBe("claude:claude-opus-7");
      expect(await exact("codex:gpt-7-sol")).toBe("codex:gpt-7-sol");
    });
  });

  test("a live run settles the Opus worker a Fable parent starts, before it begins", async () => {
    await withClis({}, async () => {
      process.env.KGR_RESOLVED_MODELS = JSON.stringify({ "claude:opus": { model: "claude:claude-opus-7", version: "9.9.9" } });
      expect(await exactModels(["claude:claude-fable-7"])).toEqual(["claude:claude-fable-7"]);
      expect(await workerModelFor("claude:claude-fable-7")).toBe("claude:claude-opus-7");
      expect(await workerModelFor("codex:gpt-7-sol")).toBe("codex:gpt-7-sol");
    });
    await withClis({ unknown: "opus" }, async () => expect(exactModels(["claude:claude-fable-7"])).rejects.toThrow("does not know opus"));
  });

  test("models that cannot run stop the run together, each with its reason", async () => {
    await withClis({ unknown: "claude-opus-7", catalog: [] }, async () => {
      const failure = await resolveModels(["claude:claude-opus-7", "codex:astra", "claude:opus"]).catch((error: Error) => error.message);
      expect(failure).toContain("claude:claude-opus-7 cannot run: 9.9.9 does not know claude-opus-7");
      expect(failure).toContain("codex:astra cannot run: 9.9.9 lists no astra model");
    });
    await withClis({ refusal: "404 model not found" }, async () =>
      expect(await resolveModels(["claude:opus"]).catch((error: Error) => error.message)).toContain("404 model not found"));
    await withClis({ answers: "claude-sonnet-5-5" }, async () => {
      expect(await resolveModels(["claude:opus"]).catch((error: Error) => error.message)).toBe("claude:opus cannot run: it answered as claude:claude-sonnet-5-5");
    });
  });
});
