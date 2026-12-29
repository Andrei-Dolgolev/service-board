import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { scanSource } from "../lib/sources.mjs";

async function fixture(t) {
  const tmp = await mkdtempDisposable(path.join(tmpdir(), "board-fixture-"));
  t.after(() => tmp.remove());
  const root = path.join(tmp.path, "chosen");
  await mkdir(root);
  const put = async (relative, text) => {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  };
  return { root, put, outside: path.join(tmp.path, "sibling") };
}
const codex = cwd => JSON.stringify({ type: "session_meta", payload: { cwd, instructions: "private instructions" } });
const clone = value => JSON.parse(JSON.stringify(value));

test("Codex reads cwd from dated session metadata, handles a large header and skips unchanged files", async t => {
  const {root,put} = await fixture(t);
  await put("2026/07/12/rollout-2026-07-12.jsonl", JSON.stringify({
    type: "session_meta", payload: { cwd: "\\\\?\\C:\\Dev\\Studio", instructions: "private ".repeat(20000) }
  }));
  await put("2026/07/12/ignored.md", "# Should stay hidden");
  await put("backups/unrelated.jsonl", codex("/work/wrong"));
  const options = { root, kind: "codex", label: "Codex · Work" };
  const result = await scanSource(options);
  assert.equal(result.scanned, 1);
  assert.equal(result.more, false);
  assert.equal(result.items[0].name, "Studio");
  assert.equal(result.items[0].location, "C:\\Dev\\Studio");
  assert.equal(result.items[0].evidence[0].source, options.label);
  assert.match(result.items[0].evidence[0].ref, /rollout-2026-07-12.jsonl · line 1/);
  assert.doesNotMatch(JSON.stringify(result), /private|instructions|ignored/);
  const next = await scanSource({ ...options, cursor: clone(result.cursor) });
  assert.equal(next.scanned, 0);
  assert.deepEqual(next.items, []);
  await put("2026/07/13/new.jsonl", codex("/work/new-project"));
  const update = await scanSource({ ...options, cursor: next.cursor });
  assert.deepEqual(update.items.map(it => it.name), ["new-project"]);
  assert.equal(update.scanned, 1);
});

test("Claude keeps POSIX cwd, ignores messages and sidechain data, and accepts a changed session", async t => {
  const {root,put} = await fixture(t);
  await put("-home-demo-Api/session.jsonl", [
    "malformed", JSON.stringify({ type: "user", message: { cwd: "/work/wrong" } }),
    JSON.stringify({ type: "assistant", cwd: "/work/hidden", isSidechain: true }),
    JSON.stringify({ type: "assistant", cwd: "/home/demo/Api", message: {
      role: "assistant", content: "confidential localhost:8088/route"
    } })
  ].join("\n"));
  await put("-home-demo-Api/subagents/agent.jsonl", JSON.stringify({ type: "user", cwd: "/work/unrelated" }));
  const result = await scanSource({ root, kind: "claude" });
  assert.equal(result.scanned, 1);
  assert.equal(result.items.length, 1);
  const [item] = result.items;
  assert.equal(item.name, "Api");
  assert.equal(item.location, "/home/demo/Api");
  assert.equal(item.url, "");
  assert.equal(item.evidence[0].source, "Claude Code");
  assert.match(item.evidence[0].ref, /line 4$/);
  assert.doesNotMatch(JSON.stringify(result), /confidential|8088|hidden|wrong|unrelated/);
  await put("-home-demo-Api/session.jsonl", JSON.stringify({ type: "user", cwd: "/work/editor" }));
  assert.equal((await scanSource({ root, kind: "claude", cursor: result.cursor })).items[0].name, "editor");
});

test("assistant paths, hidden, generic, credential-bearing and system workspaces are ineligible", async t => {
  const {root,put} = await fixture(t);
  const paths = ["/home/demo", "/home/demo/.ssh", "/home/demo/vendor/libs", "/home/demo/.cache/data",
    "/mnt/c/Users/demo", "/home/demo/../other", "C:\\Users\\demo\\Documents\\ChatGPT",
    "C:\\Users\\demo\\AppData\\data", "C:\\Windows\\System32", "C:\\Dev\\secret", "a; rm -rf b", "/tmp/work"];
  await put("api-key.jsonl", codex("/work/hidden"));
  await put("demo.jsonl", [...paths.map(codex), JSON.stringify({
    type: "response_item", payload: { cwd: "/work/not-allowed", role: "assistant", content: "localhost:8080" }
  })].join("\n"));
  const result = await scanSource({ root, kind: "codex" });
  assert.deepEqual(result.items, []);
  assert.doesNotMatch(JSON.stringify(result.cursor), /api-key|secret|ssh|8080/);
});

