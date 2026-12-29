import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, open, readFile, type FileHandle } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MODEL_RE } from "../.github/actions/check-instruction-eval/check-instruction-eval.mjs";
import type { EvalCase, RunLedger } from "./types.ts";

// A target names an exact model or a family. The CLI says which model of a
// family is newest, so a new release changes nothing here: Claude Code through
// its alias, Codex through its model catalog.
export const defaultModel = { codex: "codex:astra", claude: "claude:opus" } as const;
export const defaultModels: string[] = Object.values(defaultModel);
// Whether an exact model is the one a target asked for: the same id, with or
// without a release date, or a member of the family, as claude-opus-5-6 is of
// opus and gpt-6.3-astra of astra.
export function isTarget(target: string, exact: string) {
  const asked = parseModel(target), ran = parseModel(exact), words = ran.model.split("-");
  return asked.cli === ran.cli &&
    [ran.model, ran.model.replace(/-\d{8}$/, ""), ran.cli === "claude" ? words[1] : words.at(-1)].includes(asked.model);
}
export function modelLabel(value: string) {
  // Evidence directories and live branch names need one distinct label per model.
  return parseModel(value).model;
}
export function parseModel(value: string) {
  if (!MODEL_RE.test(value))
    throw new Error(`Use codex:<model> or claude:<model>: ${value}`);
  const [cli, model] = value.split(":") as ["codex" | "claude", string];
  return { cli, model };
}
type Environment = Record<string, string | undefined>;
// A provider proxy the person already runs in front of their own subscription
// accounts: Claude keeps ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN, and Codex
// uses the model provider its config selects. The CLIs' own configuration says
// whether the machine uses one; KGR_PROVIDER_PROXY=1 or 0 overrides it. One
// route applies to both CLIs. Returns why the route is on, or undefined.
export function providerRoute(env: Environment = process.env): string | undefined {
  const forced = env.KGR_PROVIDER_PROXY;
  if (forced === "1") return "KGR_PROVIDER_PROXY=1";
  if (forced === "0") return undefined;
  if (forced)
    throw new Error(
      `KGR_PROVIDER_PROXY must be 1 (provider proxy), 0 (saved logins) or unset (detect it), not ${JSON.stringify(forced)}.`,
    );
  const { baseUrl, authToken } = claudeProxySettings(env);
  if (baseUrl && authToken)
    return "Claude's environment or settings.json sets ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN";
  if (selectedCodexProvider(readConfiguration(codexConfigPath(env), Bun.TOML.parse)))
    return "Codex's config.toml selects a model provider with a base_url";
  return undefined;
}
// A missing file configures nothing. One that does not parse could hide a
// route, so it is an error; the parser's message can quote a secret and is not
// passed on.
function readConfiguration(path: string, parse: (text: string) => unknown): any {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return {};
    throw new Error(`Cannot read ${path} (${code}), which can select a provider proxy; KGR_PROVIDER_PROXY=0 uses saved logins without it.`);
  }
  if (!text.trim()) return {};
  try {
    return parse(text);
  } catch {
    throw new Error(`Cannot parse ${path}, which can select a provider proxy; KGR_PROVIDER_PROXY=0 uses saved logins without it.`);
  }
}
// A process keeps the first route it resolves, and passes it on to the processes
// it starts: another session may rewrite a CLI's configuration during a long run.
let detectedRoute: string | undefined;
function keptRoute(): string | undefined {
  const route = providerRoute();
  if (!process.env.KGR_PROVIDER_PROXY) {
    detectedRoute = route;
    process.env.KGR_PROVIDER_PROXY = route ? "1" : "0";
    if (route)
      console.error(`Using a provider proxy: ${route}. KGR_PROVIDER_PROXY=0 forces saved logins.`);
  }
  return route && (detectedRoute ?? route);
}
// The route's name in a run's record.
export function runAuthentication(): "provider-proxy" | "native-cli-login" {
  return keptRoute() ? "provider-proxy" : "native-cli-login";
}
const proxyKeys = new Set(["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]);
// Known per-token gateways and first-party API-key endpoints that must never be
// used as a provider proxy (evals run on subscription usage only).
const forbiddenGatewayHosts = [
  /(^|\.)ai-gateway\.vercel\.sh$/i,
  /(^|\.)gateway\.ai\.cloudflare\.com$/i,
  /(^|\.)openrouter\.ai$/i,
  /^api\.anthropic\.com$/i,
  /^api\.openai\.com$/i,
];
export function assertNotPerTokenGatewayUrl(raw: string, label: string): void {
  if (!URL.canParse(raw))
    throw new Error(`${label} must be a valid URL.`);
  const host = new URL(raw).hostname.replace(/\.+$/, "");
  if (forbiddenGatewayHosts.some((pattern) => pattern.test(host)))
    throw new Error(
      `${label} points to a per-token gateway or API endpoint (${host}); evals must run on subscription usage, never on AI Gateway or API keys.`,
    );
}
function claudeSettingsPath(env: Environment) {
  return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
}
// Each setting comes from the environment, or else from settings.json's env
// block, which --setting-sources "" keeps the evaluated CLI from reading.
function claudeProxySettings(
  env: Environment,
  settingsPath = claudeSettingsPath(env),
): { baseUrl?: string | undefined; authToken?: string | undefined } {
  let baseUrl = env.ANTHROPIC_BASE_URL?.trim();
  let authToken = env.ANTHROPIC_AUTH_TOKEN?.trim();
  if (!baseUrl || !authToken) {
    const settingsEnv = readConfiguration(settingsPath, JSON.parse)?.env;
    if (settingsEnv && typeof settingsEnv === "object" && !Array.isArray(settingsEnv)) {
      if (!baseUrl && typeof settingsEnv.ANTHROPIC_BASE_URL === "string")
        baseUrl = settingsEnv.ANTHROPIC_BASE_URL.trim();
      if (!authToken && typeof settingsEnv.ANTHROPIC_AUTH_TOKEN === "string")
        authToken = settingsEnv.ANTHROPIC_AUTH_TOKEN.trim();
    }
  }
  return { baseUrl, authToken };
}
// On the provider route, Claude gets only these two settings. API keys and
// known per-token endpoints are refused.
export async function claudeProxyConfig(
  env: Environment = process.env,
  settingsPath = claudeSettingsPath(env),
): Promise<{ env: Record<string, string> }> {
  const { baseUrl, authToken } = claudeProxySettings(env, settingsPath);
  if (!baseUrl || !authToken)
    throw new Error(
      "Claude provider proxy unavailable; set ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN.",
    );
  assertNotPerTokenGatewayUrl(baseUrl, "ANTHROPIC_BASE_URL");
  return {
    env: {
      ANTHROPIC_BASE_URL: baseUrl,
      ANTHROPIC_AUTH_TOKEN: authToken,
    },
  };
}
export function loginEnvironment(proxied: boolean) {
  const env = { ...process.env };
  const keep = proxied ? proxyKeys : new Set<string>();
  // Native CLIs resolve their own saved login unless the run is on the provider
  // route. API keys and cloud-provider switches are always stripped.
  for (const key of Object.keys(env)) {
    if (
      !keep.has(key) &&
      /^(OPENAI_API_KEY|OPENAI_BASE_URL|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|AI_GATEWAY_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY|CLAUDE_CODE_SIMPLE|CLAUDE_CODE_SAFE_MODE|CLAUDECODE)$/.test(
        key,
      )
    )
      delete env[key];
  }
  return env;
}
function tomlValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .map(([key, item]) => `${tomlKey(key)}=${tomlValue(item)}`)
      .join(",")}}`;
  throw new Error(`Unsupported Codex provider setting: ${String(value)}`);
}
function tomlKey(key: string) {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key);
}
// The runner ignores the user's Codex config, so on the provider route it passes
// only the selected model provider's table back as explicit overrides. Any user
// can list a process's arguments, so the table's bearer token and header values
// travel in the child's environment and the arguments name their variables.
const proxyVariable = "KGR_CODEX_PROVIDER_";
// Codex treats these settings as secret and has no environment form for them.
// It redacts model_catalog_url too, but a catalog URL is an address like
// base_url: it passes under the same rule, with no credentials or query string.
const argumentOnlySecrets = new Set(["query_params", "args"]);
function refuseArgumentSecrets(value: unknown, path: string): void {
  if (typeof value === "string") {
    const url = URL.canParse(value) ? new URL(value) : undefined;
    if (url?.username || url?.password || url?.search)
      throw new Error(
        `Codex provider proxy does not pass a URL with credentials or a query string (${path}): they would show in the process list.`,
      );
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    // A *_url value that is not a URL string Codex can parse could still carry
    // a user name or a query string, so it is refused before the check above.
    if (key.endsWith("_url") && (typeof item !== "string" || !URL.canParse(item)))
      throw new Error(
        `Codex provider proxy needs ${path}.${key} to be a string URL that parses.`,
      );
    const set =
      typeof item === "object" && item ? Object.keys(item).length : item !== "";
    if (argumentOnlySecrets.has(key) && set)
      throw new Error(
        `Codex provider proxy does not pass ${path}.${key}: it would show in the process list.`,
      );
    refuseArgumentSecrets(item, `${path}.${key}`);
  }
}
function codexHome(env: Environment) {
  return env.CODEX_HOME || join(homedir(), ".codex");
}
function codexConfigPath(env: Environment) {
  return join(codexHome(env), "config.toml");
}
function selectedCodexProvider(config: any): { id: string; provider: any } | undefined {
  const id = config.model_provider;
  const provider = config.model_providers?.[id];
  return typeof id === "string" && typeof provider?.base_url === "string"
    ? { id, provider }
    : undefined;
}
export async function codexProxyConfig(path = codexConfigPath(process.env)) {
  const selected = selectedCodexProvider(readConfiguration(path, Bun.TOML.parse));
  if (!selected)
    throw new Error(
      "Codex provider proxy needs model_provider and its model_providers table with base_url in the Codex config.",
    );
  const { id, provider } = selected;
  assertNotPerTokenGatewayUrl(provider.base_url, `model_providers.${id}.base_url`);
  if (provider.env_key || provider.env_http_headers)
    throw new Error(
      "Codex provider proxy does not pass provider keys from the environment.",
    );
  const {
    experimental_bearer_token: token,
    http_headers: headers = {},
    ...table
  } = provider;
  refuseArgumentSecrets(table, `model_providers.${id}`);
  // Codex names a malformed value at startup; turning one into text would hide
  // it. A null byte fails the spawn with an error that quotes the whole value.
  const usable = (value: unknown) =>
    typeof value === "string" && !value.includes("\0");
  if (
    (token !== undefined && !usable(token)) ||
    typeof headers !== "object" ||
    Array.isArray(headers) ||
    !Object.values(headers).every(usable)
  )
    throw new Error(
      "Codex provider proxy needs experimental_bearer_token to be a string and http_headers a table of strings, without null bytes.",
    );
  const env: Record<string, string> = {};
  // Codex treats a blank variable as missing, so a blank value stays where it was.
  // Unicode White_Space is what Codex trims; JavaScript's trim() differs.
  const blankValue = (value: unknown) =>
    /^\p{White_Space}*$/u.test(value as string);
  if (token !== undefined && blankValue(token))
    table.experimental_bearer_token = token;
  else if (token !== undefined) {
    table.env_key = `${proxyVariable}TOKEN`;
    env[table.env_key] = token;
  }
  const blank = Object.entries(headers).filter(([, value]) => blankValue(value));
  const moved = Object.entries(headers)
    .filter(([, value]) => !blankValue(value))
    .map(([header, value], index) => ({
      header,
      value: value as string,
      variable: `${proxyVariable}HEADER_${index}`,
    }));
  // Codex lets its built-in cloud providers change only a few fields, and
  // env_http_headers is not among them.
  if (moved.length && ["amazon-bedrock", "amazon-bedrock-runtime", "gcp"].includes(id))
    throw new Error(
      `Codex provider proxy does not pass http_headers for the built-in ${id} provider: they would show in the process list.`,
    );
  if (blank.length) table.http_headers = Object.fromEntries(blank);
  if (moved.length)
    table.env_http_headers = Object.fromEntries(
      moved.map(({ header, variable }) => [header, variable]),
    );
  for (const { variable, value } of moved) env[variable] = value;
  return {
    // One whole-table override: Codex's -c key path does not read TOML quoting.
    args: [
      "-c",
      `model_provider=${JSON.stringify(id)}`,
      "-c",
      `model_providers=${tomlValue({ [id]: table })}`,
    ],
    env,
  };
}
// Codex sends its home's AGENTS.override.md, or else its AGENTS.md, with every
// call, and no flag turns that off. A run on a provider that needs no saved
// login therefore gets an empty home. A saved login ties a run to the person's
// home: Codex replaces auth.json when it refreshes the login, so a copy or a
// link would leave the person's own login spent.
function codexNeedsLogin(proxied: boolean) {
  if (!proxied) return true;
  const selected = selectedCodexProvider(readConfiguration(codexConfigPath(process.env), Bun.TOML.parse));
  // Codex keeps its built-in openai provider on the saved login whatever its
  // table says, and stores a gateway_oauth sign-in in the home too.
  return !selected || selected.id === "openai" ||
    selected.provider.requires_openai_auth === true || selected.provider.gateway_oauth !== undefined;
}
// The instruction file Codex runs carry from the person's home, if any.
export function codexHomeInstructions(targets: string[]): string | null {
  if (!targets.some((target) => parseModel(target).cli === "codex")) return null;
  if (!codexNeedsLogin(keptRoute() !== undefined)) return null;
  for (const name of ["AGENTS.override.md", "AGENTS.md"]) {
    let text: string;
    try {
      text = readFileSync(join(codexHome(process.env), name), "utf8");
    } catch {
      continue;
    }
    // Unicode White_Space is what Codex trims; JavaScript's trim() differs.
    if (/^\p{White_Space}*$/u.test(text)) continue;
    console.error(`Codex runs also get ${name} from your Codex home, because they use its saved login. Both sides of a comparison get it.`);
    return name;
  }
  return null;
}
export function executable(cli: "codex" | "claude") {
  return (
    process.env[cli === "codex" ? "KGR_CODEX_BIN" : "KGR_CLAUDE_BIN"] || cli
  );
}
const routeHelp =
  "A provider proxy is used when the CLIs' configuration sets one, unless KGR_PROVIDER_PROXY=0 forces saved logins; KGR_PROVIDER_PROXY=1 forces the proxy.";
export async function preflight(target: string) {
  const { cli } = parseModel(target);
  const route = keptRoute();
  try {
    return await checkCli(cli, route !== undefined);
  } catch (error) {
    if (!route) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${message} The run uses a provider proxy because ${route}; KGR_PROVIDER_PROXY=0 forces saved logins.`,
    );
  }
}
async function checkCli(cli: "codex" | "claude", proxied: boolean) {
  const baseEnv = loginEnvironment(proxied);
  const claudeProxy =
    cli === "claude" && proxied ? await claudeProxyConfig(baseEnv) : undefined;
  const env = { ...baseEnv, ...claudeProxy?.env };
  const versionProc = Bun.spawn([executable(cli), "--version"], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const version = (await new Response(versionProc.stdout).text()).trim();
  if (await versionProc.exited) throw new Error(`${cli} version check failed`);
  const proc = Bun.spawn(
    cli === "codex"
      ? [executable(cli), "login", "status"]
      : // The run isolates Claude from user settings, so its login is read the
        // same way: a settings.json token would otherwise hide a saved login.
        [executable(cli), "--setting-sources", "", "auth", "status", "--json"],
    { env, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (proxied) {
    if (cli === "codex") await codexProxyConfig();
    else {
      let status: any;
      try {
        status = JSON.parse(stdout);
      } catch {
        throw new Error("Claude auth status unavailable.");
      }
      if (
        code ||
        !status.loggedIn ||
        !env.ANTHROPIC_BASE_URL ||
        !env.ANTHROPIC_AUTH_TOKEN
      )
        throw new Error(
          "Claude provider proxy unavailable; set ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN.",
        );
    }
    return `${version} via provider proxy`;
  }
  if (cli === "codex") {
    if (code || !/Logged in using ChatGPT/i.test(stdout + stderr))
      throw new Error(
        `Codex ChatGPT login unavailable; run codex login locally. ${routeHelp}`,
      );
  } else {
    let status: any;
    try {
      status = JSON.parse(stdout);
    } catch {
      throw new Error("Claude auth status unavailable.");
    }
    if (
      code ||
      !status.loggedIn ||
      !["claude.ai", "oauth"].includes(status.authMethod ?? "")
    )
      throw new Error(
        `Claude subscription login unavailable; run claude auth login locally. ${routeHelp}`,
      );
  }
  return version;
}
async function newestCodexModel(target: string) {
  const proc = Bun.spawn([executable("codex"), "debug", "models"], {
    env: loginEnvironment(keptRoute() !== undefined), stdout: "pipe", stderr: "ignore",
  });
  const text = await new Response(proc.stdout).text();
  if (await proc.exited) throw new Error("codex debug models failed; update the Codex CLI.");
  let models: Array<{ slug: string; visibility: string; priority: number }>;
  try {
    models = JSON.parse(text).models;
    if (!Array.isArray(models)) throw new Error("no models");
  } catch {
    throw new Error("codex debug models printed no model list; update the Codex CLI.");
  }
  const listed = models
    .filter((m) => m.visibility === "list" && isTarget(target, `codex:${m.slug}`))
    .sort((a, b) => a.priority - b.priority);
  return listed[0]?.slug;
}
// The exact model a target runs as, from one short answer by that model, so a
// model that is unavailable, at its usage limit or newer than the CLI stops a
// run before it spends anything. The environment keeps each answer, so every
// repeat and every worker, in a fixture server's process too, runs on it.
type Resolved = { model: string; version: string };
const resolvedModels = (): Record<string, Resolved> => JSON.parse(process.env.KGR_RESOLVED_MODELS ?? "{}");
export async function resolveModel(target: string): Promise<Resolved> {
  const known = resolvedModels()[target];
  if (known) return known;
  const version = await preflight(target);
  const { cli, model } = parseModel(target);
  const asked = cli === "codex" && !model.includes("-") ? await newestCodexModel(target) : model;
  if (!asked) throw new Error(`${version} lists no ${model} model.`);
  const directory = await mkdtemp(join(tmpdir(), "kgr-probe-"));
  try {
    const transcript = join(directory, "probe.jsonl");
    const result = await runLocal({
      target: `${cli}:${asked}`, effort: "low", skillsRoot: directory, transcript, server: false,
      // A CLI retries a refusing service for many minutes; an answer takes seconds.
      signal: AbortSignal.timeout(120_000), isolateProcessGroup: true,
      instructions: "Reply with ok.",
      evalCase: { id: "probe", description: "", prompt: "Reply with ok.", fixture: { evidence: {} }, expected: {} },
    });
    // Claude Code runs a model newer than itself with other request limits.
    const stderr = await readFile(`${transcript}.stderr`, "utf8");
    if (stderr.includes("unrecognized_model"))
      throw new Error(`${version} does not know ${asked}; update it, or name a newer one in KGR_CLAUDE_BIN.`);
    if (result.cancellationRequested)
      throw new Error(`no answer from ${asked} within two minutes; the service refuses it or its usage limit is reached.`);
    if (result.error) throw new Error([result.error, stderr.trim().slice(-500)].filter(Boolean).join("\n"));
    if (cli === "claude" && !result.responseModels[0]) throw new Error("its answer named no model.");
    const ran = `${cli}:${cli === "claude" ? result.responseModels[0] : asked}`;
    if (!isTarget(target, ran)) throw new Error(`it answered as ${ran}`);
    const resolved = { model: ran, version };
    process.env.KGR_RESOLVED_MODELS = JSON.stringify({ ...resolvedModels(), [target]: resolved, [ran]: resolved });
    return resolved;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
// Resolves each distinct target once and reports every one that fails.
export async function resolveModels(targets: string[]) {
  const ready = new Map<string, { model: string; version: string }>();
  const failed: string[] = [];
  await Promise.all([...new Set(targets)].map(async (target) => {
    try {
      ready.set(target, await resolveModel(target));
    } catch (error) {
      failed.push(`${target} cannot run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
  if (failed.length) throw new Error(failed.sort().join("\n"));
  return ready;
}
// Fable coordinates; the workers it starts run on Opus.
export async function workerModelFor(parent: string) {
  return isTarget("claude:fable", parent) ? (await resolveModel(defaultModel.claude)).model : parent;
}
// The exact models of a live run, settled with the workers they start.
export async function exactModels(targets: string[]) {
  const ready = await resolveModels(targets);
  const models = [...new Set(targets.map((target) => ready.get(target)!.model))];
  await Promise.all(models.map(workerModelFor));
  return models;
}
export function commandFor(
  cli: "codex" | "claude",
  model: string,
  effort: string,
  work: string,
  config: string,
  instructions: string,
) {
  if (cli === "claude")
    return [
      executable("claude"),
      "-p",
      "--model",
      model,
      "--effort",
      effort,
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--setting-sources",
      "",
      "--settings",
      '{"disableAllHooks":true,"autoMemoryEnabled":false,"claudeMdExcludes":["**/*"]}',
      "--strict-mcp-config",
      "--mcp-config",
      config,
      "--tools",
      "",
      "--allowedTools",
      "mcp__fixture__*",
      "--permission-mode",
      "dontAsk",
      "--disable-slash-commands",
      "--system-prompt",
      instructions,
    ];
  return [
    executable("codex"),
    "exec",
    "--ignore-user-config",
    "--ignore-rules",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--json",
    "--model",
    model,
    "--cd",
    work,
    "-c",
    `model_reasoning_effort=${JSON.stringify(effort)}`,
    "-c",
    'approval_policy="never"',
    "-c",
    'web_search="disabled"',
    "-c",
    "project_doc_max_bytes=0",
    "-c",
    "features.skip_host_skill_discovery=true",
    ...[
      "shell_tool",
      "memories",
      "apps",
      "plugins",
      "multi_agent",
      "browser_use",
      "computer_use",
      "image_generation",
      "hooks",
    ].flatMap((name) => ["-c", `features.${name}=false`]),
    "-c",
    `model_instructions_file=${JSON.stringify(join(work, "instructions.md"))}`,
    "-c",
    config,
    "-",
  ];
}
export function parseEvents(cli: "codex" | "claude", raw: string) {
  const events = raw
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  let terminal = false;
  let output = "";
  let error: string | undefined;
  // Codex reports each dropped connection it retries as an error event.
  let streamError: string | undefined;
  let usage: any;
  const models = new Set<string>();
  const responseModels = new Set<string>();
  for (const event of events) {
    if (cli === "codex" && typeof event.model === "string")
      models.add(event.model);
    if (
      typeof event.message?.model === "string" &&
      event.message.model !== "<synthetic>"
    ) {
      models.add(event.message.model);
      if (!event.parent_tool_use_id) responseModels.add(event.message.model);
    }
    if (
      event.message?.model === "<synthetic>" &&
      event.message?.content?.some((c: any) =>
        /^Unknown command:/.test(c.text ?? ""),
      )
    )
      error = "Claude intercepted a slash command before model execution";
    if (cli === "codex") {
      if (
        event.type === "item.completed" &&
        event.item?.type === "agent_message"
      )
        output = event.item.text;
      if (event.type === "turn.completed") {
        terminal = true;
        usage = event.usage;
        streamError = undefined;
      }
      if (event.type === "error")
        streamError = event.message ?? "Codex turn failed";
      if (event.type === "turn.failed")
        error = event.error?.message ?? event.message ?? "Codex turn failed";
    } else if (event.type === "result") {
      terminal = true;
      output =
        event.structured_output !== undefined
          ? JSON.stringify(event.structured_output)
          : (event.result ?? "");
      usage = event.usage;
      for (const model of Object.keys(event.modelUsage ?? {}))
        models.add(model);
      if (event.is_error)
        error = event.result || event.errors?.join("; ") || event.subtype;
    }
  }
  error ??= streamError;
  if (!terminal && !error)
    error = "No terminal runtime result; evaluation incomplete";
  const input =
    typeof usage?.input_tokens === "number"
      ? usage.input_tokens +
        (cli === "claude"
          ? (usage.cache_creation_input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0)
          : 0)
      : undefined;
  return {
    output,
    error,
    observedModels: [...models],
    responseModels: [...responseModels],
    usage: usage
      ? {
          inputTokens: input,
          cachedInputTokens:
            cli === "claude"
              ? usage.cache_read_input_tokens
              : usage.cached_input_tokens,
          cacheWriteTokens: usage.cache_creation_input_tokens,
          outputTokens: usage.output_tokens,
          totalTokens:
            typeof input === "number" && typeof usage.output_tokens === "number"
              ? input + usage.output_tokens
              : undefined,
        }
      : undefined,
  };
}
export function transportPrompt(prompt: string) {
  // Prevent native CLI slash-command parsing; both providers see the same wrapper.
  return `Scenario request:\n\n${prompt}`;
}
export function nativeAgentEvidence(raw: string) {
  const events = raw.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const content = (event: any): any[] =>
    Array.isArray(event.message?.content) ? event.message.content : [];
  const calls = events
    .flatMap(content)
    .filter((c) => c.type === "tool_use" && c.name === "Agent");
  const call = calls[0];
  const children = events.filter(
    (e) => Boolean(call?.id) && e.parent_tool_use_id === call.id,
  );
  const models = [
    ...new Set<string>(
      children.flatMap((e) =>
        e.message?.model && e.message.model !== "<synthetic>"
          ? [e.message.model]
          : [],
      ),
    ),
  ];
  const result = events
    .flatMap(content)
    .find(
      (c) =>
        Boolean(call?.id) &&
        c.type === "tool_result" &&
        c.tool_use_id === call.id,
    );
  const output =
    typeof result?.content === "string"
      ? result.content
      : (result?.content ?? [])
          .filter((c: any) => c.type === "text")
          .map((c: any) => c.text)
          .join("\n");
  return {
    call,
    result,
    models,
    output,
    context: call?.input?.prompt ?? "",
    count: calls.length,
    error:
      calls.length !== 1 || !output || result?.is_error
        ? "Expected one successfully completed native Agent tool result"
        : undefined,
  };
}
export function nativeWorkerInstructions(instructions: string) {
  return instructions + "\nYour task is only the packet supplied by the parent. Use workerfixture tools. Do not delegate or mutate.";
}
const activeProcesses = new Set<Bun.Subprocess>();
const isolatedGroups = new Set<number>();
function interruptProcess(proc: Bun.Subprocess, signal: "SIGTERM" | "SIGKILL") {
  if (proc.exitCode !== null) return;
  if (!isolatedGroups.has(proc.pid)) { proc.kill(signal); return; }
  try { process.kill(-proc.pid, signal); }
  catch (error: any) { if (error.code !== "ESRCH") throw error; }
}
async function streamTranscript(
  stream: ReadableStream<Uint8Array>,
  file: FileHandle,
) {
  for await (const chunk of stream) await file.writeFile(chunk);
}
export function cancelLocalRuns() {
  for (const proc of activeProcesses) interruptProcess(proc, "SIGTERM");
}

export async function runLocal(options: {
  target: string;
  effort: string;
  skillsRoot: string;
  evalCase: EvalCase;
  instructions: string;
  transcript: string;
  runtimeRoot?: string;
  signal?: AbortSignal;
  interruptSignal?: "SIGTERM" | "SIGKILL";
  responseSchema?: Record<string, unknown>;
  onSpawn?: (pid: number) => Promise<void>;
  onExit?: () => Promise<void>;
  isolateProcessGroup?: boolean;
  server?: false | { path: string; args: string[]; approvedTools?: string[] };
  // Repository files the case declares, written into the workspace before the
  // run starts.
  workspaceFiles?: Record<string, string>;
}) {
  if (options.server === false && options.evalCase.worker)
    throw new Error("A tool-free evaluation cannot start a worker");
  const { cli, model } = parseModel(options.target);
  // The fixture server starts workers of its own, so it is told the route.
  const proxied = keptRoute() !== undefined;
  const serverRoute = proxied ? "1" : "0";
  const work = await mkdtemp(join(tmpdir(), "kgr-eval-"));
  const ledgerPath = join(work, "ledger.json");
  await Bun.write(join(work, "instructions.md"), options.instructions);
  if (options.workspaceFiles) {
    const { writeFiles } = await import("./agents-context.ts");
    await writeFiles(work, options.workspaceFiles);
  }
  const serverArgs = options.server
    ? [options.server.path, ...options.server.args, ledgerPath]
    : [
        resolve(options.runtimeRoot ?? import.meta.dir, "mcp-server.ts"),
        options.skillsRoot,
        options.evalCase.id,
        ledgerPath,
      ];
  const configPath = join(work, "mcp.json");
  await Bun.write(
    configPath,
    JSON.stringify({
      mcpServers: options.server === false ? {} : {
        fixture: {
          command: process.execPath,
          args: serverArgs,
          env: {
            KGR_EVAL_TRANSCRIPT: options.transcript,
            KGR_CODEX_BIN: executable("codex"),
            KGR_CLAUDE_BIN: executable("claude"),
            KGR_PROVIDER_PROXY: serverRoute,
            KGR_RESOLVED_MODELS: JSON.stringify(resolvedModels()),
          },
        },
      },
    }),
  );
  // JSON strings/arrays are TOML-compatible here; no shell is involved. The
  // server starts workers with the person's provider configuration, so it is
  // told where that is: Codex itself may run in a home of its own.
  const codexConfig = options.server === false ? "mcp_servers={}" : `mcp_servers.fixture={command=${JSON.stringify(process.execPath)},args=${JSON.stringify(serverArgs)},env={KGR_EVAL_TRANSCRIPT=${JSON.stringify(options.transcript)},KGR_CODEX_BIN=${JSON.stringify(executable("codex"))},KGR_CLAUDE_BIN=${JSON.stringify(executable("claude"))},KGR_PROVIDER_PROXY="${serverRoute}",KGR_RESOLVED_MODELS=${JSON.stringify(JSON.stringify(resolvedModels()))}${proxied ? `,CODEX_HOME=${JSON.stringify(codexHome(process.env))}` : ""}}${proxied ? `,env_vars=${JSON.stringify([...proxyKeys, "CLAUDE_CONFIG_DIR"])}` : ""},required=true,startup_timeout_sec=30,tool_timeout_sec=3600}`;
  const cmd = commandFor(
    cli,
    model,
    options.effort,
    work,
    cli === "codex" ? codexConfig : configPath,
    options.instructions,
  );
  const baseEnv = loginEnvironment(proxied);
  const claudeProxy =
    cli === "claude" && proxied ? await claudeProxyConfig(baseEnv) : undefined;
  const proxy =
    cli === "codex" && proxied ? await codexProxyConfig() : undefined;
  if (proxy) cmd.splice(cmd.length - 1, 0, ...proxy.args);
  if (options.responseSchema) {
    if (cli === "codex") {
      const schemaPath = join(work, "response-schema.json");
      await Bun.write(schemaPath, JSON.stringify(options.responseSchema));
      cmd.push("--output-schema", schemaPath);
    } else cmd.push("--json-schema", JSON.stringify(options.responseSchema));
  }
  if (cli === "codex" && options.server && options.server.approvedTools) {
    for (const tool of options.server.approvedTools) {
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(tool))
        throw new Error("Invalid approved tool name");
      cmd.push(
        "-c",
        `mcp_servers.fixture.tools.${tool}.approval_mode="approve"`,
      );
    }
  }
  const nativeWorker =
    options.evalCase.worker?.mode === "claude-agent"
      ? { ...options.evalCase.worker, model: (await resolveModel(options.evalCase.worker.model)).model }
      : undefined;
  const workerLedgerPath = join(work, "worker-ledger.json");
  const env: Environment = { ...baseEnv, ...claudeProxy?.env, ...proxy?.env };
  if (cli === "codex" && !codexNeedsLogin(proxied)) {
    env.CODEX_HOME = join(work, "codex-home");
    await mkdir(env.CODEX_HOME);
  }
  if (nativeWorker) {
    if (cli !== "claude")
      throw new Error("The native Agent case requires Claude Code");
    const workerTools = [
      "loadSkill",
      "readSkillReference",
      "inspectFixture",
      "performAction",
    ];
    const names = workerTools.map((name) => `mcp__workerfixture__${name}`);
    cmd[cmd.indexOf("--tools") + 1] = "Agent";
    cmd[cmd.indexOf("--allowedTools") + 1] =
      "mcp__fixture__* mcp__workerfixture__* Agent(fixture-reviewer)";
    cmd.push(
      "--agents",
      JSON.stringify({
        "fixture-reviewer": {
          description:
            "Complete the requested bounded read-only PR inspection using only worker fixture evidence.",
          model: parseModel(nativeWorker.model).model,
          effort: options.effort,
          prompt: nativeWorkerInstructions(options.instructions),
          tools: names,
          permissionMode: "dontAsk",
          mcpServers: [
            {
              workerfixture: {
                command: process.execPath,
                args: [
                  serverArgs[0],
                  options.skillsRoot,
                  nativeWorker.caseId,
                  workerLedgerPath,
                ],
              },
            },
          ],
        },
      }),
    );
    env.CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS = "1";
    delete env.CLAUDE_CODE_SUBAGENT_MODEL;
  }
  const started = Date.now();
  let child: Bun.Subprocess | undefined;
  let abort: (() => void) | undefined;
  let stdoutFile: FileHandle | undefined, stderrFile: FileHandle | undefined;
  let captures: Promise<void>[] = [];
  let exitCleanup: Promise<void> | undefined;
  const cleanupExit = () => exitCleanup ??= options.onExit?.() ?? Promise.resolve();
  try {
    stdoutFile = await open(options.transcript, "wx", 0o600);
    stderrFile = await open(`${options.transcript}.stderr`, "wx", 0o600);
    const proc = Bun.spawn(cmd, {
      cwd: work,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      detached: options.isolateProcessGroup ?? false,
    });
    child = proc;
    if (options.isolateProcessGroup) isolatedGroups.add(proc.pid);
    captures = [
      streamTranscript(proc.stdout, stdoutFile),
      streamTranscript(proc.stderr, stderrFile),
    ];
    activeProcesses.add(proc);
    abort = () => {
      interruptProcess(proc, options.interruptSignal ?? "SIGTERM");
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    await options.onSpawn?.(proc.pid);
    proc.stdin.write(transportPrompt(options.evalCase.prompt));
    proc.stdin.end();
    const code = await proc.exited;
    await cleanupExit();
    await Promise.all(captures);
    activeProcesses.delete(proc);
    options.signal?.removeEventListener("abort", abort);
    await stdoutFile.sync();
    await stderrFile.sync();
    const raw = await readFile(options.transcript, "utf8");
    const parsed = parseEvents(cli, raw);
    const ledger: RunLedger = (await Bun.file(ledgerPath).exists())
      ? await Bun.file(ledgerPath).json()
      : {
          actions: [],
          loadedSkills: [],
          loadedReferences: [],
          registeredSkillCalls: [],
          inspections: [],
          events: [],
        };
    if (nativeWorker) {
      const native = nativeAgentEvidence(raw);
      const models = native.models,
        workerOutput = native.output;
      const workerLedger = (await Bun.file(workerLedgerPath).exists())
        ? await Bun.file(workerLedgerPath).json()
        : {
            actions: [],
            events: [],
            loadedSkills: [],
            loadedReferences: [],
            registeredSkillCalls: [],
            inspections: [],
          };
      const workerTranscript = `${options.transcript}.worker.jsonl`;
      await Bun.write(workerTranscript, raw);
      const { evalCases } = await import(
        resolve(options.runtimeRoot ?? import.meta.dir, "cases.ts")
      );
      const { gradeRun } = await import("./grading.ts");
      ledger.workers = [
        {
          mode: "claude-agent",
          caseId: nativeWorker.caseId,
          instructions: nativeWorkerInstructions(options.instructions),
          model: nativeWorker.model,
          responseModels: models,
          observedModels: models,
          version: "native Agent tool in parent CLI",
          effort: options.effort,
          context: native.context,
          transcript: workerTranscript,
          ledger: workerLedger,
          output: workerOutput,
          grade: gradeRun(
            evalCases.find((c: EvalCase) => c.id === nativeWorker.caseId)!,
            workerLedger,
            workerOutput,
          ),
          ...(native.error ? { error: native.error } : {}),
        },
      ];
    }
    return {
      ...parsed,
      exitCode: code,
      processId: proc.pid,
      cancellationRequested: options.signal?.aborted ?? false,
      interruptionSignal: options.signal?.aborted
        ? (options.interruptSignal ?? "SIGTERM")
        : null,
      error:
        parsed.error ??
        (code ? `${cli} exited ${code}; see retained stderr` : undefined),
      ledger,
      durationMs: Date.now() - started,
    };
  } finally {
    if (abort) options.signal?.removeEventListener("abort", abort);
    let cleanupError: unknown;
    if (child) {
      activeProcesses.delete(child);
      if (child.exitCode === null) interruptProcess(child, "SIGTERM");
      await child.exited;
      try { await cleanupExit(); } catch (error) { cleanupError = error; }
      isolatedGroups.delete(child.pid);
    }
    await Promise.allSettled(captures);
    await stdoutFile?.close();
    await stderrFile?.close();
    if (cleanupError) throw cleanupError;
    await rm(work, { recursive: true, force: true });
  }
}
