// Night Shift crew: two Omega agents doing a dependency night-watch chore.
// Inspector reads public npm registry data and flags stale/risky pins;
// Reviewer checks the inspector's note against the raw evidence.
// Progress is checkpointed after every pass so a restarted process resumes
// instead of repeating finished work (pull-the-plug).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chatCompletionsModel, runAgent, tool } from "@future-agi/omega-core";

const ROOT = dirname(fileURLToPath(import.meta.url));
const RUNS = join(ROOT, "runs");
mkdirSync(RUNS, { recursive: true });
const LOG = join(RUNS, "nightshift.log");
const STATE = join(RUNS, "state.json");
const REPORT = join(RUNS, "morning-report.md");
const PASS_MS = Number(process.env.PASS_MS || 12 * 60 * 1000);
const TOTAL_MS = Number(process.env.TOTAL_MS || (6 * 60 + 5) * 60 * 1000);
const PACKAGES = [
  "@future-agi/omega-core", "@future-agi/omega-sdk", "@future-agi/omega-memory",
  "typescript", "eslint", "prettier", "vitest", "tsx", "zod", "commander",
  "chalk", "debug", "semver", "glob", "minimatch", "yaml", "dotenv",
];

function ts() { return new Date().toISOString(); }
function log(line) {
  const row = `${ts()} ${line}\n`;
  appendFileSync(LOG, row);
  process.stdout.write(row);
}
function loadState() {
  if (existsSync(STATE)) { try { return JSON.parse(readFileSync(STATE, "utf8")); } catch {} }
  return { startedAt: ts(), passes: [], findings: [] };
}
function saveState(s) {
  writeFileSync(STATE + ".tmp", JSON.stringify(s, null, 2));
  renameSync(STATE + ".tmp", STATE);
}

// Model provider, configured purely by environment (no keys in code):
//   MODEL_MODE=ollama            local Ollama OpenAI-compatible endpoint
//   MODEL_BASE_URL + MODEL_API_KEY + MODEL_NAME   any OpenAI-compatible API
const providers = [];
if (process.env.MODEL_MODE === "ollama") {
  const model = process.env.OLLAMA_MODEL || "qwen2.5:0.5b";
  const baseUrl = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434/v1";
  providers.push({ name: "ollama", model, provider: chatCompletionsModel({ id: "ollama", baseUrl, model, retry: false, firstByteTimeoutMs: 300000, streamIdleTimeoutMs: 300000 }) });
  log(`provider_ready name=ollama model=${model} local=true`);
} else if (process.env.MODEL_BASE_URL && process.env.MODEL_API_KEY && process.env.MODEL_NAME) {
  const { MODEL_BASE_URL: baseUrl, MODEL_API_KEY: apiKey, MODEL_NAME: model } = process.env;
  providers.push({ name: "cloud", model, provider: chatCompletionsModel({ id: "cloud", baseUrl, model, apiKey, retry: false, firstByteTimeoutMs: 120000, streamIdleTimeoutMs: 120000 }) });
  log(`provider_ready name=cloud model=${model} key_len=${apiKey.length}`);
}
if (!providers.length) { log("FATAL no model provider available (set MODEL_MODE=ollama or MODEL_BASE_URL/MODEL_API_KEY/MODEL_NAME)"); process.exit(2); }

if (process.argv.includes("--probe")) {
  const t0 = Date.now();
  try {
    const out = await askAgentProbe();
    log(`probe ok ms=${Date.now() - t0} content=${JSON.stringify(out.slice(0, 60))}`);
  } catch (e) { log(`probe ERR ms=${Date.now() - t0} ${String(e.message).slice(0, 160)}`); }
  process.exit(0);
}
async function askAgentProbe() {
  const p = providers[0];
  const out = await runAgent({ name: "probe", instructions: "Reply tersely.", model: p.name, providerDefaults: false },
    "Reply with exactly: OK", { providers: [p.provider] });
  return String(out.content || "").trim();
}

