import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { activity } from "../lib/activity.mjs";
import { openCatalog } from "../lib/catalog.mjs";
import { saveService, snapshot } from "../lib/history.mjs";

const thread = "11111111-2222-4333-8444-555555555555";
const cwd = "C:\\Dev\\Lighthouse";
const at = "2025-02-14T12:23:00Z";
const rollout = "2025/02/14/rollout-2025-02-14T12-23-00-" + thread + ".jsonl";
const meta = { type: "session_meta", payload: { cwd, id: thread } };
const ready = port => "Listening on http://127.0.0.1:" + port + "/";
const powershell = cmd => '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "' + cmd + '"';

function command(id, cmd, output, exit = 0) {
  const call = { type: "function_call", call_id: id, name: "exec_command",
    arguments: JSON.stringify({ cmd, justification: "Preview the project for HIDDEN-USER" }) };
  const result = { type: "function_call_output", call_id: id, output: { exit_code: exit, output } };
  return [call, result].map(payload => ({ type: "response_item", timestamp: at, payload }));
}

function fixture(t, kind = "codex") {
  const tmp = mkdtempDisposableSync(join(tmpdir(), "board-recovery-"));
  const dir = join(tmp.path, "index");
  const root = join(tmp.path, { codex: ".codex/sessions", claude: ".claude/projects", agy: ".gemini/antigravity/brain" }[kind]);
  mkdirSync(root, { recursive: true });
  const source = { root, kind, id: kind, label: { codex: "Codex", claude: "Claude Code", agy: "Antigravity" }[kind] };
  const catalog = openCatalog(dir);
  catalog.change(state => state.sources.push(source));
  let index = activity(dir);
  t.after(() => { index.close(); catalog.close(); tmp.remove(); });
  return {
    source,
    catalog,
    get index() { return index; },
    reopen() { index.close(); index = activity(dir); },
    scan() { return index.scan(source); },
    cards() { return snapshot(catalog, index).services; },
    transcript(relative, rows) {
      const path = join(root, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, rows.map(row => JSON.stringify(row) + "\n").join(""));
    },
    history(rows) {
      const db = new DatabaseSync(join(dirname(root), "thread_history_1.sqlite"));
      try {
        // SQLite assigns rowid, including for non-command records between runs.
        db.exec("CREATE TABLE thread_items(thread_id TEXT, item_id TEXT, created_at_ms INTEGER, item_type TEXT, item_json TEXT)");
        const insert = db.prepare("INSERT INTO thread_items VALUES (?,?,?,?,?)");
        for (const [i, row] of rows.entries()) {
          const { type = "commandExecution", threadId = thread, time = Date.parse(at) + i * 100, ...fields } = row;
          const item = { cwd, status: "completed", exitCode: 0, startedAtMs: time, ...fields };
          insert.run(threadId, "item-" + i, time, type, JSON.stringify(item));
        }
      } finally { db.close(); }
    }
  };
}

test("Codex recovers a terminated HTTP server from the execution database only with evidence it served requests", async t => {
  const f = fixture(t);
  const request = '127.0.0.1 - - [14/Feb/2025 12:23:00] "GET /HIDDEN-PATH HTTP/1.1" 200 -';
  const stopped = { status: "failed", exitCode: 143, aggregatedOutput: request };
  f.history([
    { ...stopped, command: powershell("python -m http.server 8210") },
    { ...stopped, type: "agentMessage", command: powershell("python -m http.server 8211") },
    { ...stopped, command: powershell("python -m http.server 8212"), aggregatedOutput: "Terminated" },
    { ...stopped, command: powershell("python -m http.server 8213"), aggregatedOutput: request + "\nEADDRINUSE" },
    { ...stopped, command: powershell("python -m http.server 8214"), exitCode: 1 }
  ]);
  await f.scan();
  const cards = f.cards();
  assert.deepEqual(cards.map(c => [c.status, c.port, c.location]), [["ready", 8210, cwd]]);
  assert.equal(cards[0].uses[0].time, Date.parse(at));
  assert.match(cards[0].uses[0].ref, /thread_history_1\.sqlite/);
  f.reopen();
  await f.scan();
  assert.deepEqual(f.cards(), cards);
  assert.doesNotMatch(JSON.stringify([cards, f.index.db.prepare("SELECT data FROM positions").all()]), /HIDDEN-/);
});

