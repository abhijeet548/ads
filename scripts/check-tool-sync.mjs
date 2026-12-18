#!/usr/bin/env node
// Keeps the AI tool list, the Prompt Library and every page/prompt that names a tool in sync.
// Runs as part of `pnpm typecheck` (and so before every commit/deploy). Fails when:
//   1. a registered MCP tool has no prompt in artifacts/api-server/src/mcp/promptLibrary.ts
//   2. the prompt library has a prompt for a tool that no longer exists
//   3. any source file names a tool (e.g. "google_list_campaigns" or `get_user_skills`) that does not exist
// Fix by adding/removing the prompt, or correcting the name. Non-tool ids that look like tool names go in ALLOW.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const TOOLS_DIR = join(ROOT, "artifacts/api-server/src/mcp/tools");
const LIBRARY = join(ROOT, "artifacts/api-server/src/mcp/promptLibrary.ts");
const SCAN = ["artifacts/api-server/src", "artifacts/adspirer/src"].map((d) => join(ROOT, d));
const SKIP_FILES = [/lib\/seed\.ts$/, /promptLibrary\.ts$/];

// Ids that look like tool names but are something else (playbook ids, change kinds, OAuth error codes, DB columns).
const ALLOW = new Set([
  "google_search_ads", "google_app_campaign", "google_performance_max", "meta_app_promotion",
  "meta_update_ad_set_budget_or_schedule", "factory_runs",
]);

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
});

const tools = new Set();
for (const f of walk(TOOLS_DIR)) {
  for (const m of readFileSync(f, "utf8").matchAll(/server\.tool\(\s*"([a-z0-9_]+)"/g)) tools.add(m[1]);
}
const lib = readFileSync(LIBRARY, "utf8");
const prompted = new Set([...lib.matchAll(/\{ tool: "([a-z0-9_]+)"/g)].map((m) => m[1]));

const problems = [];
for (const t of tools) if (!prompted.has(t)) problems.push(`No prompt in promptLibrary.ts for tool: ${t}`);
for (const t of prompted) if (!tools.has(t)) problems.push(`promptLibrary.ts has a prompt for a tool that does not exist: ${t}`);

// Verbs real tools use after the platform prefix (list, get, create, ...). A quoted name with one of these verbs
// that is not a real tool is a typo or a removed tool.
const PLATFORM = /^(google|meta|linkedin|tiktok|amazon|microsoft|chatgpt|factory)_/;
const verbs = new Set([...tools].filter((t) => PLATFORM.test(t)).map((t) => t.split("_")[1]));
const UTIL_PREFIX = /^(get|list|save|delete|schedule|manage|generate|audit|create)_/;
const utilTools = new Set([...tools].filter((t) => !PLATFORM.test(t)));

for (const f of SCAN.flatMap(walk)) {
  if (SKIP_FILES.some((r) => r.test(f))) continue;
  const src = readFileSync(f, "utf8");
  const rel = relative(ROOT, f);
  for (const m of src.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+){1,})\b/g)) {
    const name = m[1];
    if (tools.has(name) || ALLOW.has(name)) continue;
    const parts = name.split("_");
    // google_list_things: a platform tool name with a real verb
    const platformLike = PLATFORM.test(name) && parts.length >= 3 && verbs.has(parts[1]);
    // list_google_campaigns: old-style names with the verb first
    const verbFirst = /^(list|get|pause|enable|update|create|delete)_(google|meta|linkedin|tiktok|amazon|microsoft|chatgpt)_/.test(name);
    // list_user_skills: a utility-style name that shares words with a real utility tool (e.g. get_user_skills)
    const utilLike = !PLATFORM.test(name) && UTIL_PREFIX.test(name) &&
      [...utilTools].some((u) => u.split("_").slice(1).join("_") === parts.slice(1).join("_") || (parts.length >= 3 && u.endsWith("_" + parts.slice(1).join("_"))));
    if (platformLike || verbFirst || utilLike) problems.push(`${rel}: names a tool that does not exist: ${name}`);
  }
}

if (problems.length) {
  console.error(`check-tool-sync: ${problems.length} problem(s)\n  - ` + [...new Set(problems)].join("\n  - "));
  process.exit(1);
}
console.log(`check-tool-sync: OK (${tools.size} tools, all with prompts; no unknown tool names)`);
