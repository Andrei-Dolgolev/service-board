import assert from "node:assert/strict";
import test from "node:test";
import { eventLines } from "../lib/events.mjs";

const timestamp = "2026-02-01T04:05:06.000Z";
const time = Date.parse(timestamp);
const codex = payload => eventLines({ type: "response_item", timestamp, payload }, "codex");
const shell = (name, args) => codex({ type: "function_call", call_id: "c1", name, arguments: JSON.stringify(args) });
const result = (output, type = "function_call_output") => codex({ type, call_id: "c1", output })[0];
const claude = (type, content, other) =>
  eventLines({ type, timestamp, message: { role: type, content }, ...other }, "claude");
const idle = { type: "result", id: "c1", ready: false, failed: false, port: 0, time, running: false };

test("Codex only emits workspace changes and genuine shell calls with purpose labels", () => {
  const cwd = "C:\\Dev\\Studio";
  for (const type of ["session_meta", "turn_context"]) {
    assert.deepEqual(eventLines({ type, payload: { cwd, instructions: "private" } }, "codex"), [{ type: "cwd", cwd }]);
  }
  const command = "npm run dev";
  for (const [name, args] of [
    ["exec_command", { cmd: command }],
    ["functions.shell_command", { command }],
    ["shell", { command: ["bash", "-lc", command] }],
    ["shell", { command: ["C:\\Shell\\pwsh.exe", "-NoProfile", "-Command", command] }],
    ["shell", { command: ["npm", "run", "dev"] }]
  ]) {
    assert.deepEqual(shell(name, { ...args, workdir: cwd, justification: "Can I start the server to inspect the UI?" }),
      [{ type: "call", id: "c1", command, cwd, reason: "Check the interface", time }]);
  }
  const [local] = codex({ type: "local_shell_call", id: "s2", action: {
    type: "exec", command: ["sh", "-c", command], working_directory: cwd
  } });
  assert.equal(local.command, command);
  assert.equal(local.cwd, cwd);
  for (const justification of ["", "Arbitrary chat", "Start preview using my API key", "test\nprivate"]) {
    assert.equal(shell("exec_command", { cmd: command, justification })[0].reason, "");
  }
});

test("Live sessions and write_stdin polls are distinct from an actual startup signal", () => {
  const active = { ...idle, running: true, session: "22002" };
  assert.deepEqual(result("Process running with session ID 22002\nOutput:\n"), active);
  assert.deepEqual(result(JSON.stringify({ session_id: 22002, output: "" }), "custom_tool_call_output"), active);
  assert.deepEqual(shell("write_stdin", { session_id: 22002, chars: "sensitive input" }),
    [{ type: "poll", id: "c1", session: "22002" }]);
  assert.deepEqual(result(JSON.stringify({ output: JSON.stringify({
    session_id: 22002, output: "VITE v6.1.0 ready in 123 ms\n  ➜  Local:   http://localhost:5173/"
  }) }), "custom_tool_call_output"), { ...active, ready: true, port: 5173 });
  assert.deepEqual(result(JSON.stringify({ metadata: { exit_code: 0 }, output: "Done" })), {...idle,completed:true});
});

test("Recognized server bind lines retain only the loopback port", () => {
  for (const line of [
    "INFO:     Uvicorn running on http://127.0.0.1:8123 (Press CTRL+C to quit)",
    " * Running on http://127.0.0.1:8123",
    "Starting development server at http://localhost:8123/",
    "Serving HTTP on 127.0.0.1 port 8123 (http://127.0.0.1:8123/)",
    "\x1b[32m➜\x1b[0m  Local:  http://localhost:\x1b[1m8123\x1b[22m/",
    "Now listening on: https://[::1]:8123/private/page?data=hidden",
    "Server listening on localhost:8123",
    "Running on local URL:  http://127.0.0.1:8123"
  ]) assert.deepEqual(result(line), { ...idle, ready: true, port: 8123 }, line);
  assert.deepEqual(result("✓ Ready in 1.2s"), { ...idle, ready: true });
  assert.deepEqual(result("INFO: Application startup complete."), { ...idle, ready: true });
  for (const line of [
    "http://localhost:8123/", "GET http://localhost:8123", "Read the docs at http://localhost:8123",
    "Local: https://localhost:8123@other.example", "Local: http://127.0.0.1:99999/",
    "Listening on http://localhost:0", "Server running on http://localhost.example:8123",
    "Local: http://0.0.0.0:8123/", "Network: http://192.0.2.12:8123/", "Already ready!"
  ]) assert.deepEqual(result(line), idle, line);
});

