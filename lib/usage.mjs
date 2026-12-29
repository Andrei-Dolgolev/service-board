// Match typed MCP calls. Tool outputs are anonymous in most transcripts, so
// the caller must join mcpResult to a pending mcp ID within the same file.
const validId = id => typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id);
const identifier = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;
const sensitive = /password|passwd|secret|credential|bearer|cookie|oauth|login|api[_-]?key|token|private[_-]?key|(?:^|[-_])(?:auth|keychain|keyring|sk|ghp|gho|ghs|ghu|github_pat|xoxb|xoxp)[_-]|[a-f0-9]{20,}|[a-z0-9]{32,}/i;
const builtIn = new Set([
  "codex_app", "artifact_session", "node_repl", "cua_repl", "computer_use",
  "plugin_management", "password_manager", "safety_settings", "hotline", "automations"
]);

function names(server, tool, explicitApp) {
  if (![server, tool].every(part => typeof part === "string" && part.length <= 96 &&
    identifier.test(part) && !sensitive.test(part))) return [];
  if (builtIn.has(server.toLowerCase())) return [];
  if (server === "codex_apps") {
    // Respect explicit boundaries, including multi-word connector names.
    const app = explicitApp || tool.split("_")[0];
    if (!identifier.test(app) || !tool.startsWith(app + "_") || [...builtIn].some(name => tool.toLowerCase().startsWith(name + "_"))) return [];
    server += "__" + app;
    tool = tool.slice(app.length + 1);
    if (!identifier.test(tool)) return [];
  }
  return [{ server, tool }];
}

function qualified(value) {
  if (typeof value !== "string" || value.length > 220) return [];
  const [prefix, server, tool, verb, extra] = value.split("__");
  if (prefix !== "mcp" || extra !== undefined) return [];
  if (verb !== undefined) return server === "codex_apps" ? names(server, tool + "_" + verb, tool) : [];
  return names(server, tool);
}

// Only a single literal call is eligible. Strip string contents before checking
// the object grammar, without executing JavaScript or resolving any variables.
function wrapped(input) {
  if (typeof input !== "string" || input.length > 20000) return [];
  let code = input.trim().replace(/^\/\/\s*@exec:[^\r\n]*\r?\n/, "").trim().replace(/;\s*$/, "");
  const outer = /^text\s*\(([\s\S]*)\)$/.exec(code);
  if (outer) code = outer[1].trim();
  const call = /^await\s+tools\.(mcp__\w+)\s*\(([\s\S]*)\)$/.exec(code);
  if (!call) return [];
  const args = call[2].trim();
  if (args) {
    if (!args.startsWith("{") || !args.endsWith("}")) return [];
    const literal = args.replace(/"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'/g, '""')
      .replace(/([{,]\s*)[\w$]+\s*:/g, '$1"":').replace(/,\s*([}\]])/g, "$1");
    try { JSON.parse(literal); } catch { return []; }
  }
  return qualified(call[1]);
}

function failed(value) {
  if (typeof value === "string") {
    if (/^\s*(?:Error:|MCP error\b|tool call error:|failed to call tool\b)/i.test(value)) return true;
    if (value.length > 1024 * 1024 || !/^\s*\{/.test(value)) return false;
    try { value = JSON.parse(value); } catch { return false; }
  }
  return !!(value && (value.is_error === true || value.isError === true || value.success === false ||
    value.error || value.Err || ["failed", "cancelled", "declined"].includes(value.status) ||
    value.Ok?.isError === true || value.Ok?.is_error === true));
}

export function usageEvent(row, kind) {
  if (!row || typeof row !== "object") return [];
  const ms = typeof row.timestamp === "number" ? row.timestamp :
    typeof row.timestamp === "string" ? Date.parse(row.timestamp) : 0;
  const time = ms > 0 && ms < 8640000000000000 ? ms : 0;
  const use = (id, entries) => validId(id) ? entries.map(({ server, tool }) =>
    ({ type: "mcp", id, server, tool, time })) : [];
  const result = (id, error) => validId(id) ? [{ type: "mcpResult", id, failed: error, time }] : [];
  if (kind === "claude") {
    const parts = row.message?.content;
    if (row.isSidechain || !Array.isArray(parts) || (row.message.role && row.message.role !== row.type)) return [];
    const events = [];
    for (const part of parts) {
      if (row.type === "assistant" && part?.type === "tool_use") events.push(...use(part.id, qualified(part.name)));
      if (row.type === "user" && part?.type === "tool_result") events.push(...result(part.tool_use_id, failed(part)));
    }
    return events;
  }
  if (kind !== "codex") return [];
  const item = ["response_item", "event_msg"].includes(row.type) ? row.payload : row;
  const id = item?.call_id ?? item?.id;
  if (!validId(id)) return [];
  if (item.type === "function_call") {
    if (typeof item.namespace === "string" && item.namespace.startsWith("mcp__") && typeof item.name === "string") {
      return use(id, qualified(item.namespace + "__" + item.name));
    }
    return use(id, qualified(item.name));
  }
  if (item.type === "custom_tool_call" && item.name === "exec") return use(id, wrapped(item.input));
  if (item.type === "mcp_tool_call_begin") return use(id, names(item.invocation?.server, item.invocation?.tool));
  if (item.type === "mcp_tool_call_end") return result(id, failed(item.result));
  if (["function_call_output", "custom_tool_call_output"].includes(item.type)) {
    return result(id, failed(item) || failed(item.output));
  }
  return [];
}
