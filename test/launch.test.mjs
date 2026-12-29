import test from "node:test";
import assert from "node:assert/strict";
import { recognize } from "../lib/launch.mjs";

const cwd = "/home/demo/atlas";
const recognizeHere = command => recognize(command, cwd);

test("PowerShell Start-Process accepts literal arrays, window and log options and canonicalizes the folder", () => {
  const command = "Set-Location -LiteralPath 'C:\\Dev\\Studio Kit';\n" +
    "Start-Process -FilePath 'C:\\Program Files\\nodejs\\node.exe' " +
    "-ArgumentList @('server.js','--host','127.0.0.1','--port','6155') " +
    "-WorkingDirectory '.\\dashboard' -WindowStyle Hidden -RedirectStandardOutput 'C:\\Temp\\session.log'";
  const result = recognize(command, "C:\\Dev");
  assert.deepEqual(result, {
    name: "dashboard", location: "C:\\Dev\\Studio Kit\\dashboard", family: "Node server",
    port: "6155", start: "node server.js --port 6155", purpose: "Run the project's Node.js web service.", detached: true
  });
  assert.doesNotMatch(JSON.stringify(result), /Start-Process|session.log|127.0.0.1|Program Files/);
  assert.equal(recognize("Start-Process node -ArgumentList 'api-server.js --port 3080' -WindowStyle Hidden", "C:\\Dev\\News").port, "3080");
  assert.equal(recognize("Start-Process npm.cmd -ArgumentList 'run','dev' -WorkingDirectory 'D:\\Projects\\Board'", "").name, "Board");
  assert.equal(recognize("& 'C:\\Program Files\\nodejs\\node.exe' 'D:\\Projects\\Board\\web_server.mjs'", "D:\\Dev").location, "D:\\Projects\\Board");
});

test("Bash prefixes and backgrounding are stripped, static serving uses a loopback recipe", () => {
  const command = "cd 'View Kit' && nohup python3 -m http.server 8901 --bind 0.0.0.0 --directory dist > /tmp/serve.log 2>&1 &";
  const item = recognizeHere(command);
  assert.equal(item.family, "Static HTTP server");
  assert.equal(item.location, "/home/demo/atlas/View Kit/dist");
  assert.equal(item.start, "python -m http.server 8901 --bind 127.0.0.1");
  assert.equal(item.port, "8901");
  assert.equal(recognizeHere("python -m http.server").port, "");
  assert.equal(recognizeHere("nohup node ./src/server.cjs > /dev/null 2>&1 &").start, "node src/server.cjs");
  assert.equal(recognizeHere("cd web && vite --host").name, "atlas web");
  assert.equal(recognize("cd /d D:\\Projects\\Maps && npm.cmd run dev", "C:\\Data").location, "D:\\Projects\\Maps");
});

test("supported frontend servers retain explicit ports only and omit host and browser flags", () => {
  for (const [command, start, port] of [
    ["npm run dev -- --host 0.0.0.0 --port 5173 --strictPort", "npm run dev -- --port 5173", "5173"],
    ["npm start", "npm start", ""], ["npm run start", "npm run start", ""],
    ["npx vite --open --port=5500", "npx vite --port 5500", "5500"],
    ["next dev -p 4000", "next dev --port 4000", "4000"],
    ["pnpm dev --port 3000", "pnpm dev --port 3000", "3000"],
    ["yarn serve", "yarn serve", ""], ["ng serve", "ng serve", ""]
  ]) {
    const item = recognizeHere(command);
    assert.equal(item?.family, "Dev server", command);
    assert.equal(item.start, start);
    assert.equal(item.port, port);
  }
});

test("explicit Python service scripts, Uvicorn and Compose launches produce narrow recipes", () => {
  const app = recognizeHere("python -m uvicorn atlas.app:api --host 127.0.0.1 --reload --port=8123");
  assert.equal(app.start, "python -m uvicorn atlas.app:api --reload --port 8123");
  assert.equal(app.family, "ASGI server");
  assert.equal(recognizeHere("uv run uvicorn main:app").start, "uv run uvicorn main:app");
  assert.equal(recognizeHere("python3 demo_server.py").family, "Python server");
  assert.equal(recognizeHere("docker-compose up -d").start, "docker compose up -d");
  assert.equal(recognizeHere("docker compose -f compose.dev.yaml up --detach web").family, "Docker Compose");
});

test("reject mentions, helper commands, test fixtures, expansions, private arguments and shell programs", () => {
  for (const text of [
    "echo npm run dev", "echo 'node server.js'", "Write-Host 'python -m http.server 8000'",
    "printf '%s' 'npm start'", "node -e \"console.log('npm run dev')\"",
    "curl http://localhost:3000", "cat <<EOF\nnode server.js\nEOF", "bash -lc 'npm run dev'",
    "pwsh -Command 'node server.js'", "Start-Process pwsh -ArgumentList 'npm run dev'",
    "npm test", "npm run test:dev", "npm run build", "npm run dev && curl localhost:3000",
    "node --test server.js", "node server.test.js", "node tests/server.js", "node ../server.js",
    "node fixtures/server.js", "python -m pytest", "python train.py", "node index.js", "python main.py",
    "docker compose run tests", "docker compose up --exit-code-from web", "npx vite build",
    "python -m http.server 0", "node server.js --port 65536", "vite --port 1 --port 2",
    "node server.js --port abc", "PORT=bogus npm run dev", "npm run dev -- --host internal.example",
    "python app.py --api-key foo", "node server.js --database private", "npm run dev | tee output.log",
    "cd $(pwd); npm start", "Set-Location $env:ROOT; npm start", "node server.js; echo hi",
    "node server.js & node app.js", "Start-Process node -ArgumentList @('server.js',';','curl')",
    "Start-Process node -ArgumentList 'server.js' -Verb RunAs", "nohup node server.js > source.js &",
    "npm run dev -- --port 3333 > out.sh", "npm run dev -- --port 3000 > $(pwd)/log",
    "cd .ssh; npm start", "", "    ", "npm", null, undefined, {}, "a".repeat(4097)
  ]) assert.equal(recognizeHere(text), null, String(text));
  for (const location of ["relative", "/tmp/tool", "/home/demo/.ssh", "/home/demo/fixtures", "C:\\dev\\smoke-test",
    "/home/demo", "\\\\untrusted\\share\\app", "", null]) assert.equal(recognize("npm run dev", location), null);
});