test("Exit failures and refused binds override apparent startup and live session metadata", () => {
  const output = "Listening at http://localhost:9988\n";
  for (const value of [
    { output, session_id: 123, exit_code: 2 },
    JSON.stringify({ output, metadata: { exit_code: -1 } }),
    output + "Error: listen EADDRINUSE: address already in use",
    output + "Process exited with code 127",
    output + "Exit code: 1"
  ]) assert.deepEqual(result(value), { ...idle, failed: true });
});

test("Codex command events read typed fields without inferring active sessions from process IDs", () => {
  const event = data => eventLines({ type: "event_msg", payload: { call_id: "c1", ...data } }, "codex");
  assert.deepEqual(event({ type: "exec_command_begin", command: ["python", "-m", "http.server"],
    cwd: "/work/demo", started_at_ms: time }), [
    { type: "call", id: "c1", command: "python -m http.server", cwd: "/work/demo", reason: "", time }
  ]);
  assert.deepEqual(event({ type: "exec_command_end", aggregated_output: "Local: http://localhost:3010",
    completed_at_ms: time, exit_code: 0, process_id: "42" }), [{ ...idle, ready: true, port: 3010, completed:true }]);
  assert.deepEqual(event({ type: "exec_command_end", completed_at_ms: time, status: "declined" }),
    [{ ...idle, failed: true }]);
});

test("Claude emits ordered Bash and PowerShell calls and structured results, ignoring prose", () => {
  const cwd = "/work/app";
  const calls = claude("assistant", [
    { type: "text", text: "ready at localhost:1111" },
    { type: "tool_use", name: "Read", id: "skip", input: { command: "npm start" } },
    { type: "tool_use", name: "Bash", id: "c1", input: { command: "npm start", description: "Start demo at /work/app" } },
    { type: "tool_use", name: "PowerShell", id: "c2", input: { command: "node app.js", description: "Preview the site" } }
  ], { cwd });
  assert.deepEqual(calls, [
    { type: "cwd", cwd },
    { type: "call", id: "c1", command: "npm start", reason: "Run a demo", time, cwd: "" },
    { type: "call", id: "c2", command: "node app.js", reason: "Preview the project", time, cwd: "" }
  ]);
  const tool = { type: "tool_result", tool_use_id: "c1", content: [{ type: "text", text: "Local: http://localhost:5178" }] };
  assert.deepEqual(claude("user", [tool, { ...tool, tool_use_id: "c2", is_error: true }]), [
    { ...idle, ready: true, port: 5178 }, { ...idle, id: "c2", failed: true }
  ]);
  assert.deepEqual(claude("user", [{ ...tool, content: "Command running in background with ID: demoid" }]),
    [{ ...idle, running: true }]);
  assert.deepEqual(claude("user", [tool], { toolUseResult: { interrupted: true } }), [{ ...idle, failed: true }]);
});

test("Untrusted or unrelated rows cannot introduce launch events", () => {
  assert.deepEqual(codex({ type: "message", content: "Running on http://localhost:8000" }), []);
  assert.deepEqual(shell("shell_history", { command: "npm start" }), []);
  assert.deepEqual(codex({ type: "function_call", name: "shell", arguments: "{bad", call_id: "abc" }), []);
  assert.deepEqual(shell("write_stdin", { chars: "npm run start" }), []);
  const fake = [{ type: "tool_use", name: "Bash", id: "abc", input: { command: "npm start" } }];
  assert.deepEqual(claude("user", fake), []);
  assert.equal(claude("assistant", fake, { isSidechain: true, cwd: "/work/other" })[1].type, "call");
  assert.deepEqual(eventLines({ type: "turn_context", payload: { cwd: "/work/app" } }, "unknown"), []);
  for (const invalid of [null, 123, {}, [], "invalid"]) assert.deepEqual(eventLines(invalid, "codex"), []);
});
