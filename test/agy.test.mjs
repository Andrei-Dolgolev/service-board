import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { agyInventory, agyRows } from "../lib/agy.mjs";
import { eventLines } from "../lib/events.mjs";
import { recognize } from "../lib/launch.mjs";
import { localVisit, visitSucceeded } from "../lib/visits.mjs";

const planner = { source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", step_index: 7,
  created_at: "2026-03-01T10:22:13Z", content: "private answer", thinking: "private reasoning" };
const done = { ...planner, type: "GENERIC", step_index: 9 };
const run = args => ({ name: "run_command", args });
const rows = row => agyRows(row).flatMap(record => eventLines(record, "codex"));

test("inventory selects one plain transcript per UUID and counts unsupported folders", async t => {
  const tmp = await mkdtempDisposable(join(tmpdir(), "board-agy-"));
  t.after(() => tmp.remove());
  for (const id of [1,2,3]) {
    const logs = join(tmp.path, "00000000-0000-4000-8000-00000000000" + id, ".system_generated", "logs");
    await mkdir(logs, { recursive: true });
    if (id === 1) await writeFile(join(logs, "transcript.jsonl"), "{}\n");
    if (id !== 3) await writeFile(join(logs, "transcript_full.jsonl"), "{}\n");
    await writeFile(join(logs, "other.jsonl"), "{}\n");
  }
  await mkdir(join(tmp.path, "not-a-session"));
  const counts = { left: 100, skipped: 0 };
  const groups = await agyInventory(tmp.path, counts);
  assert.deepEqual(groups.map(group => group.files[0].name), ["transcript.jsonl", "transcript_full.jsonl"]);
  assert.equal(counts.skipped, 2);
});

test("planner preserves tool positions across ignored calls and decodes compact JSON arguments", () => {
  const cmd = "npm run dev -- --port 3030";
  const input = { ...planner, tool_calls: [
    { name:"read_file", args:{ CommandLine:"npm start" } },
    run({ CommandLine:JSON.stringify(cmd), Cwd:JSON.stringify("C:\\Work\\Atlas"), toolSummary:"private notes" }),
    run({ CommandLine:"cd /home/demo/app && uvicorn main:app" })
  ] };
  const calls = rows(input);
  assert.deepEqual(calls.map(e => e.id), ["agy-9", "agy-10"]);
  assert.equal(calls[0].command, cmd);
  assert.equal(calls[0].cwd, "C:\\Work\\Atlas");
  assert.equal(calls[1].cwd, "");
  assert.equal(recognize(calls[1].command, calls[1].cwd).location, "/home/demo/app");
  assert.doesNotMatch(JSON.stringify(calls), /private|read_file|npm start/);
  const [result] = rows({ ...done, content:"Created At: now\nCompleted At: later\nCommand exited with code 0.\n\nCommand output:\nLocal: http://localhost:3030/" });
  assert.equal(result.id, calls[0].id);
  assert.equal(result.ready, true);
  assert.equal(result.port, 3030);
});

test("failed, background and HTTP probes remain distinct", () => {
  const [active] = rows({ ...done, status:"RUNNING", content:"Tool is running as a background task with task id: private" });
  assert.equal(active.running, true);
  assert.equal(active.ready, false);
  assert.doesNotMatch(JSON.stringify(active), /private/);
  assert.equal(rows({ ...done, status:"ERROR", error:"denied" })[0].failed, true);
  assert.equal(rows({ ...done, content:"Command exited with code 1.\nCommand output:\nLocal: http://localhost:3000/" })[0].failed, true);
  const [probe] = agyRows({ ...done, content:'Command exited with code 0.\n\n Command output:\n{"ok":true}' });
  const request = localVisit("curl -fsS http://localhost:8000");
  assert.equal(visitSucceeded({ ...probe, failOnHttpError: request.failOnHttpError }), true);
  assert.equal(rows({ ...done, type:"RUN_COMMAND", content:"Listening on localhost:4401" })[0].port, 4401);
});

test("messages, unrelated results, untrusted calls and malformed steps are ignored", () => {
  const tool_calls = [run({CommandLine:"node server.js"})];
  for (const data of [
    null, {}, { ...planner, step_index:-2, tool_calls }, { ...planner, type:"USER_INPUT", tool_calls },
    { ...planner, source:"USER_EXPLICIT", tool_calls }, { ...planner, status:"ERROR", tool_calls },
    { ...planner, tool_calls:[run({CommandLine:"npm run dev <truncated>"})] },
    { ...planner, content:"run_command npm start" }, { ...done, content:"http://localhost:3000" },
    { ...done, status:"RUNNING", content:"pending" }, { ...done, type:"READ_FILE" }
  ]) assert.deepEqual(agyRows(data), []);
});