test("Codex merges duplicate JSONL and SQLite runs within a thread and retains distinct sessions", async t => {
  const f = fixture(t);
  const cmd = "node api.js --port 4400";
  f.transcript(rollout, [meta, ...command("wrapped", cmd, ready(4400))]);
  await f.scan();
  const [original] = f.cards();
  assert.equal(original.count, 1);
  const execution = { command: "/bin/bash -lc '" + cmd + "'", aggregatedOutput: ready(4400) };
  f.history([execution, { ...execution, threadId: "11111111-2222-4333-8444-666666666666" }]);
  f.reopen();
  await f.scan();
  const cards = f.cards();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, original.id);
  assert.equal(cards[0].count, 2);
  assert.equal(f.index.getRuns().length, 2);
  assert.equal(cards[0].why, "Preview the project");
  assert.doesNotMatch(JSON.stringify(cards), /HIDDEN-/);
  await f.scan();
  assert.deepEqual(f.cards(), cards);
});

test("A weaker database copy never adds an extra launch to a ready transcript", async t => {
  const f = fixture(t);
  const cmd = "node api.js --port 4400";
  f.history([{ command: powershell(cmd), aggregatedOutput: "" }]);
  f.transcript(rollout, [meta, ...command("wrapped", cmd, ready(4400))]);
  await f.scan();
  assert.deepEqual(f.index.getRuns().map(run => run.status), ["ready"]);
});

test("Codex revisits a pending row completed in place without counting later commands twice", async t => {
  const f = fixture(t);
  f.history([
    { command: powershell("node api.js"), status: "inProgress", exitCode: null },
    { command: powershell("node server.js"), aggregatedOutput: ready(8081) }
  ]);
  const initial = await f.scan();
  assert.match(initial.coverage, /\b1 commands?\b/);
  assert.deepEqual(f.cards().map(c => c.port), [8081]);
  assert.equal((await f.scan()).coverage, initial.coverage);
  f.reopen();
  const db = new DatabaseSync(join(dirname(f.source.root), "thread_history_1.sqlite"));
  try {
    db.prepare("UPDATE thread_items SET item_json = json_set(item_json, '$.status', 'completed', '$.exitCode', 0, " +
      "'$.aggregatedOutput', ?) WHERE item_id='item-0'").run(ready(8080));
  } finally { db.close(); }
  const completed = await f.scan();
  assert.match(completed.coverage, /\b2 commands\b/);
  assert.deepEqual(f.cards().map(c => [c.port, c.count]), [[8081, 1], [8080, 1]]);
  assert.equal((await f.scan()).coverage, completed.coverage);
  assert.equal(f.index.getRuns().length, 2);
});

test("Upgrading a completed v2 scan recovers missed activity in unchanged files and keeps edits", async t => {
  const f = fixture(t);
  f.transcript(rollout, [meta, ...command("server", "node server.js", ready(3400)),
    ...command("plot", "python tools/plot.py --output exports/plot.html", "Completed")]);
  await f.scan();
  const server = f.cards().find(c => c.port === 3400);
  const edits = { id: server.id, name: "My lighthouse map", purpose: "Preview routes", state: "using", review: "2027-01-02" };
  saveService(f.catalog, f.index, edits);
  // Recreate the v2 cursor and its incomplete index without touching the source file.
  const hash = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
  const legacy = hash(hash("v2", "codex", f.source.root), rollout);
  assert.equal(f.index.db.prepare("UPDATE positions SET id=?").run(legacy).changes, 1);
  f.index.db.exec("DELETE FROM runs WHERE json_extract(data,'$.status')='artifact'");
  f.reopen();
  assert.equal((await f.scan()).scanned, 1);
  const cards = f.cards();
  assert.equal(cards.length, 2);
  const restored = cards.find(c => c.id === edits.id);
  for (const [field, value] of Object.entries(edits)) assert.equal(restored[field], value);
  assert.equal(restored.count, 1);
  const artifact = cards.find(c => c.status === "artifact");
  assert.equal(artifact.artifact, cwd + "\\exports\\plot.html");
  assert.equal(artifact.start, "python tools/plot.py");
  assert.equal((await f.scan()).scanned, 0);
  assert.deepEqual(f.cards(), cards);
});

