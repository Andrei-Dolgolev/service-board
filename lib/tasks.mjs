import path from "node:path";

// Classify a literal command only. Never resolve a path on disk, execute a
// command or copy arbitrary CLI arguments into the board.
const sensitive = /password|passwd|secret|credential|bearer|cookie|(?:api|access|private|auth)[_ -]?key|token|authorization|\.env\b|(?:^|[\s/\\._-])(?:auth|login|keyring|keychain|private|id_rsa|id_ed25519|sk|gh[pousr]|xox[baprs])(?:$|[\s/\\._-])|[a-z0-9]{40,}|[a-f0-9]{24,}/i;
const fixture = /(?:^|[\\/\s._-])(?:tests?|specs?|fixtures?|smoke|e2e|jest|pytest|playwright|mocks?|benchmarks?|probes?|sandbox|scratch|tmp|temp)(?:$|[\\/\s._-])/i;
const ignored = /^(?:\..*|node_modules|__pycache__|vendor|venv|AppData|Program Files(?: \(x86\))?|ProgramData|Windows|System32|System Volume Information|cache|logs?|backups?)$/i;
const noise = /(?:^|[\\/._ -])(?:check|inspect|verify|validate|validation|probe|debug|diagnose|diagnostics|lint|format|install|setup|bootstrap|uninstall|cleanup|health|version|status|ping|watch|which|preflight|audit|kill|stop|reset|delete|remove|purge|hook|hooks|config)(?:$|[\\/._ -])/i;
const extensions = /\.(?:html?|pdf|docx?|pptx?|xlsx?|od[tsp]|rtf|md|csv|tsv|png|jpe?g|gif|webp|svg|avif|bmp|tiff?|mp4|mov|webm|mkv|avi|wav|mp3|ogg|flac|m4a|glb|gltf|stl|obj|blend|zip)$/i;
const blockedModules = /^(?:pip\d*|ensurepip|venv|virtualenv|http|socketserver|uvicorn|gunicorn|flask|django|streamlit|pytest|unittest|compileall|py_compile|pydoc|pdb|timeit|trace|profile|cProfile|json|jsonschema|zipfile|tarfile|pathlib|site|platform|logging|asyncio|email|xml|sqlite3|ipykernel|jupyter|IPython|debugpy|mypy|black|ruff|poetry|build|wheel|setuptools|twine|tox|coverage|grpc_tools|pre_commit|playwright)(?:\.|$)/i;
const outputFlag = /^(?:-o|--?(?:out|output|dest|destination|export|save|save-as|report|html|pdf|pptx|xlsx|docx|image-out|video-out)(?:[-_]?(?:file|path))?)(?:=(.+))?$/i;
const absolute = value => /^[a-z]:[\\/]|^\//i.test(value);
const paths = value => /^[a-z]:[\\/]/i.test(value) ? path.win32 : path.posix;

function local(value, base = "") {
  if (typeof value !== "string" || !value || value.length > 512 || /^[\\/]{2}|^\\|^~/.test(value) ||
      !/^[\p{L}\p{N}: ._+()\\/~-]+$/u.test(value) || sensitive.test(value) || fixture.test(value) ||
      value.replace(/^[a-z]:[\\/]/i, "").includes(":")) return "";
  const api = paths(base || value);
  if ((!absolute(value) && !base) || (absolute(value) && api !== paths(value)) ||
      (api === path.posix && value.includes("\\"))) return "";
  const parts = value.split(/[\\/]/);
  if (parts.some(p => p !== "." && (ignored.test(p) || /[ .]$/.test(p)))) return "";
  const full = api.normalize(absolute(value) ? value : api.join(base, value)).replace(/[\\/]+$/, "");
  if (full.length > 512 || !absolute(full) || /^(?:[a-z]:[\\/]Users|\/(?:home|Users))(?:[\\/][^\\/]+)?$/i.test(full) ||
      /^\/(?:bin|sbin|usr|etc|var|dev|proc|sys|root|run|System|Library|Applications)(?:\/|$)/.test(full)) return "";
  return full;
}