test("ChatGPT combines README and manifest, ignores ordinary notes and scripts, and survives invalid files", async t => {
  const {root,put} = await fixture(t);
  await put("News/README.md", "# News\nOrganize stories.\nlocalhost:4321/privateroute");
  await put("News/package.json", '{"name":"@team/news","scripts":{"dev":"do-not-keep"}}');
  await put("Charts/pyproject.toml", '[project]\nname = "charts"\ndescription = "Draw charts."');
  await put("Draw/README.md", "~~~sh\n# Example comment\n~~~\n# Draw\nA sample drawing application.");
  await put("Draw/main.py", "do-not-read");
  await put("Notes/README.md", "# Grocery list tool\nSome ordinary notes about a tool.\nlocalhost:4321/");
  for (const dir of ["originals", "research", "simulations", "designs"]) {
    await put("Archive/" + dir + "/tool/package.json", '{"name":"example"}');
  }
  await put("docs/README.md", "# Example\nlocalhost:9876");
  await put(".git/README.md", "# Hidden");
  await put("node_modules/package.json", '{"name":"dependency"}');
  await put("broken.jsonl", codex("/work/hidden"));
  await put("package.json", "{bad");
  await put("README.md", "# Large\n" + "x".repeat(300000));
  await put(".env", "private");
  const result = await scanSource({ root, kind: "chatgpt", label: "ChatGPT · Work" });
  assert.deepEqual(result.items.map(it => it.name).sort(), ["Draw", "News", "charts"]);
  const news = result.items.find(it => it.name === "News");
  assert.equal(news.location, path.join(root, "News"));
  assert.equal(news.url, "http://localhost:4321/");
  assert.equal(news.evidence.length, 2);
  assert.equal(news.evidence[0].source, "ChatGPT · Work");
  assert.equal(news.start, "npm run dev");
  assert.doesNotMatch(JSON.stringify(result.items), /do-not-keep|Hidden|private|dependency|9876/);
  assert.equal((await scanSource({root, kind: "chatgpt", cursor: result.cursor})).scanned, 0);
  await put("News/README.md", "# News\nOrganize the latest stories.\nlocalhost:4567/");
  const next = await scanSource({ root, kind: "chatgpt", cursor: result.cursor });
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0].url, "http://localhost:4567/");
  assert.equal(next.items[0].start, "npm run dev");
});

test("bounded batches resume after serialization, prioritize recent sessions and coalesce repeated workspaces", async t => {
  const {root,put} = await fixture(t);
  for (let i = 0; i < 260; i++) await put("rollout-" + String(i).padStart(3, "0") + ".jsonl", codex("/work/p" + i));
  await put("rollout-260.jsonl", codex("/work/p259"));
  let result = await scanSource({ root, kind: "codex" });
  assert.equal(result.items[0].name, "p259");
  assert.ok(result.more);
  const projects = [];
  for (let pass = 0; pass < 10; pass++) {
    projects.push(...result.items.map(item => item.name));
    if (!result.more) break;
    result = await scanSource({ root, kind: "codex", cursor: clone(result.cursor) });
  }
  assert.equal(result.more, false);
  assert.equal(new Set(projects).size, 260);
  assert.equal(projects.length, 260);
  await put("000-new.jsonl",codex("/work/Next"));
  const next=await scanSource({ root,kind:"codex",cursor:{...result.cursor,offset:0} });
  assert.deepEqual(next.items.map(item=>item.name), ["Next"]);
  assert.equal(next.more,false);
});

test("folder mode refuses remote roots and unknown kinds", async t => {
  const {root,put} = await fixture(t);
  await put("Good/package.json", '{"name":"good","scripts":{"start":"unsafe"}}');
  const result = await scanSource({ root, kind: "folder" });
  assert.deepEqual(result.items.map(it => it.name), ["good"]);
  assert.equal(result.items[0].start, "npm run start");
  await assert.rejects(scanSource({ root: "\\\\other\\volume\\x", kind: "codex" }), /local/);
  await assert.rejects(scanSource({ root, kind: "unknown" }), /Unknown project source/);
});

test("folder mode ignores linked directories and rejects a linked root", async t => {
  const {root,outside} = await fixture(t);
  await mkdir(outside);
  await writeFile(path.join(outside, "package.json"), '{"name":"must-not-import"}');
  const linked = path.join(root, "linked");
  try { await symlink(outside, linked, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) {
    if (error.code === "EPERM") return t.skip("Filesystem denied creation of the temporary test link.");
    throw error;
  }
  assert.deepEqual((await scanSource({ root, kind: "folder" })).items, []);
  await assert.rejects(scanSource({ root: linked, kind: "folder" }), /symbolic links/);
});