async function fetchPackage(name) {
  const r = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`npm registry ${r.status} for ${name}`);
  const d = await r.json();
  return { name, version: d.version, license: d.license || "unknown", deprecated: d.deprecated || null,
           deps: Object.keys(d.dependencies || {}).length, engines: d.engines || null };
}
const packageTool = tool({
  name: "get_package_info",
  description: "Fetch latest public npm registry metadata for one package",
  inputSchema: { name: "string" },
  execute: async ({ name }) => fetchPackage(name),
});

async function askAgent(role, instructions, prompt) {
  let lastErr;
  for (const p of providers) {
    try {
      const out = await runAgent(
        { name: role, instructions, model: p.name, tools: [packageTool], providerDefaults: false },
        prompt,
        { providers: [p.provider] },
      );
      return { text: String(out.content || "").trim(), provider: p.name };
    } catch (e) { lastErr = e; log(`agent_error role=${role} provider=${p.name} error=${String(e.message).slice(0, 160)}`); }
  }
  throw lastErr || new Error("all providers failed");
}

const state = loadState();
const resumed = state.passes.length > 0;
log(`crew_start pid=${process.pid} resumed=${resumed} completed_passes=${state.passes.length} pass_interval_ms=${PASS_MS} total_ms=${TOTAL_MS}`);
saveState(state);
const deadline = Date.parse(state.startedAt) + TOTAL_MS;

while (Date.now() < deadline) {
  const pass = state.passes.length + 1;
  const batch = [0, 1, 2].map((i) => PACKAGES[(pass * 3 + i) % PACKAGES.length]);
  log(`pass_start pass=${pass} packages=${batch.join(",")}`);
  try {
    const evidence = [];
    for (const name of batch) evidence.push(await fetchPackage(name));
    log(`evidence pass=${pass} ${evidence.map((e) => `${e.name}@${e.version}`).join(" ")}`);
    const insp = await askAgent("inspector",
      "You are a dependency night-watch inspector. Be terse and factual. Never invent versions.",
      `Public npm evidence (latest): ${JSON.stringify(evidence)}. For each package, one line: name@version, license, dependency count, and any risk (deprecated, missing license, heavy deps) or 'ok'. End with a one-line verdict.`);
    log(`inspector_done pass=${pass} provider=${insp.provider} chars=${insp.text.length}`);
    const rev = await askAgent("reviewer",
      "You are a reviewer. Check the inspector note against the raw evidence. Flag any invented or mismatched fact. Be terse.",
      `Raw evidence: ${JSON.stringify(evidence)}\nInspector note:\n${insp.text}\nReply with APPROVED or CORRECTED plus one line of reasoning.`);
    log(`reviewer_done pass=${pass} provider=${rev.provider} chars=${rev.text.length} verdict=${rev.text.slice(0, 40).replace(/\n/g, " ")}`);
    state.passes.push({ pass, at: ts(), packages: batch, inspector: insp.text, reviewer: rev.text, provider: insp.provider });
    state.findings.push(`- ${ts()} pass ${pass}: ${batch.join(", ")} — reviewer: ${rev.text.split("\n")[0].slice(0, 120)}`);
  } catch (e) {
    log(`pass_failed pass=${pass} error=${String(e.message).slice(0, 200)}`);
    state.passes.push({ pass, at: ts(), packages: batch, error: String(e.message).slice(0, 200) });
  }
  saveState(state);
  writeFileSync(REPORT, `# Morning report — dependency night watch\n\nStarted: ${state.startedAt}\nUpdated: ${ts()}\nPasses completed: ${state.passes.length}\n\n## Findings\n${state.findings.join("\n")}\n`);
  log(`checkpoint_saved pass=${pass} next_pass=${pass + 1}`);
  const remain = deadline - Date.now();
  if (remain <= 0) break;
  const wait = Math.min(PASS_MS, remain);
  log(`sleeping ms=${wait} until_next_pass`);
  await new Promise((r) => setTimeout(r, wait));
}
log(`crew_complete passes=${state.passes.length} started=${state.startedAt} ended=${ts()}`);