function parse(command, cwd) {
  if (typeof command !== "string" || command.length > 4096 || sensitive.test(command) || fixture.test(command) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069|<>$%\x60{}#!*?^]/.test(command)) return;
  const text = command.trim().replace(/;$/, "").replace(/[ \t]*;?[ \t]*\r?\n[ \t]*/g, ";").trim();
  const token = /\s*(?:"([^";&]*)"|'([^';&]*)'|(&&|[;&])|([^\s"'();&]+))/y;
  const args = [];
  while (token.lastIndex < text.length) {
    const m = token.exec(text);
    if (!m || args.length > 80 || (!m[3] && token.lastIndex < text.length && !/[\s;&]/.test(text[token.lastIndex]))) return;
    args.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  }
  let location = local(cwd);
  const split = args.findIndex(a => a === ";" || a === "&&");
  if (split !== -1) {
    const prefix = args.splice(0, split + 1);
    prefix.pop();
    if (!/^(?:cd|set-location)$/i.test(prefix.shift())) return;
    if (/^(?:\/d|--|-path|-literalpath)$/i.test(prefix[0])) prefix.shift();
    if (prefix.length !== 1 || !(location = local(prefix[0], location))) return;
  }
  if (args[0] === "&") args.shift();
  // Some CLI histories omit cwd but retain an absolute script path. Its
  // parent is a useful file location, never a guess at the agent's cwd.
  if (!location && /^(?:python(?:3(?:\.\d+)?)?|py|node|bash|sh)(?:\.exe)?$/i.test(args[0]?.split(/[\\/]/).at(-1)) &&
      args[1] && absolute(args[1])) location = local(paths(args[1]).dirname(args[1]));
  if (!location) return;
  if (!args.length || args.some(a => /[;&]/.test(a) ||
      /^(?:-h|--?(?:help|version|test|dry-run|check|inspect|verify|probe|status|eval|command|encodedcommand|port|host|bind)|-p)(?:=|$)/i.test(a))) return;
  return { args, location };
}

function artifactPath(target, location) {
  const data=/\.(?:sqlite3?|db|jsonl|ndjson|rss|atom)$/i.test(target);
  if (!target || target.startsWith("-") || (!extensions.test(target)&&!data) ||
      data&&/(?:^|[\\/._-])(?:activity|log|debug|state|trace|session|history|settings|config)(?:[._-]|$)/i.test(target) ||
      /(?:^|[\\/])(?:README|AGENTS|SKILL|CLAUDE|CHANGELOG|LICENSE|CONTRIBUTING)\.md$/i.test(target)) return "";
  return local(target, location);
}

function entry(args, location) {
  let binary = args.shift();
  if (!binary || /^[\\/]{2}|^~|^[a-z][\w+.-]*:\/\//i.test(binary)) return;
  if (/^uv(?:\.exe)?$/i.test(binary) && args[0] === "run" && /^python3?$/i.test(args[1])) {
    args.shift();
    binary = args.shift();
  }
  const program = binary.split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, "");
  if (/^(?:python(?:3(?:\.\d+)?)?|py)$/.test(program)) {
    if (args[0] === "-3") args.shift();
    if (args[0] === "-u") args.shift();
    if (args[0] === "-m") {
      args.shift();
      const module = args.shift();
      const packageName = paths(location).basename(location).replace(/[- ]/g, "_").toLowerCase();
      if (!module || !/^[a-z]\w*(?:\.[a-z]\w*){0,8}$/i.test(module) ||
          (!module.includes(".") && module.toLowerCase() !== packageName) ||
          module.length > 120 || blockedModules.test(module) || noise.test(module)) return;
      return { family: "Python module", prefix: "python -m ", target: module, module: true };
    }
    if (/\.py$/i.test(args[0])) return { family: "Python script", prefix: "python ", target: args.shift() };
  }
  if (/^node(?:js)?$/.test(program) && /\.[cm]?js$/i.test(args[0]))
    return { family: "Node script", prefix: "node ", target: args.shift() };
  if (/^(?:powershell|pwsh)$/.test(program)) {
    while (/^-(?:noprofile|nologo|noninteractive)$/i.test(args[0])) args.shift();
    if (!/^-file$/i.test(args.shift())) return;
    binary = args.shift();
    if (!/\.ps1$/i.test(binary)) return;
  } else if (program === "cmd") {
    if (!/^\/c$/i.test(args.shift())) return;
    binary = args.shift();
    if (!/\.(?:cmd|bat)$/i.test(binary)) return;
  } else if (/^(?:sh|bash)$/.test(program)) {
    if (!/\.sh$/i.test(args[0])) return;
    binary = args.shift();
  }
  if (/\.ps1$/i.test(binary)) return { family: "PowerShell script", prefix: "pwsh -File ", target: binary };
  if (/\.sh$/i.test(binary)) return { family: "Shell script", prefix: "bash ", target: binary };
  if (/\.(?:cmd|bat)$/i.test(binary)) return { family: "Command script", prefix: "", target: binary };
}

