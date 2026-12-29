import path from "node:path";

// Recognize a single literal launch. This module never opens a file, resolves an
// executable, evaluates a shell expression or retains a copy of the input.
const sensitive = /password|passwd|secret|credential|(?:api|access|private|auth)[_ -]?key|token|bearer|authorization|\.env\b|\.ssh\b|\.aws\b|sk-[\w-]{12,}|gh[pousr]_\w{10,}|[A-Za-z0-9]{48,}/i;
const fixture = /(?:^|[\\/\s._-])(?:__tests__|tests?|fixtures?|smoke|e2e|jest|pytest|playwright|mocks?|benchmarks?|probes?|sandbox|scratch|tmp|temp)(?:$|[\\/\s._-])/i;
const hidden = /(?:^|[\\/])(?:\.[^./\\][^/\\]*|node_modules|AppData|Windows|ProgramData|System32)(?:[\\/]|$)/i;
const drive = /^[a-z]:[\\/]/i;
const api = value => drive.test(value) ? path.win32 : path.posix;
const absolute = value => drive.test(value) || value.startsWith("/");
const baseName = value => value.split(/[\\/]/).at(-1);
const portNumber = value => /^\d{1,5}$/.test(value) && +value > 0 && +value <= 65535;
const literalPath = value => typeof value === "string" && /^[\p{L}\p{N}: ._+@/\\()-]{1,512}$/u.test(value) &&
  !/^[\\/]{2}/.test(value) && !value.replace(/^[a-z]:[\\/]/i, "").includes(":");

function directory(value, base = "") {
  if (typeof value !== "string") return "";
  const raw = value.trim().replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
  if (!raw || !literalPath(raw) || sensitive.test(raw) || hidden.test(raw)) return "";
  const full = absolute(raw) ? api(raw).normalize(raw) : base ? api(base).join(base, raw) : "";
  return full.replace(/[\\/]+$/, "");
}

// No expansions, substitutions, pipes, compound scripts or general redirection.
function words(input) {
  const text = input.trim().replace(/;$/, "").replace(/[ \t]*;?[ \t]*\r?\n[ \t]*/g, ";").trim();
  if (!text || /[\x00-\x08\x0a-\x1f\u202a-\u202e\u2066-\u2069|<>$%\x60{}#!*?^]/.test(text)) return null;
  const pattern = /\s*(?:"([^"]+)"|'([^']+)'|(@\(|&&|[(),;&])|([^\s"'(),;&]+))/y;
  const result = [];
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text);
    if (!match || result.length > 80) return null;
    const quoted = match[1] || match[2];
    if (quoted && /[;&]/.test(quoted)) return null;
    if (pattern.lastIndex < text.length && !/[\s,;)&]/.test(text[pattern.lastIndex]) &&
        !["@", "@(", ",", ";", "&&", "&"].includes(match[3])) return null;
    result.push(quoted || match[3] || match[4]);
  }
  return result;
}

function startProcess(tokens, location) {
  let executable, args, working, wait = false;
  while (tokens.length) {
    const key = tokens.shift();
    const option = key.toLowerCase();
    if (["-filepath", "-file"].includes(option) && !executable && tokens.length) executable = tokens.shift();
    else if (["-workingdirectory", "-workingdir"].includes(option) && !working && tokens.length) working = tokens.shift();
    else if (option === "-windowstyle") {
      if (!/^(hidden|minimized|normal)$/i.test(tokens.shift())) return;
    } else if (["-redirectstandardoutput", "-redirectstandarderror"].includes(option)) {
      if (!tokens.length || !literalPath(tokens.shift())) return;
    } else if (option === "-wait") wait = true;
    else if (["-nonewwindow", "-passthru"].includes(option)) continue;
    else if (!key.startsWith("-") && !executable) executable = key;
    else if (!args && (["-argumentlist", "-args"].includes(option) || !key.startsWith("-"))) {
      if (!key.startsWith("-")) tokens.unshift(key);
      const array = tokens[0] === "@(";
      if (array) tokens.shift();
      args = [];
      do {
        if (args.length) tokens.shift();
        if (!tokens.length) return;
        args.push(tokens.shift());
      } while (tokens[0] === ",");
      if (array && tokens.shift() !== ")") return;
      if (args.length === 1 && /\s/.test(args[0]) && !absolute(args[0])) {
        args = words(args[0]);
        if (!args) return;
      }
    } else return;
  }
  if (!executable) return;
  return { tokens: [executable, ...(args || [])], location: working ? directory(working, location) : location,
    detached: !wait };
}

