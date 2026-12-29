import assert from "node:assert/strict";
import test from "node:test";
import { appendFileSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { activity } from "../lib/activity.mjs";
import { openCatalog } from "../lib/catalog.mjs";
import { saveService, serviceView, snapshot } from "../lib/history.mjs";

const date = year => year + "-06-15T12:00:00Z";
const cwd = "C:\\Dev\\Lighthouse";
const meta = { type: "session_meta", payload: { cwd, instructions: "HIDDEN-INSTRUCTIONS" } };
const codex = (id, payload, year = 2025) => ({
  timestamp: date(year), type: "response_item", payload: { ...payload, call_id: id }
});
const call = (id, cmd, year) => codex(id, {
  type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd, justification: "Verify HIDDEN-PROMPT" })
}, year);
const output = (id, output, year) => codex(id, { type: "function_call_output", output }, year);
const ready = port => "Listening on http://127.0.0.1:" + port + "/\nHIDDEN-OUTPUT";
const claude = (type, part) => ({
  type, timestamp: date(2026), cwd: "/mnt/c/Dev/Lighthouse", message: { role: type, content: [part] }
});
const lines = rows => rows.map(row => JSON.stringify(row) + "\n").join("");

function fixture(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), "board-activity-"));
  const dir = join(tmp.path, "db");
  const source = (kind, label) => ({ kind, label, root: join(tmp.path, kind), id: kind });
  const a = source("codex", "Codex Work"), b = source("claude", "Claude Personal");
  const catalog = openCatalog(dir);
  catalog.change(state => state.sources.push(a, b));
  let tracker = activity(dir);
  t.after(() => { tracker.close(); catalog.close(); tmp.remove(); });
  function put(src, relative, rows) {
    const file = join(src.root, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines(rows));
    return file;
  }
  function privateCheck() {
    const positions = tracker.db.prepare("SELECT data FROM positions").all();
    assert.doesNotMatch(JSON.stringify([tracker.getRuns(), positions]), /HIDDEN-|localhost:9999|tool_use_id|raw-client/);
  }
  return {
    a, b, put, catalog, privateCheck, get tracker() { return tracker; },
    reopen() { tracker.close(); tracker = activity(dir); },
    view(query = "") { return snapshot(catalog, tracker, query).services; }
  };
}

test("A repository, prose, orphan results and failed launches never establish use", async t => {
  const f = fixture(t);
  f.catalog.save({ name: "Repository only", location: cwd, url: "http://localhost:9999/" });
  f.put(f.a, "2024/01/01/session.jsonl", [
    meta,
    codex("chat", { type: "message", role: "assistant", content: "npm run dev\n" + ready(9999) }),
    output("orphan", ready(9999)),
    call("read", "cat README.md"), output("read", ready(9999)),
    call("failed", "node server.js"), output("failed", { output: ready(9999), exit_code: 1 }),
    call("refused", "npm run dev"), output("refused", "Error: listen EADDRINUSE"),
    call("pending", "python app.py")
  ]);
  f.put(f.a, "2024/01/02/different.jsonl", [output("pending", ready(9999))]);
  await f.tracker.scan(f.a);
  assert.deepEqual(f.tracker.getRuns(), []);
  assert.deepEqual(f.view(), []);
  f.privateCheck();
});

test("One history spans years and providers but keeps different ports and entry points separate", async t => {
  const f = fixture(t);
  const launch = [call("first", "node server.js", 2023), output("first", ready(8100), 2023)];
  f.put(f.a, "2023/06/15/start.jsonl", [meta, ...launch, ...launch]);
  f.put(f.a, "2025/06/15/start.jsonl", [
    meta, call("alternate", "node server.js"), output("alternate", ready(8200)),
    call("api", "node api.js"), output("api", ready(8100))
  ]);
  f.put(f.b, "lighthouse/session.jsonl", [
    claude("assistant", { type: "tool_use", id: "c1", name: "Bash",
      input: { command: "node server.js", description: "Preview the project for HIDDEN-USER" } }),
    claude("user", { type: "tool_result", tool_use_id: "c1", content: ready(8100) })
  ]);
  await f.tracker.scan(f.a);
  await f.tracker.scan(f.b);
  const cards = f.view();
  assert.equal(cards.length, 3);
  assert.equal(f.tracker.getRuns().length, 4);
  const [main] = cards;
  assert.equal(main.start, "node server.js");
  assert.equal(main.url, "http://127.0.0.1:8100/");
  assert.equal(main.status, "ready");
  assert.equal(main.count, 2);
  assert.match(main.first, /^2023-/);
  assert.match(main.last, /^2026-/);
  assert.deepEqual(main.uses.map(u => u.source), [f.b.label, f.a.label]);
  assert.deepEqual(main.uses.map(u => u.time), [Date.parse(date(2026)), Date.parse(date(2023))]);
  assert.ok(main.uses.every(u => u.ref.includes(".jsonl") && u.status === "ready"));
  assert.equal(main.uses[0].why, "Preview the project");
  assert.equal(f.view("8200")[0].start, "node server.js");
  assert.equal(f.view("8100").length, 2);
  assert.equal((await f.tracker.scan(f.a)).scanned, 0);
  assert.equal((await f.tracker.scan(f.b)).scanned, 0);
  assert.deepEqual(f.view(), cards);
  f.privateCheck();
});