function fileCard(artifact, location, start = "") {
  return { category: "artifact", name: paths(artifact).basename(artifact), start, location, port: "", artifact,
    family: start ? "Script output target" : "Opened file",
    purpose: start ? "Run a project script with a named output file." : "Open a local file in its viewer." };
}

export function recognizeTask(command, cwd) {
  const parsed = parse(command, cwd);
  if (!parsed) return null;
  const { args, location } = parsed;
  if (/^(?:open|xdg-open|invoke-item|ii|start-process|start|explorer(?:\.exe)?)$/i.test(args[0])) {
    const opener = args.shift().toLowerCase();
    if (opener === "start" && args[0] === "") args.shift();
    if (/^(?:-literalpath|-path|-filepath)$/i.test(args[0])) args.shift();
    const artifact = args.length === 1 && artifactPath(args[0], location);
    return artifact ? fileCard(artifact, location) : null;
  }
  const spec = entry(args, location);
  if (!spec || spec.target.startsWith("-") || noise.test(spec.target)) return null;
  const api = paths(location);
  const full = spec.module ? spec.target : local(spec.target, location);
  if (!full) return null;
  const name = api.basename(full);
  if (/^(?:npm|npx|pnpm|yarn|corepack|pip|python|node|tsc|eslint|prettier|git|code|cmd|powershell|pwsh|gradlew|mvnw|activate|deactivate|board)\./i.test(name)) return null;
  const target = spec.module ? full : api.relative(location, full).replaceAll("\\", "/");
  if (!target || target.length > 200 || /^(?:-|\.\.\/|[a-z]:)/i.test(target)) return null;
  const start = spec.prefix + (/[ ()]/.test(target) ? '"' + target + '"' : target);
  let artifact = "";
  for (let i = 0; i < args.length; i++) {
    const flag = outputFlag.exec(args[i]);
    if (!flag) continue;
    if (artifact || !(artifact = artifactPath(flag[1] || args[++i], location))) return null;
  }
  if (artifact) return fileCard(artifact, location, start);
  return { category: "script", name, start, location, family: spec.family, port: "", artifact: "",
    purpose: "Run a local project script." };
}

// Only inspect a leading Python/Node heredoc. The shell can contain later
// steps, so never use its result to attest a particular file was created.
export function inlineTask(command, cwd) {
  const location=local(cwd);
  if(!location || !command.includes('<<') || sensitive.test(command))return;
  const m=/^(?:[.\w/-]+\/)?(python3?|node)\s+-?\s*<<\s*(['"]?)(\w{1,32})\2[ \t]*\r?\n([\s\S]+?)\r?\n\3(?=\r?\n|$)/.exec(command.trim());
  if(!m)return;
  const body=m[4];
  if(!/\.(?:write_text|write_bytes|savefig|writeFileSync|writeFile|to_csv|to_excel|save)\s*\(|\bopen\([^,\n]+,\s*['"]w/.test(body))return;
  const family=m[1]==='node'?'Inline Node.js':'Inline Python';
  const literal=/(?:\bPath\(\s*['"]([^'"\n]+)['"]\s*\)\.write_(?:text|bytes)\s*\(|\.(?:savefig|writeFileSync|writeFile|to_csv|to_excel|save)\s*\(\s*['"]([^'"\n]+)['"])/.exec(body);
  const artifact=m[0].length===command.trim().length && literal&&artifactPath(literal[1]||literal[2],location);
  const action=/\.savefig\s*\(/.test(body)?'Chart export':/\.to_(?:excel|csv)\s*\(/.test(body)?'Table export':
    /['"][^'"\r\n]*\.html?['"]/.test(body)?'HTML output':'File writing';
  return {category:artifact?'artifact':'script',name:artifact?paths(artifact).basename(artifact):family+' · '+action,
    family,location,start:'',port:'',artifact:artifact||'',purpose:'Run an inline script with a file-writing step. The session has no reusable command.'};
}
