import assert from "node:assert/strict";
import test from "node:test";
import { usageEvent } from "../lib/usage.mjs";

const timestamp = "2026-04-04T05:06:07Z";
const time = Date.parse(timestamp);
const name = "mcp__demo_catalog__find";
const expected = { type: "mcp", server: "demo_catalog", tool: "find", id: "call_42", time };
const codex = (payload, type = "response_item") => usageEvent({
  timestamp, type, payload: { call_id: expected.id, ...payload }
}, "codex");
const wrapped = input => codex({ type: "custom_tool_call", name: "exec", input });
const claude = (type, content) => usageEvent({ timestamp, type, message: { role: type, content } }, "claude");

test("Codex calls preserve only provider, verb, ID and time across supported formats", () => {
  const args = { title: "never store this", url: "https://example.test/private", data: "hidden" };
  assert.deepEqual(codex({ type: "function_call", name, arguments: JSON.stringify(args) }), [expected]);
  assert.deepEqual(codex({ type: "function_call", namespace: "mcp__demo_catalog", name: "find" }), [expected]);
  assert.deepEqual(codex({ type: "mcp_tool_call_begin", invocation: {
    server: "demo_catalog", tool: "find", arguments: args
  } }, "event_msg"), [expected]);
  assert.deepEqual(codex({ type: "function_call", name: "mcp__codex_apps__issues_list_issues" }),
    [{ ...expected, server: "codex_apps__issues", tool: "list_issues" }]);
  assert.deepEqual(codex({ type: "function_call", name: "mcp__codex_apps__demo_notes__read_page" }),
    [{ ...expected, server: "codex_apps__demo_notes", tool: "read_page" }]);
});

test("Claude records genuine assistant MCP calls and user result blocks in order", () => {
  const use = { type: "tool_use", id: expected.id, name, input: { prompt: "not retained" } };
  assert.deepEqual(claude("assistant", [
    { type: "text", text: "mcp__unused__get" }, use, { ...use, id: "sh", name: "Bash" },
    { ...use, id: "fig", name: "mcp__example-desktop__get_design_context" }
  ]), [expected, { ...expected, id: "fig", server: "example-desktop", tool: "get_design_context" }]);
  const output = { type: "tool_result", tool_use_id: "call_42", content: "confidential" };
  assert.deepEqual(claude("user", [output, { ...output, tool_use_id: "fig", is_error: true }]), [
    { type: "mcpResult", id: expected.id, failed: false, time },
    { type: "mcpResult", id: "fig", failed: true, time }
  ]);
  assert.deepEqual(claude("user", [use]), []);
  assert.deepEqual(claude("assistant", [output]), []);
});

test("A single literal wrapped Codex call is recognized without evaluating JavaScript", () => {
  for (const code of [
    "text(await tools." + name + "({q:'hidden', tags:[1, 2], options:{deep:true,}}));",
    "await tools." + name + "()",
    '// @exec: {"yield_time_ms": 1000}\ntext( await tools.' + name + '({"argument":"nested (string)"}) )'
  ]) assert.deepEqual(wrapped(code), [expected], code);
  const call = "await tools." + name + "({})";
  for (const code of [
    "if (false) " + call, "text('" + call + "')", "// " + call,
    "text(" + call + ");" + call, "text(await Promise.all([" + call + "]))",
    "text(await tools." + name + "({a: " + call + "}))",
    "text(await tools." + name + "({a: calculate()}))",
    "text(await tools." + name + "({a: variable}))", "text(await tools.exec_command({cmd:'echo hi'}))"
  ]) assert.deepEqual(wrapped(code), [], code);
});

test("Tool outputs expose failure flags without returning output text", () => {
  const result = failed => [{ type: "mcpResult", id: expected.id, failed, time }];
  for (const type of ["function_call_output", "custom_tool_call_output"]) {
    assert.deepEqual(codex({ type, output: '{"isError":false,"content":"hidden"}' }), result(false));
    assert.deepEqual(codex({ type, output: '{"isError":true,"content":"hidden"}' }), result(true));
    assert.deepEqual(codex({ type, output: "tool call error: hidden" }), result(true));
  }
  assert.deepEqual(codex({ type: "mcp_tool_call_end", result: { Err: "hidden" } }, "event_msg"), result(true));
  assert.deepEqual(codex({ type: "mcp_tool_call_end", result: { Ok: { is_error: true } } }, "event_msg"), result(true));
  assert.deepEqual(codex({ type: "mcp_tool_call_end", result: { Ok: { content: [] } } }, "event_msg"), result(false));
});

test("Non-MCP operations, built-ins and sensitive or malformed names never become services", () => {
  for (const item of [
    "exec_command", "write_stdin", "functions.ask", "mcp__codex_app__read_thread", "mcp__node_repl__js",
    "mcp__codex_apps__plugin_management_search", "mcp__codex_apps__safety_settings_get",
    "mcp__codex_apps__sites_create_repository_credential", "mcp__local__read_api_key",
    "mcp__password_manager__fill", "mcp__foo__get_access_token", "mcp__site__get_secret",
    "mcp__user@example.test__find", "mcp__https://example.test__find", "mcp__x__tool?password=123",
    "mcp__foo__a__b", "mcp__missing", "mcp____", "mcp__service__" + "a".repeat(150), null
  ]) assert.deepEqual(codex({ type: "function_call", name: item }), [], item);
  assert.deepEqual(codex({ type: "message", name, content: "use this server" }), []);
  assert.deepEqual(codex({ type: "function_call", name, call_id: "invalid ID" }), []);
  assert.deepEqual(usageEvent({ type: "function_call", name, call_id: "c" }, "unknown"), []);
  assert.deepEqual(usageEvent(null, "codex"), []);
});
