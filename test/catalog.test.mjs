import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { clean, openCatalog } from "../lib/catalog.mjs";

const cli = join(import.meta.dirname, "..", "board.mjs");

function fixture(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), "service-board-cli-"));
  t.after(() => tmp.remove());
  const home = tmp.path;
  const dir = join(home, "state");
  const env = {
    HOME: home, USERPROFILE: home, SERVICE_BOARD_HOME: dir,
    CODEX_HOME: join(home, "local codex"), CLAUDE_CONFIG_DIR: join(home, "local claude"),
    SystemRoot: process.env.SystemRoot
  };
  function put(path, content) {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
    return file;
  }
  function run(args, input, failure = false) {
    const result = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, "inventory", ...args], {
      cwd: home, env, windowsHide: true, encoding: "utf8", timeout: 15000,
      input: input === undefined ? "" : JSON.stringify(input)
    });
    assert.ifError(result.error);
    assert.equal(result.status, failure ? 1 : 0, args.join(" ") + " " + result.stderr);
    return failure ? result.stderr : result.stdout;
  }
  const json = (...args) => JSON.parse(run([...args, "--json"]));
  return { home, dir, put, run, json };
}

test("Local agent roots and project files converge on one card per workspace across CLI runs", t => {
  const { home, put, run, json } = fixture(t);
  put("local codex/sessions/2026/06/07/rollout.jsonl", {
    type: "session_meta", payload: { cwd: "C:\\Dev\\Lighthouse", instructions: "do-not-store-this" }
  });
  put("local claude/projects/lighthouse/chat.jsonl", {
    type: "user", cwd: "/mnt/c/dev/lighthouse", message: { content: "do-not-store-this" }
  });
  put("workspaces/atlas/package.json", { name: "atlas", description: "Illustrate weather maps" });
  put("workspaces/atlas/README.md", "# Atlas\nOpen http://localhost:8234/private\n");
  run(["add", "codex", "--label", "Codex Work"]);
  run(["add", "claude", "--label", "Claude Personal"]);
  run(["add", "chatgpt", "--root", join(home, "workspaces")]);
  run(["add", "codex"]);
  const first = json("status");
  assert.equal(first.sources.length, 3);
  assert.ok(first.sources.every(s => s.status === "Connected" && !("cursor" in s)));
  assert.deepEqual(first.projects.map(p => p.name), ["Atlas", "Lighthouse"]);
  const [atlas, lighthouse] = first.projects;
  assert.equal(atlas.url, "http://localhost:8234/");
  assert.deepEqual(lighthouse.evidence.map(e => e.source).sort(), ["Claude Personal", "Codex Work"]);
  assert.doesNotMatch(JSON.stringify(first), /do-not-store-this|\/private/);
  const next = json("sync");
  assert.deepEqual(next.projects, first.projects);
  assert.ok(next.sources.every(s => !s.added && !s.linked && !s.scanned));
  assert.match(run(["status"]), /2 projects, 3 sources/);
  assert.match(run(["find", "8234"]), /Atlas/);
  assert.equal(json("find", "Claude").projects[0].matchingEvidence.source, "Claude Personal");
  assert.deepEqual(json("find", "absentword").projects, []);
  put("local codex/sessions/2026/06/08/new.jsonl", { type: "session_meta", payload: { cwd: "/work/Zephyr" } });
  assert.deepEqual(json("find", "Zephyr").projects.map(p => p.name), ["Zephyr"]);
  assert.equal(json("status").projects.length, 3);
});

for (const kind of ["codex", "claude"]) {
  test(kind + " SessionStart keeps only workspace metadata and disconnect stops later hook records", t => {
    const { run, json } = fixture(t);
    run(["add", kind]);
    const [source] = json("status").sources;
    const event = {
      hook_event_name: "SessionStart", cwd: "/work/River",
      prompt: "sensitive-test-message", transcript_path: "/work/transcript.jsonl",
      session_id: "synthetic-session", message: { content: "http://localhost:2468" }
    };
    const emit = payload => assert.equal(run(["hook", kind], payload), "");
    emit({ ...event, hook_event_name: "Stop" });
    emit({ ...event, cwd: "/work/.hidden" });
    assert.deepEqual(json("status").projects, []);
    emit(event);
    emit(event);
    const before = json("status").projects;
    assert.equal(before.length, 1);
    assert.equal(before[0].location, event.cwd);
    assert.equal(before[0].name, "River");
    assert.deepEqual(before[0].evidence, [
      { source: source.label, ref: "SessionStart", clue: "Session working directory" }
    ]);
    assert.doesNotMatch(run(["export"]), /transcript|sensitive-test-message|synthetic-session|2468/);
    run(["remove", source.id]);
    emit({ ...event, cwd: "/work/AfterRemoval" });
    assert.deepEqual(json("sync"), { sources: [], projects: before });
  });
}

test("Sync preserves the user's edits, including fields they intentionally cleared", t => {
  const { home, put, run, json } = fixture(t);
  const root = join(home, "custom source");
  run(["add", "folder", "--root", root]);
  assert.equal(json("status").sources[0].status, "Waiting for folder");
  const manifest = "custom source/data/package.json";
  put(manifest, { name: "original", description: "Initial description", scripts: { dev: "node app.js" } });
  const [found] = json("sync").projects;
  assert.equal(found.start, "npm run dev");
  const edits = { id: found.id, name: "Weather archive", purpose: "", state: "archived",
    review: "2030-06-02", start: "node local.js", url: "http://localhost:3322/", tags: "climate" };
  const saved = JSON.parse(run(["save"], edits));
  put(manifest, { name: "replacement", description: "Changed description", scripts: { serve: "node other.js" } });
  put("custom source/data/README.md", "# New title\nOpen http://localhost:8999/");
  const synced = json("sync");
  assert.equal(synced.projects.length, 1);
  assert.equal(synced.projects[0].evidence.length, saved.evidence.length + 1);
  for (const [key, value] of Object.entries(edits)) assert.equal(synced.projects[0][key], value, key);
});

test("Invalid commands and unsafe cards leave the isolated catalog unchanged", t => {
  const { dir, run, json } = fixture(t);
  for (const args of [["add", "unknown"], ["add", "folder"], ["add", "codex", "--root"], ["remove", "missing"]]) {
    assert.ok(run(args, undefined, true).trim());
  }
  assert.deepEqual(json("status"), { sources: [], projects: [] });
  for (const url of ["http://example.test/", "javascript:alert(1)", "https://u:p@example.test/",
    "https://example.test/?%74oken=example", "https://example.test/#api_key=abc"]) {
    assert.throws(() => clean({ name: "Sample", url }));
  }
  const db = openCatalog(dir);
  try {
    const card = db.save({ name: "Data", location: "D:\\Work\\Data", review: "2028-02-29" });
    const initial = db.read();
    assert.throws(() => db.save({ id: card.id, review: "2027-02-29" }), /review date/);
    assert.throws(() => db.save({ id: card.id, name: "  " }), /name/);
    assert.throws(() => db.save({ name: "Alias", location: "/mnt/d/work/data" }), /already/);
    assert.throws(() => db.save({ id: "missing", name: "Gone" }), /no longer/);
    assert.deepEqual(db.read(), initial);
  } finally { db.close(); }
});
