import path from 'node:path';

// Parsing only. No shell, filesystem access or evaluation. workflowStep is
// the metadata-only path. Invocation recovery is deliberately stricter.
const sensitive = /password|passwd|secret|credential|bearer|cookie|(?:api|access|private|auth)[_ -]?key|token|authorization|\.env\b|(?:^|[\s/\\._-])(?:auth|login|keyring|keychain|private|id_rsa|id_ed25519|sk|gh[pousr]|xox[baprs])(?:$|[\s/\\._-])|[a-z0-9]{40,}|[a-f0-9]{24,}/i;
const fixture = /(?:^|[\\/._ -])(?:tests?|specs?|fixtures?|smoke|e2e|jest|pytest|playwright|mocks?|benchmarks?|probes?|sandbox|scratch|tmp|temp)(?:$|[\\/._ -])/i;
const blockedDir = /^(?:node_modules|__pycache__|vendor|venv|AppData|Program Files(?: \(x86\))?|ProgramData|Windows|System32|cache|logs?|backups?|secrets?|config|settings)$/i;
const noise = /(?:^|[._ -])(?:check|inspect|verify|validate|validation|probe|debug|diagnose|diagnostics|lint|install|setup|bootstrap|uninstall|cleanup|health|version|status|ping|watch|preflight|audit|kill|stop|reset|delete|remove|purge|hooks?|config|board|servers?|serve|dev|vite|webpack|nodemon)(?:$|[._ -])/i;
const artifact = /\.(?:html?|xml|rss|atom|json|pdf|docx?|pptx?|xlsx?|od[tsp]|rtf|md|csv|tsv|png|jpe?g|gif|webp|svg|avif|bmp|tiff?|mp4|mov|webm|mkv|avi|wav|mp3|ogg|flac|m4a|glb|gltf|stl|obj|blend|zip)$/i;
const nonOutput = /(?:^|[._ -])(?:README|AGENTS|SKILL|CLAUDE|CHANGELOG|LICENSE|CONTRIBUTING|package|lock|shrinkwrap|manifest|config|tsconfig|settings|appsettings|sessions?|logs?|state|history|preferences|launch|tasks|pom|debug|trace|cache)(?:$|[._ -])/i;
const wrapper = /^(?:npm|npx|pnpm|yarn|corepack|pip|python|node|tsc|eslint|prettier|git|code|cmd|powershell|pwsh|gradlew|mvnw|activate|deactivate)\./i;
const outputFlag = /^(?:-o|--?(?:out|output|dest|destination|export|save|save-as|report|html|xml|rss|json|csv|pdf|pptx|xlsx|docx|image-out|video-out)(?:[-_]?(?:file|path))?)(?:=(.*))?$/i;
const drive = /^[a-z]:[\\/]/i;
// Some user timers and WSL launchers use executable scripts with no suffix.
// Only recognize explicit paths within conventional project script folders.
const tool = /^(?:\.\/|\/(?:home|mnt)\/)(?:[\w.-]+\/)*(?:tools|scripts|bin)\/[a-z][\w-]{2,80}$/i;
const ubuntu = /^\\\\wsl(?:\.localhost|\$)\\Ubuntu\\home\\/i;
const win = value => drive.test(value) || ubuntu.test(value);
const api = value => win(value) ? path.win32 : path.posix;
const absolute = value => win(value) || value.startsWith('/');
// The only allowed hidden directory is a generated, dated Codex work area.
// Its session ID is a path component, never an authorization to read the file.
const generated = /^(?:[a-z]:\/Users|\/mnt\/[a-z]\/Users|\/home|\/Users|\/\/wsl(?:\.localhost|\$)\/Ubuntu\/home)\/[^/]+\/\.codex\/visualizations\/\d{4}\/(?:0[1-9]|1[0-2])\/(?:0[1-9]|[12]\d|3[01])\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/|$)/i;
const visualization = value => generated.test(value.replaceAll('\\','/'));

function local(value, base = '') {
  if (typeof value !== 'string' || !value || value.length > 512 || value.startsWith('-')) return '';
  value = value.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
  if (!absolute(value)) {
    if (!base || value.startsWith('\\')) return '';
    value = base + api(base).sep + value;
  }
  const body = ubuntu.test(value) ? value.slice(value.indexOf('\\home\\') + 1) : value.replace(drive,'');
  if (value.length > 512 || sensitive.test(value) || fixture.test(value) ||
      !/^[\p{L}\p{N} ._+()\\/-]+$/u.test(body) || value.startsWith('//') ||
      (!win(value) && value.includes('\\'))) return '';
  const allowed = visualization(value);
  const parts = body.split(/[\\/]/);
  for (const part of parts) {
    if (part === '.' || !part) continue;
    if (part.startsWith('.') && !(allowed && /^\.codex$/i.test(part))) return '';
    if (/^ |[ .]$/.test(part) || blockedDir.test(part) ||
        /^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(part)) return '';
  }
  if (allowed && parts.filter(p => /^\.codex$/i.test(p)).length !== 1) return '';
  const full = api(value).normalize(value).replace(/[\\/]+$/,'');
  if (!absolute(full) || /^(?:[a-z]:[\\/]Users|\/(?:home|Users)|\\\\wsl(?:\.localhost|\$)\\Ubuntu\\home)(?:[\\/][^\\/]+)?$/i.test(full) ||
      /^\/(?:bin|sbin|usr|etc|var|dev|proc|sys|root|run|System|Library|Applications)(?:\/|$)/.test(full)) return '';
  return full;
}

