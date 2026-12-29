import assert from "node:assert/strict";
import test from "node:test";
import { recognizeTask } from "../lib/tasks.mjs";

const cwd = "/home/demo/atlas";
const here = text => recognizeTask(text, cwd);
const win = "D:\\Projects\\Studio";

test("Local script tasks have a stable entry point, with no free-form arguments or runner paths", () => {
  for (const [command, start, family] of [
    ["node ./tools/bundle.mjs --label 'DO-NOT-RETAIN'", "node tools/bundle.mjs", "Node script"],
    ["python3 -u src/transform.py input.csv --notes DO-NOT-RETAIN", "python src/transform.py", "Python script"],
    ["uv run python -m atlas.reports --topic DO-NOT-RETAIN", "python -m atlas.reports", "Python module"],
    ["python -m atlas", "python -m atlas", "Python module"],
    ["bash scripts/refresh.sh DO-NOT-RETAIN", "bash scripts/refresh.sh", "Shell script"],
    ["./release.cmd DO-NOT-RETAIN", "release.cmd", "Command script"],
    ["python '/home/demo/atlas/tools/Make maps.py'", 'python "tools/Make maps.py"', "Python script"]
  ]) {
    const item = here(command);
    assert.equal(item?.category, "script", command);
    assert.equal(item.family, family);
    assert.equal(item.start, start);
    assert.equal(item.location, cwd);
    assert.equal(item.artifact, "");
    assert.equal(item.port, "");
    assert.doesNotMatch(JSON.stringify(item), /DO-NOT-RETAIN|input.csv|--notes|--label|--topic/);
  }
});

test("PowerShell and command shell forms retain only a local script and its working directory", () => {
  for (const command of [
    "& '.\\tools\\Export-Pack.ps1' -Label EXCLUDED",
    "pwsh.exe -NoProfile -File .\\tools\\Export-Pack.ps1",
    "powershell -NoLogo -NonInteractive -File 'D:\\Projects\\Studio\\tools\\Export-Pack.ps1'"
  ]) {
    const result = recognizeTask(command, win);
    assert.equal(result?.family, "PowerShell script");
    assert.equal(result.start, "pwsh -File tools/Export-Pack.ps1");
    assert.equal(result.name, "Export-Pack.ps1");
    assert.doesNotMatch(JSON.stringify(result), /EXCLUDED/);
  }
  const task = recognizeTask("Set-Location -LiteralPath 'Map kit';\ncmd.exe /c .\\Build.cmd", win);
  assert.equal(task.location, win + "\\Map kit");
  assert.equal(task.start, "Build.cmd");
  assert.equal(here("cd tools && python generate.py").location, cwd + "/tools");
});

test("Explicit output flags identify a named local artifact independently of private input arguments", () => {
  for (const command of [
    "python report.py --output 'exports/final report.pdf'",
    "node report.js input.csv -o 'exports/final report.pdf'",
    "python -m atlas.build --output-file 'exports/final report.pdf'",
    "pwsh -File publish.ps1 -OutputPath 'exports/final report.pdf'"
  ]) {
    const item = here(command);
    assert.equal(item?.category, "artifact", command);
    assert.equal(item.family, "Script output target");
    assert.equal(item.name, "final report.pdf");
    assert.equal(item.artifact, cwd + "/exports/final report.pdf");
    assert.doesNotMatch(JSON.stringify(item), /input.csv|--output| -o |OutputPath/);
    assert.ok(item.start);
  }
  assert.equal(here("python export.py --out=public/chart.svg").artifact, cwd + "/public/chart.svg");
  assert.equal(here("python summarize.py source.pdf").category, "script");
});

test("A literal open command is a separate artifact event, with no execution recipe", () => {
  for (const command of [
    "Start-Process -FilePath 'exports\\Map view.html'", "Invoke-Item -LiteralPath '.\\exports\\Map view.html'",
    "ii 'exports\\Map view.html'", 'start "" "exports\\Map view.html"', "explorer.exe 'D:\\Projects\\Studio\\exports\\Map view.html'"
  ]) {
    const item = recognizeTask(command, win);
    assert.equal(item?.artifact, win + "\\exports\\Map view.html", command);
    assert.equal(item.category, "artifact");
    assert.equal(item.family, "Opened file");
    assert.equal(item.start, "");
    assert.equal(item.name, "Map view.html");
  }
  assert.equal(here("xdg-open ./film.webm").artifact, cwd + "/film.webm");
  assert.equal(here("open '/home/demo/atlas/map.svg'").artifact, cwd + "/map.svg");
});

test("Reject unrelated CLI activity, synthetic checks, scripts outside the project and shell expressions", () => {
  for (const command of [
    "npm install", "npm.cmd run build", "npx tsc", "node -e 'console.log(123)'", "node --test src/entry.js",
    "node test.js", "node src/example.test.js", "node scripts/probe.cjs", "python -m pytest",
    "python -m http.server", "python -m pip install pandas", "python -m json.tool", "python -m compileall .",
    "python -m unittest.main", "python --version", "python -c 'some_code'", "pwsh -Command '.\\release.ps1'",
    "node tools/release.mjs --help", "python script.py --api-key ABC", "node /usr/bin/release.js",
    "node /home/other/code/release.js", "python ../other/task.py", "node node_modules/pkg/run.js",
    "bash -c 'npm run dev'", "python /tmp/maker.py", "echo python work.py", "cat report.txt", "git status",
    "cd .ssh; python run.py", "node script.js; echo done", "python job.py && open a.html",
    "node scripts/report.js | tee data.txt", "pwsh -File $env:ROOT", "python run.py > report.pdf",
    "node scripts/build.js --out ../report.pdf", "node scripts/build.js --out https://example.test/a.pdf",
    "node scripts/build.js --out build.pdf --out doc.pdf", "node build.js --out hidden.exe",
    "open README.md", "open private.pdf", "open .config/settings.html", "open ../../a.pdf",
    "open file:///home/demo/map.pdf", "open https://example.test/report.pdf", "open secret-token.txt",
    "open //remote/share/report.pdf", "open ~/report.pdf", "start-process myapp.exe", "Invoke-Item script.ps1",
    "https://example.test/node app.js", "\\\\untrusted\\node.exe tool.js", "python ./-run.py", "python -m unknown",
    "Start-Process -FilePath report.pdf -Verb RunAs", "open foo.pdf bar.pdf", "", "  ", null, 2, {}
  ]) assert.equal(here(command), null, String(command));
  for (const location of ["", "relative", "/tmp/example", "/home/demo", "/usr/local/bin", "C:\\Windows", "\\\\untrusted\\app"])
    assert.equal(recognizeTask("node report.js", location), null, location);
});