test("A static preview launched from a build output directory is local service activity", async t => {
  const f = fixture(t);
  f.transcript(rollout, [meta, ...command("files", "python -m http.server 8120 --directory dist",
    "Serving HTTP on 0.0.0.0 port 8120 (http://0.0.0.0:8120/) ...")]);
  await f.scan();
  assert.deepEqual(f.cards().map(c => [c.status, c.url]), [["ready", "http://127.0.0.1:8120/"]]);
});

test("A main.js bind banner distinguishes a local service from a completed script", async t => {
  const f = fixture(t);
  f.transcript(rollout, [meta, ...command("bind", "node main.js", ready(7777), 130),
    ...command("script", "node main.js", "Report written")]);
  await f.scan();
  assert.deepEqual(f.cards().map(c => c.status).sort(), ["ready", "script"]);
  const service = f.cards().find(c => c.status === "ready");
  assert.equal(service.port, 7777);
  assert.match(service.name, /main\.js/);
});

test("Claude sidechain tool results in nested subagent transcripts recover successful script activity", async t => {
  const f = fixture(t, "claude");
  const row = (type, part) => ({ type, cwd, timestamp: at, isSidechain: true, message: { role: type, content: [part] } });
  f.transcript("C--Dev-Lighthouse/" + thread + "/subagents/agent-abc123.jsonl", [
    row("assistant", { type: "tool_use", id: "run", name: "Bash", input: { command: "python tools/render.py" } }),
    row("user", { type: "tool_result", tool_use_id: "run", is_error: false, content: "HIDDEN-RESULT" }),
    row("assistant", { type: "tool_use", id: "fail", name: "Bash", input: { command: "python tools/broken.py" } }),
    row("user", { type: "tool_result", tool_use_id: "fail", is_error: true, content: "HIDDEN-ERROR" })
  ]);
  await f.scan();
  assert.deepEqual(f.cards().map(c => [c.status, c.name, c.location]), [["script", "render.py", cwd]]);
  assert.match(f.cards()[0].uses[0].ref, /subagents\/agent-abc123\.jsonl/);
  assert.doesNotMatch(JSON.stringify(f.cards()), /HIDDEN-/);
});

test("Antigravity keeps one launch when a compact transcript appears after a full one", async t => {
  const f = fixture(t, "agy");
  const logs = thread + "/.system_generated/logs/";
  function write(name, encode) {
    const row = { source: "MODEL", status: "DONE", created_at: at };
    f.transcript(logs + name, [
      { ...row, type: "PLANNER_RESPONSE", step_index: 1, tool_calls: [
        { name: "read_file" }, { name: "run_command", args: { CommandLine: encode("npm run dev"), Cwd: encode(cwd) } }
      ] },
      { ...row, type: "GENERIC", step_index: 3, content: "Command exited with code 0.\nCommand output:\n" + ready(3100) }
    ]);
  }
  write("transcript_full.jsonl", s => s);
  await f.scan();
  assert.equal(f.cards()[0].count, 1);
  write("transcript.jsonl", JSON.stringify);
  f.reopen();
  await f.scan();
  assert.equal(f.index.getRuns().length, 1);
  assert.deepEqual(f.cards().map(c => [c.status, c.port, c.count]), [["ready", 3100, 1]]);
});
