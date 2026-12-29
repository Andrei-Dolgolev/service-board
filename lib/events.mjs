// Extract transient events from one local session row. The caller correlates IDs
// within a single file and discards command strings after classifying the launch.
const object = value => value && typeof value === "object" && !Array.isArray(value);
const string = value => typeof value === "string" ? value : "";
const key = value => typeof value === "number" && Number.isSafeInteger(value) ? String(value)
  : /^[\w.-]{1,160}$/.test(string(value)) ? value : "";

function stamp(value) {
  const ms = typeof value === "number" ? value : Date.parse(string(value));
  return Number.isFinite(ms) && ms > 0 && ms < 8640000000000000 ? ms : 0;
}

function decode(value) {
  if (typeof value !== "string" || value.length > 1024 * 1024 || !/^\s*[{[]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
}

// Only fixed labels may leave this classifier, never a quote, path, or command.
const purposes = [
  [/\b(?:visual(?:ly)?|inspect|check|verify|test)\b.*\b(?:ui|layout|appearance|responsive|rendering|screen|design)\b|\bscreenshots?\b/i, "Check the interface"],
  [/\b(?:smoke|integration|e2e|end.to.end)\s*tests?\b/i, "Run integration checks"],
  [/\b(?:verify|verifying|validate|validation|check|checking|inspect|inspecting|test|testing|tests)\b/i, "Verify local changes"],
  [/\b(?:demo|demonstrate|demonstration)\b/i, "Run a demo"],
  [/\b(?:preview|previewing)\b/i, "Preview the project"],
  [/\b(?:dev|development) server\b/i, "Development server"],
  [/\b(?:api|backend)\b/i, "API server"],
  [/\bdashboard\b/i, "Dashboard"],
  [/\b(?:frontend|web app|web application|website)\b/i, "Web application"],
  [/\b(?:local|web|http) server\b/i, "Local server"]
];
function purpose(value) {
  const text = string(value);
  if (text.length > 512 || /[\x00-\x1f]|password|credential|secret|access.key|api.key|bearer|token/i.test(text)) return "";
  return purposes.find(([pattern]) => pattern.test(text))?.[1] || "";
}

function shellCommand(raw) {
  if (typeof raw === "string") return raw.trim();
  if (!Array.isArray(raw) || !raw.length || !raw.every(arg => typeof arg === "string")) return "";
  const shell = raw[0].split(/[\\/]/).at(-1).replace(/\.exe$/i, "");
  const flag = /^(?:sh|bash|zsh|dash)$/i.test(shell) ? /^-[a-z]*c$/ :
    /^(?:pwsh|powershell)$/i.test(shell) ? /^-(?:command|c)$/i : /^cmd$/i.test(shell) ? /^\/c$/i : null;
  const index = flag ? raw.findIndex(arg => flag.test(arg)) : -1;
  if (index >= 0) return string(raw[index + 1]).trim();
  return raw.map(arg => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(" ").trim();
}

function call(id, input, time, claude = false) {
  if (!id || !object(input)) return [];
  const command = shellCommand(input.cmd ?? input.command);
  if (!command) return [];
  const cwd = string(input.workdir ?? input.cwd ?? input.working_directory);
  const reason = purpose(claude ? input.description : input.justification);
  return [{ type: "call", id, command, cwd, reason, time }];
}

// A URL in arbitrary output (docs, tests, client requests) is not a bind signal.
const binding = /^(?:local(?: url)?|(?:uvicorn |server |app |application )?(?:running|listening|started|available|serving)(?: on| at)?(?: local url)?|now listening on|starting development server at|serving http on|ready at)\s*:?\s+(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::| port )(\d{1,5})(?=[/\s]|$)/i;
const startup = /^(?:(?:vite(?:\s+v[\d.\w-]+)?\s+)?ready in \d+(?:\.\d+)?\s*(?:ms|s)\b|application startup complete\.?$|application started\. Press Ctrl\+C to shut down\.)/i;
const bindError = /\b(?:EADDRINUSE|address already in use|failed to bind|error while attempting to bind|error when starting dev server)\b/i;
const exit = /^(?:process exited with code|exit code|command failed with exit code|process completed with exit code)\s*:?\s*(-?\d+)\b/i;

const wildcard = /^(?:serving http on|(?:uvicorn |server )?(?:running|listening) (?:on|at))\s+(?:https?:\/\/)?(?:0\.0\.0\.0|\[::\]|::)(?::| port )(\d{1,5})(?=[/\s]|$)/i;
const request = /^(?:127\.0\.0\.1|::1)(?::\d+)?\s+-\s+(?:-\s+\[[^\]]+\]\s+)?"(?:GET|HEAD|POST|OPTIONS|PUT|PATCH|DELETE) \S+ HTTP\/[\d.]+"\s+[1-5]\d\d\b/;
function result(id, time, data) {
  let served = false, blocked = false, stopped = false;
  if (!id) return [];
  let ready = false, failed = false, running = false, exited = false, port = 0, session = "";
  function exitCode(code) {
    if (typeof code !== "number" && !/^-?\d+$/.test(string(code))) return;
    exited = true;
    stopped = [-1, -2, -15, 130, 137, 143].includes(Number(code)) ? Number(code) : 0;
    if (Number(code) !== 0) failed = true;
  }
  function inspect(raw, depth = 0) {
    if (depth > 4 || raw == null) return;
    const value = decode(raw);
    if (Array.isArray(value)) {
      for (const part of value) {
        if (part?.type === "text" || part?.type === "output_text") inspect(part.text, depth + 1);
      }
    } else if (object(value)) {
      if (value.is_error === true || value.interrupted === true ||
          ["failed", "declined", "cancelled", "canceled"].includes(value.status)) failed = true;
      exitCode(value.exit_code ?? value.exitCode ?? value.metadata?.exit_code);
      session ||= key(value.session_id);
      running ||= !!session || !!key(value.backgroundTaskId);
      for (const field of ["output", "stdout", "stderr", "aggregated_output", "content"]) {
        if (Object.hasOwn(value, field)) inspect(value[field], depth + 1);
      }
    } else if (typeof value === "string") {
      for (const rawLine of value.split(/[\r\n]/)) {
        const line = rawLine.slice(0, 1024).replace(/\x1b\[[\d;?]*[a-z]/gi, "").trim()
          .replace(/^(?:[➜➤→✓✔*+-]\s+|(?:INFO|DEBUG):\s+|ready - )/i, "");
        const status = exit.exec(line);
        if (status) exitCode(status[1]);
        if (bindError.test(line)) blocked = failed = true;
        served ||= request.test(line);
        const active = /^Process running with session ID:?\s+([\w.-]+)\s*$/i.exec(line);
        if (active) session ||= key(active[1]);
        running ||= !!session || /^Command running in (?:the )?background with ID:/i.test(line);
        const number = Number((binding.exec(line) || wildcard.exec(line))?.[1]);
        if (number > 0 && number <= 65535) port ||= number;
        ready ||= !!port || startup.test(line);
      }
    }
  }
  inspect(data);
  // A signal exit is only historical evidence with the server's own
  // access log or bind banner. A failed bind always wins.
  if (!blocked && stopped && (served || (port && stopped!==-1)) && !data.is_error &&
      !["declined", "cancelled", "canceled"].includes(data.status)) failed = false;
  running = running && !failed && !exited;
  const event = { type: "result", id, ready: (ready || served) && !failed, failed, port: failed ? 0 : port,
    time, running, ...(running && session ? { session } : {}) };
  if (exited && !failed && !stopped) event.completed = true;
  return [event];
}

function codex(row, time) {
  const wrapped = ["response_item", "event_msg"].includes(row.type);
  const item = wrapped ? row.payload : row;
  if (!object(item)) return [];
  if (["session_meta", "turn_context"].includes(row.type)) {
    const cwd = string(row.payload?.cwd);
    return cwd ? [{ type: "cwd", cwd }] : [];
  }
  const id = key(item.call_id ?? item.id);
  if (!id) return [];
  if (item.type === "function_call") {
    const name = string(item.name).replace(/^functions\./, "");
    const input = decode(item.arguments);
    if (name === "write_stdin") {
      const session = key(input?.session_id);
      return session ? [{ type: "poll", id, session }] : [];
    }
    if (["exec_command", "shell", "shell_command", "shell_exec"].includes(name)) return call(id, input, time);
  }
  if (item.type === "local_shell_call" && item.action?.type === "exec") return call(id, item.action, time);
  if (["function_call_output", "custom_tool_call_output"].includes(item.type)) return result(id, time, item);
  if (item.type === "exec_command_begin") {
    if (item.source === "unified_exec_interaction") {
      const session = key(item.process_id);
      return session ? [{ type: "poll", id, session }] : [];
    }
    return call(id, item, stamp(item.started_at_ms) || time);
  }
  if (item.type === "exec_command_end") return result(id, stamp(item.completed_at_ms) || time, item);
  return [];
}

export function eventLines(record, kind) {
  if (!object(record)) return [];
  const time = stamp(record.timestamp);
  if (kind === "codex") return codex(record, time);
  if (kind !== "claude") return [];
  const events = [];
  const cwd = string(record.cwd);
  if (cwd) events.push({ type: "cwd", cwd });
  const parts = record.message?.content;
  if (!Array.isArray(parts) || (record.message.role && record.message.role !== record.type)) return events;
  for (const part of parts) {
    if (record.type === "assistant" && part?.type === "tool_use" && ["Bash", "PowerShell"].includes(part.name)) {
      events.push(...call(key(part.id), part.input, time, true));
    }
    if (record.type === "user" && part?.type === "tool_result") {
      const data = parts.length === 1 && object(record.toolUseResult) ? { ...record.toolUseResult, ...part } : part;
      const [out] = result(key(part.tool_use_id), time, data);
      if (out && !out.failed && !out.running && part.is_error === false) out.completed = true;
      if (out) events.push(out);
    }
  }
  return events;
}