// Strip only conventional literal sinks. Never carry the shell redirection or
// a PID-printing suffix over into a displayed recipe.
const redirect = /[ \t]+(?:2>&1|<[ \t]*\/dev\/null|(?:[12]?>>?|&>)[ \t]*(?:\/dev\/null|nul|[\w./:\\-]+\.(?:log|out|err|txt)|"[\w ./:\\-]+\.(?:log|out|err|txt)"|'[\w ./:\\-]+\.(?:log|out|err|txt)'))$/i;
const background = /\s+&(?:[ \t]*echo[ \t]+\$!)?$/;
const assignment = /^(?:PORT=\d{1,5}|HOST=(?:localhost|127\.0\.0\.1|0\.0\.0\.0)|NODE_ENV=(?:development|production)|BROWSER=none|PYTHONUNBUFFERED=1|NEXT_TELEMETRY_DISABLED=1)$/;

function parseLaunch(command, cwd) {
  let text = command.trim().replace(/;$/, "").trim();
  const detached = background.test(text);
  text = text.replace(background, "").trimEnd();
  for (let i = 0; i < 4 && redirect.test(text); i++) text = text.replace(redirect, "").trimEnd();
  // Only accept exact PowerShell assignment forms, without resolving variables.
  text = text.replace(/^\$ErrorActionPreference\s*=\s*(["'])Stop\1\s*(?:;|\r?\n)\s*/i, "")
    .replace(/(^|[;\n])\s*\$env:PORT\s*=\s*(["']?)(\d{1,5})\2[ \t]*(?=;|\r?\n)/gi, "$1export PORT=$3")
    .replace(/(^|[;\n])\s*\$([a-z]\w{0,30})\s*=\s*(Start-Process\b[^\r\n;]*?)(?:\s*(?:;|\r?\n)\s*\$\2\.Id)?$/i, "$1$3");
  if (/(?:^|[;\n])\s*Start-Process\b/i.test(text))
    text = text.replace(/\s*\|\s*(?:Out-Null|Select-Object\s+(?:-ExpandProperty\s+)?Id)$/i, "");
  const tokens = words(text);
  let location = directory(cwd), envPort = "";
  if (!tokens?.length) return;
  function environment(list) {
    while (assignment.test(list[0])) {
      const setting = list.shift();
      if (setting.startsWith("PORT=")) {
        if (envPort || !portNumber(setting.slice(5))) return false;
        envPort = String(+setting.slice(5));
      }
    }
    return true;
  }
  for (let n = 0; n < 5; n++) {
    const separator = tokens.findIndex(token => token === ";" || token === "&&");
    if (separator < 0) break;
    const prefix = tokens.splice(0, separator + 1);
    prefix.pop();
    if (prefix[0] === "export" && prefix.length > 1) {
      prefix.shift();
      if (!environment(prefix) || prefix.length) return;
      continue;
    }
    if (/^set -(?:e|eu|euo pipefail)$/.test(prefix.join(" "))) continue;
    if (!/^(?:cd|set-location|push-location)$/i.test(prefix.shift())) return;
    if (/^(?:-path|-literalpath|\/d|--)$/i.test(prefix[0])) prefix.shift();
    if (prefix.length !== 1) return;
    location = directory(prefix[0], location);
    if (!location) return;
  }
  if (tokens.some(value => value === ";" || value === "&&")) return;
  if (tokens[0] === "&") tokens.shift();
  if (!environment(tokens)) return;
  if (tokens[0] === "nohup") tokens.shift();
  if (tokens[0] === "env") {
    tokens.shift();
    if (!environment(tokens)) return;
  }
  if (tokens.includes("&")) return;
  const parsed = /^start-process$/i.test(tokens[0]) ? startProcess(tokens.slice(1), location) : { tokens, location, detached };
  if (parsed) return { ...parsed, envPort };
}

function options(args, mode) {
  let port = "", dir = "", host = false, reload = false;
  if (args[0] === "--") args.shift();
  while (args.length) {
    const [arg, inline, extra] = args.shift().split("=");
    if (extra !== undefined || inline === "") return;
    const value = () => inline ?? args.shift();
    if (mode === "streamlit" ? arg === "--server.port" : arg === "--port" || arg === "-p") {
      const number = value();
      if (port || !portNumber(number)) return;
      port = String(+number);
    } else if (mode === "streamlit" ? arg === "--server.address" : ["--host", "--bind", "-b", "-H"].includes(arg)) {
      if (host) return;
      host = true;
      if (arg === "--host" && !inline && (!args.length || args[0].startsWith("-"))) continue;
      if (!/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|::1|::|\[::1\])$/i.test(value())) return;
    } else if (mode === "streamlit" && ["--server.headless","--browser.gatherUsageStats"].includes(arg)) {
      if (!/^(?:true|false)$/i.test(value())) return;
    } else if (mode === "files" && ["--directory", "-d"].includes(arg)) {
      if (dir || !(dir = value())) return;
    } else if (inline === undefined && mode === "files" && !port && portNumber(arg)) port = String(+arg);
    else if (inline === undefined && mode === "asgi" && arg === "--reload") reload = true;
    else if (inline === undefined && mode === "dev" && ["--strictPort", "--open"].includes(arg)) continue;
    else return;
  }
  return { port, dir, reload };
}

const descriptions = {
  "Dev server": "Run the project's local web development server.",
  "Static HTTP server": "Preview static files from this directory over HTTP.",
  "ASGI server": "Serve a Python web application with Uvicorn.",
  "Streamlit": "Run a Streamlit application.",
  "Node server": "Run the project's Node.js web service.",
  "Python server": "Run the project's Python web service.",
  "Docker Compose": "Start the project's containerized services."
};

function recipe(executable, args, folder, envPort) {
  if (!literalPath(executable)) return;
  const program = baseName(executable).toLowerCase().replace(/\.(?:exe|cmd)$/, "");
  const python = /^(?:python(?:3(?:\.\d+)?)?|py)$/.test(program);
  if (python && /^-3(?:\.\d+)?$/.test(args[0])) args.shift();
  if (python && args[0] === "-u") args.shift();
  if (program === "uv" && args[0] === "run" && ["uvicorn", "python", "python3", "streamlit"].includes(args[1])) {
    const nested = recipe(args[1], args.slice(2), folder, envPort);
    if (nested) return { ...nested, start: "uv run " + nested.start };
    return;
  }
  let start, family, mode, location = folder;
  const streamlit = program === "streamlit" || (python && args[0] === "-m" && args[1] === "streamlit");
  if (program === "docker-compose" || (program === "docker" && args.shift() === "compose")) {
    let file = "";
    if (["-f", "--file"].includes(args[0])) {
      args.shift();
      const config = args.shift();
      if (!/^(?:\.\/)?(?:docker-)?compose(?:\.(?:local|dev))?\.ya?ml$/.test(config)) return;
      file = " -f " + config;
    }
    if (args.shift() !== "up" || !args.every(x => ["-d", "--detach", "--build", "--no-build", "--wait"].includes(x)
      || /^[a-z][a-z0-9_-]{0,31}$/.test(x))) return;
    const detached = args.some(arg => ["-d", "--detach"].includes(arg));
    return { start: "docker compose" + file + " up" + (args.length ? " " + args.join(" ") : ""),
      family: "Docker Compose", location, port: "", ...(detached ? { detached: true } : {}) };
  }
  if (python && args[0] === "-m" && args[1] === "http.server") {
    args.splice(0, 2);
    start = "python -m http.server";
    family = "Static HTTP server";
    mode = "files";
  } else if (program === "uvicorn" || (python && args[0] === "-m" && args[1] === "uvicorn")) {
    if (python) args.splice(0, 2);
    const app = args.shift();
    if (!/^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*:[a-zA-Z_]\w*$/.test(app) || app.length > 100) return;
    start = (python ? "python -m " : "") + "uvicorn " + app;
    family = "ASGI server";
    mode = "asgi";
  } else if (streamlit || python || program === "node") {
    if (streamlit) {
      if (python) args.splice(0, 2);
      if (args.shift() !== "run") return;
    }
    const script = args.shift();
    if (!script || !literalPath(script) || hidden.test(script) || /(^|[\\/])\.\.([\\/]|$)/.test(script)) return;
    const name = baseName(script);
    const serverName = /^(?:[\w.-]+[._-])?(?:server|serve|api|app|web|dashboard|index|main)\.(?:[cm]?js|py)$/i.test(name);
    if (streamlit || python) {
      if (!/\.py$/i.test(name)) return;
      if (!streamlit && !serverName && (!args.some(arg => /^--port(?:=|$)/.test(arg)) ||
          /(?:^|[-_.])(?:client|check|request|ping|verify|inspect|scan|status|health|query|train|connect)(?:[._-]|$)/i.test(name))) return;
    } else if (!/\.[cm]?js$/i.test(name) || !serverName &&
      (!args.some(arg=>/^--port(?:=|$)/.test(arg)) || /(?:^|[-_.])(?:read|client|check|request|ping|verify|inspect|scan|status|health|query|train|connect)(?:[._-]|$)/i.test(name))) return;
    if (absolute(script)) location = directory(api(script).dirname(script));
    const relative = absolute(script) ? name : script.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!/^[\w./-]+$/.test(relative) || relative.startsWith("-") || relative.length > 160) return;
    if (streamlit) {
      start = (python ? "python -m " : "") + "streamlit run " + relative;
      family = "Streamlit";
      mode = "streamlit";
    } else {
      start = (python ? "python " : "node ") + relative;
      family = python ? "Python server" : "Node server";
      mode = "script";
    }
  } else {
    mode = "dev";
    family = "Dev server";
    if (["npm", "pnpm", "yarn", "bun"].includes(program)) {
      const run = args[0] === "run";
      if (run) args.shift();
      const task = args.shift();
      if (!["start", "dev", "serve", "preview"].includes(task) || program === "npm" && !run && task !== "start") return;
      start = program + (run ? " run " : " ") + task;
      if(program==="npm" && ["-w","--workspace"].includes(args[0])){
        args.shift();
        const workspace=args.shift();
        if(!workspace||!/^[a-z][a-z0-9_-]{0,31}$/i.test(workspace))return;
        start+=" -w "+workspace;
      }
    } else {
      const tool = program === "npx" ? args.shift() : program;
      if (!["vite", "next", "astro", "nuxt", "ng"].includes(tool)) return;
      start = (program === "npx" ? "npx " : "") + tool;
      if (tool !== "vite" || args[0] === "preview") {
        const task = args.shift();
        if (!(tool === "ng" ? ["serve"] : ["dev", "start", "preview"]).includes(task)) return;
        start += " " + task;
      }
    }
  }
  const flags = options(args, mode);
  if (!flags) return;
  const { port, dir, reload } = flags;
  if (dir) location = directory(dir, location);
  if (mode === "files") start += (port ? " " + port : "") + " --bind 127.0.0.1";
  else if (mode === "streamlit") start += (port ? " --server.port " + port : "") + " --server.address 127.0.0.1";
  else {
    if (mode === "script" && !port && !envPort && /(?:^|\/)(?:index|main)\./i.test(start.split(" ")[1])) return;
    if (reload) start += " --reload";
    if (port) start += (program === "npm" ? " --" : "") + " --port " + port;
  }
  return { start, family, location, port };
}

export function recognize(command, cwd) {
  if (typeof command !== "string" || command.length > 4096 || sensitive.test(command)) return null;
  const launch = parseLaunch(command, cwd);
  if (!launch?.tokens.length || launch.tokens.some(arg => fixture.test(arg))) return null;
  // A file-backed preview can take a document followed by a port. Do not
  // retain its arbitrary arguments or turn the document into a web address.
  const input=launch.tokens[2];
  if (launch.tokens.length===5 && /^(?:python3?|py)(?:\.exe)?$/i.test(baseName(launch.tokens[0])) &&
      /(?:board|viewer|dashboard|preview|server|app|web)\.py$/i.test(launch.tokens[1]) &&
      input && absolute(input) && /\.(?:ya?ml|json|html?|csv)$/i.test(input) &&
      directory(input) && launch.tokens[3]==='--port' && /^\d{1,5}$/.test(launch.tokens[4]) &&
      +launch.tokens[4]>0 && +launch.tokens[4]<=65535){
    const script=launch.tokens[1];
    if(!literalPath(script)||hidden.test(script)||/(^|[\\/])\.\.([\\/]|$)/.test(script))return null;
    const location=absolute(script)?directory(api(script).dirname(script)):launch.location;
    if(!location||fixture.test(location))return null;
    const port=launch.tokens[4];
    return {name:baseName(script)+' · '+baseName(input),location,start:'python "' + (absolute(script)?baseName(script):script) + '" "' + input + '" --port '+port,
      port,family:'Python preview',purpose:'Preview a local file with a Python application.'};
  }
  if (!launch.location && !absolute(launch.tokens[1]||''))return null;
  const item = recipe(launch.tokens[0], launch.tokens.slice(1), launch.location, launch.envPort);
  if (!item?.location || fixture.test(item.location) || !absolute(item.location)) return null;
  // Keep the observed numeric PORT convention instead of inventing a CLI flag.
  if (launch.envPort) {
    if (!["Dev server", "Node server", "Python server"].includes(item.family) ||
        (item.port && item.port !== launch.envPort)) return null;
    if (!item.port) {
      item.port = launch.envPort;
      item.start = "PORT=" + item.port + " " + item.start;
    }
  }
  if (launch.detached) item.detached = true;
  let name = baseName(item.location);
  if (!name || /^(?:[a-z]:[\\/]Users|\/(?:home|Users))[/\\][^/\\]+$/i.test(item.location)) return null;
  const parent = baseName(api(item.location).dirname(item.location));
  if (/^(?:web|client|server|backend|frontend|ui|api)$/i.test(name) && parent &&
      !/^(?:projects|work|dev|repos|users|home|src|apps)$/i.test(parent)) name = parent + " " + name;
  return { ...item, name: name.slice(0, 150), purpose: descriptions[item.family] };
}
