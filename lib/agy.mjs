import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";

// Only the documented plain transcripts under the chosen brain directory.
// https://github.com/huggingface/funes-integrations/blob/main/agy/README.md
const conversation = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
async function transcript(root, id) {
  let directory = root;
  for (const part of [id, ".system_generated", "logs"]) {
    directory = join(directory, part);
    if (!(await lstat(directory)).isDirectory()) return;
  }
  // Both variants describe the same calls. Prefer the smaller, clipped copy.
  for (const name of ["transcript.jsonl", "transcript_full.jsonl"]) {
    const full = join(directory, name);
    const stat = await lstat(full).catch(() => null);
    if (!stat?.isFile() || !stat.size) continue;
    const relative = id + "/.system_generated/logs/" + name;
    return { key: relative, files: [{ name, full, relative }] };
  }
}

export async function agyInventory(root, progress = { left: 12000, skipped: 0 }) {
  if (!(await lstat(root)).isDirectory()) throw Error("Choose an Antigravity brain directory without symbolic links.");
  const ids = [], groups = [];
  for await (const entry of await opendir(root)) {
    if (--progress.left < 0) { progress.skipped++; break; }
    if (!entry.isDirectory()) continue;
    if (!conversation.test(entry.name)) { progress.skipped++; continue; }
    ids.push(entry.name);
  }
  ids.sort();
  for (let i = 0; i < ids.length; i += 8) {
    const chunk = await Promise.all(ids.slice(i, i + 8).map(id => transcript(root, id).catch(() => null)));
    for (const group of chunk) {
      if (group) groups.push(group);
      else progress.skipped++;
    }
  }
  return groups;
}

// The compact transcript JSON-encodes each argument again. The full one
// stores native strings. Do not recover CWD from messages or other sessions.
function arg(value) {
  if (typeof value !== "string" || value.length > 16384) return "";
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return ""; }
  }
  return value;
}

// Translate individual tool records into transient rows for eventLines().
// Tool i in planner step p has its result at p+1+i. Reserve slots for *all*
// calls, including ones we ignore. Never match a command to the next text row.
export function agyRows(row) {
  if (!row || row.source !== "MODEL" || !Number.isSafeInteger(row.step_index) ||
      row.step_index < 0 || row.step_index > 1e9) return [];
  const timestamp = row.created_at;
  const key = index => "agy-" + index;
  if (row.type === "PLANNER_RESPONSE") {
    if (row.status !== "DONE" || !Array.isArray(row.tool_calls) || row.tool_calls.length > 128) return [];
    return row.tool_calls.flatMap((tool, i) => {
      if (tool?.name !== "run_command") return [];
      const cmd = arg(tool.args?.CommandLine);
      const workdir = arg(tool.args?.Cwd);
      if (!cmd || cmd.length > 8192 || /<truncated[^>]*>/i.test(cmd)) return [];
      return [{ type: "function_call", name: "exec_command", call_id: key(row.step_index + 1 + i),
        timestamp, arguments: { cmd, workdir } }];
    });
  }
  if (!["RUN_COMMAND", "GENERIC"].includes(row.type)) return [];
  const call_id = key(row.step_index);
  const result = { type: "function_call_output", call_id, timestamp };
  if (row.status === "ERROR" || row.error) return [{ ...result, is_error: true }];
  const text = typeof row.content === "string" ? row.content : "";
  if (row.status === "RUNNING" && /background task/i.test(text)) return [{ ...result, session_id: call_id }];
  if (row.status !== "DONE") return [];
  const exit = /^Command exited with code (-?\d+)\.?\s*$/im.exec(text);
  if (!exit && row.type !== "RUN_COMMAND") return [];
  const output = /^(?:[ \t]*Command output:\s*)/im.exec(text);
  const body = output ? text.slice(output.index + output[0].length) : exit ? "" : text;
  return [{ ...result, output: body, ...(exit ? { exit_code: Number(exit[1]) } : {}) }];
}