test("Append retries a partial JSON line and a later session poll upgrades one process across restarts", async t => {
  const f = fixture(t);
  const file = f.put(f.a, "session.jsonl", [
    meta, codex("raw-client-start", { type: "custom_tool_call", name: "exec",
      input: 'text(await tools.exec_command({cmd:"npm run dev", justification:"Preview HIDDEN-NOTE"}))' })
  ]);
  const out = lines([codex("raw-client-start", { type: "custom_tool_call_output",
    output: JSON.stringify({ session_id: 21001, output: "HIDDEN-OUTPUT" }) })]);
  appendFileSync(file, out.slice(0, 40));
  await f.tracker.scan(f.a);
  assert.deepEqual(f.view(), []);
  f.privateCheck();
  f.reopen();
  appendFileSync(file, out.slice(40));
  await f.tracker.scan(f.a);
  assert.equal(f.view()[0].status, "process");
  const [process] = f.tracker.getRuns();
  f.privateCheck();
  f.reopen();
  appendFileSync(file, lines([
    codex("raw-client-poll", { type: "function_call", name: "write_stdin",
      arguments: JSON.stringify({ session_id: 21001, chars: "HIDDEN-INPUT" }) }),
    output("raw-client-poll", ready(5173))
  ]));
  const scan = await f.tracker.scan(f.a);
  assert.equal(scan.scanned, 1);
  const [run] = f.tracker.getRuns();
  assert.equal(run.key, process.key);
  assert.equal(run.status, "ready");
  assert.equal(run.port, 5173);
  assert.equal(f.tracker.getRuns().length, 1);
  assert.equal(f.view()[0].count, 1);
  f.privateCheck();
});

test("A failed poll removes an unconfirmed process without manufacturing a success", async t => {
  const f = fixture(t);
  const file = f.put(f.a, "running.jsonl", [
    meta, call("service", "npm start"), output("service", "Process running with session ID 951")
  ]);
  await f.tracker.scan(f.a);
  assert.equal(f.view()[0].status, "process");
  appendFileSync(file, lines([
    codex("poll", { type: "function_call", name: "write_stdin", arguments: '{"session_id":951}' }),
    output("poll", "Process exited with code 1")
  ]));
  await f.tracker.scan(f.a);
  assert.deepEqual(f.view(), []);
});

test("Successful MCP calls group by server across agents, separate from launches or HTTP contacts", async t => {
  const f = fixture(t);
  f.put(f.a, "results.jsonl", [
    meta, codex("raw-client-tool", { type: "custom_tool_call", name: "exec",
      input: 'text(await tools.mcp__demo_catalog__find({q:"HIDDEN-SEARCH"}))' }),
    codex("raw-client-tool", { type: "custom_tool_call_output", output: '{"isError":false,"content":"HIDDEN-DATA"}' }),
    codex("failed", { type: "function_call", name: "mcp__demo_catalog__find" }),
    output("failed", { isError: true, error: "HIDDEN-ERROR" }),
    call("health", "curl -fsS http://localhost:4100/health/HIDDEN-PATH"),
    output("health", { exit_code: 0, output: "HTTP/1.1 200 OK\nHIDDEN-BODY" }),
    call("missing", "curl http://localhost:4111/"), output("missing", "HTTP/1.1 404 Not Found")
  ]);
  f.put(f.b, "folder/results.jsonl", [
    claude("assistant", { type: "tool_use", id: "tool", name: "mcp__demo_catalog__catalog_search",
      input: { query: "HIDDEN-SEARCH" } }),
    claude("user", { type: "tool_result", tool_use_id: "tool", content: "HIDDEN-DATA" })
  ]);
  await f.tracker.scan(f.a);
  await f.tracker.scan(f.b);
  const cards = f.view();
  assert.equal(cards.length, 2);
  const tool = cards.find(card => card.status === "tool");
  assert.equal(tool.count, 2);
  assert.equal(tool.url, "");
  assert.equal(tool.start, "");
  assert.deepEqual(tool.uses.map(entry => entry.why), ["catalog search", "find"]);
  const visit = cards.find(card => card.status === "contact");
  assert.equal(visit.port, 4100);
  assert.equal(visit.start, "");
  assert.equal(visit.count, 1);
  f.privateCheck();
});

test("History keeps manual notes and edits but ignores unconfirmed attempts when stronger evidence exists", async t => {
  const f = fixture(t);
  f.put(f.a, "launch.jsonl", [meta, call("run", "node app.js"), output("run", ready(8100))]);
  await f.tracker.scan(f.a);
  const [run] = f.tracker.getRuns();
  const [view] = serviceView([run, { ...run, time: run.time + 1000, status: "attempt" }]);
  assert.equal(view.count, 1);
  assert.equal(view.status, "ready");
  assert.equal(serviceView([{ ...run, status: "attempt" }])[0].status, "attempt");
  saveService(f.catalog, f.tracker, { id: view.id, name: "Billing interface", state: "using" });
  saveService(f.catalog, f.tracker, { name: "Archive", purpose: "Manual note" });
  f.reopen();
  const [edited, manual] = f.view();
  assert.equal(edited.name, "Billing interface");
  assert.equal(edited.state, "using");
  assert.deepEqual(edited.uses, view.uses);
  assert.equal(manual.status, "manual");
  assert.equal(manual.count, 0);
  assert.deepEqual(manual.uses, []);
});
