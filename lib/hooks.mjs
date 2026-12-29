import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

// Each provider invokes the CLI with SessionStart JSON on stdin. The command
// contains only installation paths and a fixed provider name, never session data.
function handler(kind, cli) {
  const flag = "--disable-warning=ExperimentalWarning";
  if ([cli, process.execPath].some(path => /[\0\r\n]|\$\{/.test(path)))
    throw Error("Unsupported path in hook command.");
  if (kind === "claude") {
    // Claude Code's exec form handles spaces and avoids Git Bash dependencies.
    return { type: "command", command: process.execPath, args: [flag, cli, "hook", kind], timeout: 5 };
  }
  const windows = process.platform === "win32";
  if (windows && [process.execPath, cli].some(path => /[\u2018-\u201b]/.test(path)))
    throw Error("PowerShell hook paths cannot contain curly quotes.");
  const quote = path => "'" + path.replaceAll("'", windows ? "''" : "'\\''") + "'";
  const command = (windows ? "& " : "") + [quote(process.execPath), flag, quote(cli), "hook", kind].join(" ");
  return { type: "command", command, timeout: 5 };
}

function readConfig(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024)
    throw Error("Settings must be a regular file up to 4 MiB with no links.");
  const bytes = readFileSync(path);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

function parseSettings(text) {
  if (text === null) return {};
  const input = text.replace(/^\uFEFF/, "");
  let settings;
  try {
    settings = JSON.parse(input, (key, value, context) =>
      typeof value === "number" && String(value) !== context.source ? JSON.rawJSON(context.source) : value);
  } catch {
    // Never echo a parser message with a fragment of a private configuration.
    throw Error("Settings need valid JSON without comments or trailing commas.");
  }
  // JSON.parse silently drops duplicate keys. Compare key counts to prevent
  // rewriting ambiguous files. Match complete strings, including escaped quotes.
  const keys = str => [...str.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g)].filter(m => m[1]).length;
  if (keys(input) !== keys(JSON.stringify(settings)))
    throw Error("Duplicate keys in settings. Resolve them before changing hooks.");
  return settings;
}

function save(path, old, settings) {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path + ".board-" + randomUUID();
  const backup = temp + ".bak";
  const options = { mode: 0o600, flag: "wx", flush: true };
  const newline = old?.includes("\r\n") ? "\r\n" : "\n";
  const json = (old?.startsWith("\uFEFF") ? "\uFEFF" : "") +
    JSON.stringify(settings, null, 2).replaceAll("\n", newline) + newline;
  writeFileSync(temp, json, options);
  try {
    if (old !== null) writeFileSync(backup, old, options);
    if (readConfig(path) !== old) throw Error("Settings changed while saving. Try again.");
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
  return old === null ? "" : " Backup saved at " + backup + ".";
}

const object = value => value && typeof value === "object" && !Array.isArray(value) && !JSON.isRawJSON(value);
const local = path => typeof path === "string" && isAbsolute(path) &&
  (process.platform !== "win32" || /^[a-z]:[\\/]/i.test(path));

export function manageHook({ kind, action, cli, home, env = {} }) {
  let installed = false;
  try {
    if (!["codex", "claude"].includes(kind) || !["install", "remove", "status"].includes(action))
      throw Error("Choose codex or claude and install, remove or status.");
    if (!local(home) || !local(cli) || !cli.endsWith(".mjs"))
      throw Error("Use an absolute home directory and .mjs CLI path.");
    const codex = kind === "codex";
    const dir = (codex ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR) || join(home, "." + kind);
    if (!local(dir)) throw Error("Use an absolute local path for the agent settings directory.");
    const path = join(dir, codex ? "hooks.json" : "settings.json");
    const state = lstatSync(dir, { throwIfNoEntry: false });
    if (state && !state.isDirectory()) throw Error("Settings directory is linked or unsupported.");
    const old = readConfig(path);
    const settings = parseSettings(old);
    if (!object(settings) || ("hooks" in settings && !object(settings.hooks)))
      throw Error("Expected an object with a hooks section.");
    if (codex && (Object.keys(settings).some(key => !["description", "hooks"].includes(key)) ||
        ("description" in settings && typeof settings.description !== "string")))
      throw Error("Unsupported Codex hooks.json structure.");
    const groups = settings.hooks?.SessionStart === undefined ? [] : settings.hooks.SessionStart;
    if (!Array.isArray(groups) || groups.some(g => !object(g) || !Array.isArray(g.hooks) || !g.hooks.every(object)))
      throw Error("Unsupported SessionStart configuration.");
    const hook = handler(kind, cli);
    const group = { hooks: [hook] };
    const matches = groups.filter(g => isDeepStrictEqual(g, group));
    installed = matches.length > 0;
    if (action !== "remove") {
      if (settings.disableAllHooks || settings.allowManagedHooksOnly)
        throw Error("These settings disable user hooks.");
      if (codex) {
        const config = readConfig(join(dir, "config.toml")) || "";
        if (/^\s*(?:features\s*\.\s*)?(?:codex_)?hooks\s*=\s*false\b/m.test(config))
          throw Error("Codex hooks are disabled in config.toml.");
        // [hooks.state."..."] records trust, not another handler definition.
        if (/^\s*(?:\[\[?\s*hooks\s*(?:\.(?!\s*state\b)|\])|hooks\s*=\s*\{)/m.test(config))
          throw Error("Codex already uses TOML hooks. Manage SessionStart in config.toml.");
      }
    }
    const instructions = codex
      ? " Review and trust this command in Codex /hooks before it can run." +
        (process.platform === "win32" ? " Requires PowerShell." : "")
      : " Start a new local Claude Code session and check /hooks.";
    if (action === "status" || installed === (action === "install"))
      return { installed, message: installed ? "SessionStart configured." + instructions : "SessionStart hook absent." };
    if (action === "install") {
      if (!lstatSync(cli, { throwIfNoEntry: false })?.isFile()) throw Error("Missing CLI file.");
      if (groups.some(g => g.hooks.some(h => codex ? h.command === hook.command : Array.isArray(h.args) && h.args.includes(cli))))
        throw Error("A custom hook already references this command. Review it in /hooks.");
      settings.hooks ??= {};
      settings.hooks.SessionStart = [...groups, group];
    } else {
      settings.hooks.SessionStart = groups.filter(g => !matches.includes(g));
      if (!settings.hooks.SessionStart.length) delete settings.hooks.SessionStart;
      if (!codex && !Object.keys(settings.hooks).length) delete settings.hooks;
    }
    const backup = save(path, old, settings);
    installed = action === "install";
    return { installed, message: (installed ? "SessionStart configured." + instructions : "SessionStart hook removed.") + backup };
  } catch (error) {
    return { installed, message: "No changes. " + error.message };
  }
}