test("A numeric PORT in a literal preamble survives normalization, while arbitrary settings and conflicts do not", () => {
  for (const command of [
    "PORT=4100 npm run dev", "env HOST=127.0.0.1 PORT=4100 npm run dev",
    "set -euo pipefail\nexport PORT=4100\nnpm run dev", "export PORT=4100; npm run dev",
    "$env:PORT = '4100'; npm.cmd run dev", '$env:PORT="4100"\r\nnpm run dev'
  ]) {
    const launch = recognizeHere(command);
    assert.equal(launch?.port, "4100", command);
    assert.equal(launch.start, "PORT=4100 npm run dev");
    assert.equal(launch.detached, undefined);
  }
  assert.equal(recognizeHere("PORT=8123 npm run dev").port, "8123");
  assert.equal(recognizeHere("PORT=5090 node index.js").port, "5090");
  for (const command of [
    "PORT=0 npm run dev", "PORT=70000 npm start", "PORT=80 PORT=81 npm start",
    "PORT=4100 vite --port 4200", "PORT=4100 python -m http.server",
    "$env:PORT = $port; npm run dev", "$env:PORT='4100;echo x'; npm start",
    "export PORT=4100 KEY=value; npm start", "FOO=bar node server.js",
    "export PORT=$(pwd); npm start", "HOST=example.org PORT=4000 npm start",
    "export PORT=4100; echo ok; npm start", "set -e; npm start; node server.js"
  ]) assert.equal(recognizeHere(command), null, command);
});

test("Only explicit asynchronous launch wrappers supply detached evidence", () => {
  for (const command of [
    'nohup node server.js > "/tmp/web service.log" 2>&1 < /dev/null & echo $!',
    "nohup node server.js </dev/null >/tmp/web.out 2>/tmp/web.err &",
    "node server.js &", "Start-Process -FilePath node -ArgumentList 'server.js' | Out-Null",
    "$p = Start-Process node -ArgumentList 'server.js' -WindowStyle Hidden -PassThru; $p.Id",
    "$ErrorActionPreference = 'Stop'; Start-Process node -ArgumentList 'server.js' -PassThru | Select-Object -ExpandProperty Id"
  ]) {
    const launch = recognizeHere(command);
    assert.equal(launch?.detached, true, command);
    assert.equal(launch.start, "node server.js");
  }
  assert.equal(recognizeHere("Start-Process node -ArgumentList 'server.js' -Wait").detached, undefined);
  assert.equal(recognizeHere("nohup node server.js").detached, undefined);
  assert.equal(recognizeHere("docker compose up -d").detached, true);
  assert.equal(recognizeHere("docker compose up").detached, undefined);
  for (const command of [
    "nohup node server.js & echo $!; curl example.org", "node server.js > 'unsafe.exe' &",
    "nohup node server.js </etc/passwd &", "node server.js | Out-Null",
    "$p = Start-Process node -ArgumentList 'server.js'; $other.Id",
    "Start-Process node -ArgumentList 'server.js' | Invoke-Expression"
  ]) assert.equal(recognizeHere(command), null, command);
});

test("Streamlit and Python entry points with explicit service ports keep only recognized arguments", () => {
  const command = "python -m streamlit run tools/metrics.py --server.address=0.0.0.0 --server.port 8504 " +
    "--server.headless true --browser.gatherUsageStats=false";
  const item = recognizeHere(command);
  assert.equal(item.family, "Streamlit");
  assert.equal(item.port, "8504");
  assert.equal(item.start, "python -m streamlit run tools/metrics.py --server.port 8504 --server.address 127.0.0.1");
  assert.equal(recognizeHere("uv run streamlit run plan.py").family, "Streamlit");
  assert.equal(recognizeHere("python -u tools/demo_board.py --host localhost --port=7300").start,
    "python tools/demo_board.py --port 7300");
  assert.equal(recognizeHere("py -3.12 builder.py --port 8012").port, "8012");
  for (const command of [
    "streamlit run https://example.org/app.py", "streamlit run ./app.py --server.port 99999",
    "streamlit run metrics.py --server.headless arbitrary", "streamlit run /tmp/test.py",
    "python query.py --port 4100", "python tools/client.py --port 4100", "python example.py",
    "python tool.py -p 4100", "python tool.py --port 4100 --user hidden", "node read.js --port 4000"
  ]) assert.equal(recognizeHere(command), null, command);
});
