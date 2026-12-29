import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, linkSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { manageHook } from "../lib/hooks.mjs";

function fixture(t, kind) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), "service-board-test-"));
  t.after(() => tmp.remove());
  const home = tmp.path;
  const cli = join(home, "O'Brien $(throw) board.mjs");
  writeFileSync(cli, `import { readFileSync } from "node:fs";
    process.emitWarning("synthetic warning", "ExperimentalWarning");
    console.log(JSON.stringify([...process.argv.slice(2), JSON.parse(readFileSync(0, "utf8")).cwd]));`);
  const dir = join(home, "." + kind);
  const file = join(dir, kind === "claude" ? "settings.json" : "hooks.json");
  const run = action => manageHook({ home, cli, kind, action });
  const read = () => readFileSync(file, "utf8");
  return { home, cli, dir, file, run, read };
}

for (const kind of ["codex", "claude"]) {
  test(kind + " installs and removes only its own handler with exact backups", t => {
    const { dir, file, run, read } = fixture(t, kind);
    assert.equal(run("status").installed, false);
    assert.equal(run("remove").installed, false);
    assert.ok(!existsSync(dir));
    mkdirSync(dir);
    const other = { matcher: "startup", hooks: [{ type: "command", command: "echo keep" }] };
    const hooks = { SessionStart: [other], Stop: [other] };
    const original = JSON.stringify({ hooks, description: 'keep "a": as text' }, null, 2) + "\n";
    writeFileSync(file, original);
    const result = run("install");
    assert.ok(result.installed, result.message);
    assert.match(result.message, /\/hooks/);
    if (kind === "codex") assert.match(result.message, /trust/);
    const saved = read();
    assert.equal(JSON.parse(saved).hooks.SessionStart.length, 2);
    assert.ok(run("install").installed);
    assert.ok(run("status").installed);
    assert.equal(read(), saved);
    const backups = () => readdirSync(dir).filter(name => name.endsWith(".bak"))
      .map(name => readFileSync(join(dir, name), "utf8"));
    assert.deepEqual(backups(), [original]);
    assert.equal(run("remove").installed, false);
    assert.equal(read(), original);
    assert.equal(run("remove").installed, false);
    assert.deepEqual(backups().sort(), [original, saved].sort());
    assert.equal(readdirSync(dir).length, 3);
  });

  test(kind + " executes a synthetic CLI with quoted paths and UTF-8 session input", t => {
    const { run, read } = fixture(t, kind);
    assert.ok(run("install").installed);
    const { command, args } = JSON.parse(read()).hooks.SessionStart[0].hooks[0];
    const cwd = "fixture/Проект";
    const options = { input: JSON.stringify({ cwd }), encoding: "utf8", timeout: 10000, windowsHide: true };
    const child = kind === "claude" ? spawnSync(command, args, options)
      : process.platform === "win32" ? spawnSync("powershell.exe", ["-NoProfile", "-Command", command], options)
      : spawnSync("/bin/sh", ["-c", command], options);
    assert.equal(child.status, 0, String(child.error || child.stderr));
    assert.doesNotMatch(child.stderr, /synthetic warning/);
    assert.deepEqual(JSON.parse(child.stdout), ["hook", kind, cwd]);
    assert.equal(run("remove").installed, false);
    assert.equal(run("status").installed, false);
  });

  test(kind + " refuses malformed or ambiguous configuration without logging its contents", t => {
    const { dir, file, run, read } = fixture(t, kind);
    mkdirSync(dir);
    for (const original of ['{"private-field":bad}', '{"hooks":{},"hooks":{}}', '[]',
      '{"hooks":null}', '{"hooks":{"SessionStart":null}}', '{"hooks":{"SessionStart":[{}]}}']) {
      writeFileSync(file, original);
      const { installed, message } = run("install");
      assert.equal(installed, false);
      assert.doesNotMatch(message, /private-field/);
      assert.equal(read(), original);
    }
    assert.equal(readdirSync(dir).length, 1);
  });
}

test("Claude exits without modifying disabled or restricted settings", t => {
  const { dir, file, run, read } = fixture(t, "claude");
  mkdirSync(dir);
  for (const original of ['{"disableAllHooks":true}', '{"allowManagedHooksOnly":true}']) {
    writeFileSync(file, original);
    assert.equal(run("install").installed, false);
    assert.equal(read(), original);
  }
  assert.equal(readdirSync(dir).length, 1);
});

test("Linked settings are refused when hard links are available", t => {
  const { dir, file, home, run, read } = fixture(t, "claude");
  mkdirSync(dir);
  writeFileSync(file, "{}");
  try { linkSync(file, join(home, "other.json")); }
  catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) return t.skip("Filesystem disallows hard links.");
    throw error;
  }
  assert.equal(run("install").installed, false);
  assert.equal(read(), "{}");
  assert.equal(readdirSync(dir).length, 1);
});

test("Explicit agent directories take priority over defaults", t => {
  for (const kind of ["codex", "claude"]) {
    const { dir, home, cli } = fixture(t, kind);
    const key = kind === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
    const run = path => manageHook({ home, cli, kind, action: "install", env: { [key]: path } });
    assert.equal(run("relative-path").installed, false);
    const custom = join(home, "Agent Settings");
    assert.equal(run(custom).installed, true);
    assert.equal(readdirSync(custom).length, 1);
    assert.equal(existsSync(dir), false);
  }
});

test("Codex keeps TOML and user trust intact", t => {
  const { dir, file, run } = fixture(t, "codex");
  mkdirSync(dir);
  const config = join(dir, "config.toml");
  for (const original of ["[features]\nhooks = false", "features.codex_hooks=false", "[[hooks.SessionStart]]"]) {
    writeFileSync(config, original);
    assert.equal(run("install").installed, false);
    assert.equal(readFileSync(config, "utf8"), original);
    assert.ok(!existsSync(file));
  }
  assert.deepEqual(readdirSync(dir), ["config.toml"]);
  const trust = '[features]\nhooks = true\n[hooks.state."test:session_start:0:0"]\nenabled = false\n';
  writeFileSync(config, trust);
  assert.ok(run("install").installed);
  assert.equal(run("remove").installed, false);
  assert.equal(readFileSync(config, "utf8"), trust);
});

test("Claude preserves numeric IDs, BOM and CRLF in private settings", t => {
  const { dir, file, run, read } = fixture(t, "claude");
  mkdirSync(dir);
  const original = '\uFEFF{\r\n  "numericID": 9007199254740993\r\n}\r\n';
  writeFileSync(file, original);
  assert.ok(run("install").installed);
  assert.equal(run("remove").installed, false);
  assert.equal(read(), original);
});