export function workflowOutput(value, cwd) {
  if (typeof value !== 'string' || value.length > 512 || !artifact.test(value)) return '';
  const full = local(value, local(cwd));
  if (!full || nonOutput.test(api(full).basename(full))) return '';
  return full;
}

// Additional data targets are metadata only. Recognition here does not
// authorize replay of a previously unsupported command.
export function extraDataTarget(value,cwd){
  if(typeof value!=='string'||!/\.(?:jsonl|ndjson|sqlite3?|db)$/i.test(value))return '';
  const full=local(value,local(cwd));
  if(!full||nonOutput.test(api(full).basename(full))||/^activity\./i.test(api(full).basename(full)))return '';
  return full;
}

function tokens(command) {
  if (typeof command !== 'string' || command.length > 8192 || sensitive.test(command)) return;
  const text = command.trim().replace(/^&\s+/, '');
  if (!text || /[\x00-\x08\x0a-\x1f\u202a-\u202e\u2066-\u2069|<>&;$%\x60{}#!*?^]/.test(text)) return;
  const word = /\s*(?:(--?[\w-]+=)?(?:"([^"]+)"|'([^']+)')|([^\s"'()]+))(?=\s|$)/y;
  const result = [];
  while (word.lastIndex < text.length) {
    const m = word.exec(text);
    if (!m || result.length >= 96) return;
    result.push(m[4] ?? (m[1] || '') + (m[2] ?? m[3]));
  }
  return result;
}

function entry(args, location) {
  let exe = args.shift();
  if (/^uv(?:\.exe)?$/i.test(exe) && args[0] === 'run') {
    args.shift();
    exe = args.shift();
  }
  if (!exe || /^[\\/]{2}|:\/\/|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(exe) ||
      (absolute(exe) && win(exe) !== win(location))) return;
  const runtime = exe.split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, '');
  if (/^(?:py|python(?:3(?:\.\d+)?)?)$/.test(runtime)) {
    while (/^-(?:3(?:\.\d+)?|[BIuEO]+)$/.test(args[0])) args.shift();
    if (/\.py$/i.test(args[0])) return args.shift();
  } else if (/^node(?:js)?$/.test(runtime)) {
    while (/^--(?:no-warnings|enable-source-maps|disable-warning=[\w-]+)$/.test(args[0])) args.shift();
    if (/\.[cm]?js$/i.test(args[0])) return args.shift();
  } else if (/^(?:powershell|pwsh)$/.test(runtime)) {
    while (/^-(?:noprofile|nologo|noninteractive)$/i.test(args[0])) args.shift();
    if (/^-file$/i.test(args.shift()) && /\.ps1$/i.test(args[0])) return args.shift();
  } else if (runtime === 'cmd') {
    if (/^\/c$/i.test(args.shift()) && /\.(?:cmd|bat)$/i.test(args[0])) return args.shift();
  } else if (/^(?:ba|z)?sh$/.test(runtime)) {
    if (/\.sh$/i.test(args[0]) || tool.test(args[0])) return args.shift();
  } else if (tool.test(exe)) {
    return exe;
  } else if (/\.(?:ps1|sh|cmd|bat)$/i.test(exe) || (/[\\/]/.test(exe) && /\.(?:py|[cm]?js)$/i.test(exe))) {
    return exe;
  }
}

export function workflowStep(command, cwd, includeData=false) {
  const args = tokens(command);
  if (!args) return;
  const location = local(cwd);
  if (!location) return;
  const target = entry(args, location);
  if (!target || args.some(a => /^--?(?:h|help|version|test|dry-run|check|inspect|verify|probe|status|eval|command|encodedcommand|port|host|bind|watch|serve|listen)(?:=|$)/i.test(a))) return;
  const script = local(target, location);
  const name = api(script).basename(script);
  if (!name || noise.test(name) || wrapper.test(name) || name.startsWith('-')) return;
  // An agent often executes its own temporary script from the user's project.
  // Keep the true working directory even when the script is in that other tree.
  const relative = api(location).relative(location, script);
  if (!visualization(script) && (win(script) !== win(location) || absolute(relative) || /^\.\.(?:[\\/]|$)/.test(relative))) return;
  const outputs = new Set();
  for (let i=0; i<args.length; i++) {
    const flag = outputFlag.exec(args[i]);
    if (!flag) continue;
    const arg=flag[1] ?? args[++i];
    const file = workflowOutput(arg,location)||(includeData&&extraDataTarget(arg,location));
    if (!file || outputs.size >= 16) return;
    outputs.add(file);
  }
  return {script, location, outputs:[...outputs]};
}

// Keep only simple operational data. Never retain a prompt, an arbitrary
// option's value, a connection string or an argument that needs expansion.
const parameter = /^--(?:phase|mode|format|limit|offset|batch-size|workers|max-(?:calls|requests|seconds|items|pages|workers)|wall-seconds|timeout|group|lane|arm|integration|model|pilot|vocabulary|expectations|database|db|result|source|input|start|end|date|from|to|since|until|count|page|size|seed|width|height|quality|version-id|(?:input|output|data|project|work|report|result)-(?:dir|path|file))$/;
const toggle = /^--(?:reconcile|live-rss|retry-errors|refresh|resume|incremental|verbose|quiet|offline|no-cache|fallback-after-[a-z][a-z-]{1,24}|[a-z][a-z0-9-]{0,20}-(?:only|v\d{1,2}))$/;
const dataFile = /\.(?:db|sqlite3?|jsonl|ndjson|txt|yaml|yml|parquet|arrow|npy|npz)$/i;
const restricted = /(?:^|[\s\\._/-])(?:key|pass|pwd|session|bearer|signature|jwt|auth|oauth|gh[pousr]|github_pat|access|login|user|client_secret|credentials?|id_rsa|pem|ssh|cookie|secret|passwd|token|password|AKIA[A-Z0-9]+)(?:$|[\s\\._/-])/i;

function literalValue(value, directory) {
  if (!value || value.length > 420 || sensitive.test(value) || restricted.test(value)) return false;
  if (/^(?:[a-z][a-z0-9_-]{0,35}|\d{1,9}(?:\.\d{1,6})?|\d{4}-\d\d-\d\d)$/.test(value)) return true;
  if (!/[\\/]/.test(value) && !dataFile.test(value) && !artifact.test(value)) return false;
  if (/\.(?:exe|com|bat|cmd|ps1|pyw?|mjs|cjs|js|dll|sh|pem|pfx|key|lnk)$/i.test(value)) return false;
  const file=local(value,directory);
  if (!file || win(file)!==win(directory) || ubuntu.test(file)) return false;
  // Limit absolute arguments to project trees and local mounted drives.
  if (!win(file) && !/^\/(?:home\/[^/]+\/|mnt\/[a-z]\/)/.test(file)) return false;
  return true;
}

function literalArgs(args, directory) {
  if (args.length > 32) return false;
  for (let i=0; i<args.length; i++) {
    const arg=args[i];
    if (toggle.test(arg) && !restricted.test(arg)) continue;
    if (arg.startsWith('-')) {
      const [key,value,...extra]=arg.split('=');
      if (key==='--role') {
        const role=value ?? args[++i];
        if (extra.length || !role || !/^[a-z][a-z_-]{0,30}$/.test(role) || restricted.test(role)) return false;
        continue;
      }
      if (extra.length || !(parameter.test(key) || outputFlag.test(key))) return false;
      const literal=value ?? args[++i];
      if (key==='--model' && literal && /^[a-z][a-z0-9_-]{0,18}(?:\.\d[a-z0-9_-]{0,11}){1,2}$/.test(literal)
        && !sensitive.test(literal) && !restricted.test(literal)) continue;
      if (!literalValue(literal,directory)) return false;
    } else if (!literalValue(arg,directory)) return false;
  }
  return true;
}

// Invoke only after pairing a real command with its successful result.
// The caller must verify the interpreter and script, display every step,
// and obtain approval before execution. Preserve argv exactly or decline.
export function workflowInvocation(command,cwd) {
  const step=workflowStep(command,cwd);
  if (!step || command.length>4096 || /[\r\n]/.test(command)) return;
  const {location:directory,script}=step;
  const windows=win(directory);
  if (ubuntu.test(directory) || ubuntu.test(script) || windows!==win(script)) return;
  if (!windows && (command.includes('\\') || command.trimStart().startsWith('&'))) return;
  const words=tokens(command);
  const runtime=words[0], program=api(directory).basename(runtime);
  if (!/^(?:python(?:3(?:\.\d{1,2})?)?|node)(?:\.exe)?$/i.test(program)) return;
  if (!windows && (program!==program.toLowerCase() || program.endsWith('.exe'))) return;
  if (program!==runtime) {
    if (!absolute(runtime)) {
      if (!/^(?:\.\/)?\.venv(?:-[\w-]{1,48})?\/(?:bin|Scripts)\/python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(runtime.replaceAll('\\','/'))) return;
    } else if (!/^[\p{L}\p{N} ()_.+\\/-]+$/u.test(runtime.replace(drive,'')) ||
               runtime.split(/[\\/]/).some(s=>s==='..'||/[ .]$/.test(s))) return;
  }
  const args=words.slice();
  const target=entry(args,directory);
  if (!target || target.startsWith('-') || !literalArgs(args,directory)) return;
  const prefix=words.slice(1,words.length-args.length-1);
  if (prefix.some(flag=>!/^-(?:[BIuEO]+|-(?:no-warnings|enable-source-maps))$/.test(flag))) return;
  return {runtime,prefix,script,directory,args,target};
}
