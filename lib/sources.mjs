import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import path from "node:path";

const sources = {
  codex: { label: "Codex", depth: 3, sessions: true },
  claude: { label: "Claude Code", depth: 1, sessions: true },
  chatgpt: { label: "ChatGPT workspace", depth: 4 },
  folder: { label: "Local folder", depth: 4 }
};
const ignored = /^(?:\..*|vendor|dist|build|target|node_modules|coverage|__pycache__|__MACOSX|venv|cache|output|out|logs?|tmp|temp|backups?|fixtures|subagents|AppData|Windows|System32|Program Files(?: \(x86\))?|ProgramData)$/i;
const docs = /^(?:docs?|documentation|examples?|samples?|tests?|specs?|artifacts?|reports?|originals?|research|designs?|simulations?)$/i;
const metadata = /^(?:readme(?:\.md|\.txt|\.markdown)?|package\.json|pyproject\.toml)$/i;
const privateText = /(?:password|passwd|secret|credential|(?:api|access|private|auth)[_ -]?key|token|bearer|signature|authorization|\.env\b|\.ssh\b|\.aws\b|\.gnupg\b|-----BEGIN|sk-[\w-]{12,}|gh[pousr]_\w{10,}|[A-Za-z0-9]{48,})/i;
const controls = /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/;
const page = 256, batch = 64, sessionBytes = 64 * 1024, metadataBytes = 256 * 1024;
const clean = value => typeof value === "string" && !privateText.test(value) && !controls.test(value)
  && !/[;&|<>$=\x60{}]|https?:\/\//i.test(value) ? value.trim().replace(/\s+/g, " ") : "";

// Paths read from session headers are display data. Never follow, stat or run them.
export function workspace(raw, runtime = false) {
  if (typeof raw !== "string" || raw.length > 512 || !clean(raw)) return;
  let value = raw.trim().replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
  // Codex Desktop records Ubuntu folders as UNC paths. Use the same Linux
  // path as Codex CLI, without opening the share or accepting other hosts.
  const linux=runtime&&/^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu\\(home\\[\w-]+\\.+)$/i.exec(value);
  if(linux)value='/'+linux[1].replaceAll('\\','/');
  const windows = /^[a-z]:[\\/]/i.test(value);
  if (!windows && !/^\/(?:home|Users|mnt|opt|srv|work|workspace|workspaces|projects|repos|apps|root|tmp)\//.test(value)) return;
  if (value.replace(/^[a-z]:/i, "").includes(":") || value.split(/[\\/]/).some(part =>
    ignored.test(part) && !(runtime && /^(?:build|dist|out|output|target)$/i.test(part)))) return;
  const canonical = value.replaceAll("\\", "/").replace(/^\/mnt\/([a-z])\//i, "$1:/").replace(/\/+$/, "");
  if (/^[a-z]:$/i.test(canonical) || /^(?:[a-z]:\/Users|\/(?:home|Users))(?:\/[^/]+(?:\/(?:Documents|Desktop|Downloads|Documents\/ChatGPT))?)?$/i.test(canonical)) return;
  if (/^(?:[a-z]:\/|\/(?:home|Users)\/[^/]+\/)(?:Users|projects|workspace|workspaces|repos|src|dev|work)$/i.test(canonical)) return;
  const api = windows ? path.win32 : path.posix;
  const location = api.normalize(value).replace(/[\\/]+$/, "");
  const name = api.basename(location);
  if (!name || name === "." || name === "..") return;
  return { name: name.slice(0, 150), location };
}

// The first Codex line can include a long instruction block after payload.cwd.
// In that case validate just the enclosing JSON prefix, never search prose for paths.
function firstRecord(line, truncated) {
  try { return JSON.parse(line); } catch {
    if (!truncated) return;
    const cwd = /"cwd"\s*:\s*"(?:[^"\\]|\\.)*"/.exec(line);
    if (!cwd) return;
    try { return JSON.parse(line.slice(0, cwd.index + cwd[0].length) + "}}"); } catch { return; }
  }
}

function session(text, file, kind, source) {
  for (const [index, line] of text.split("\n", 64).entries()) {
    if (!line.includes('"cwd"')) continue;
    const record = firstRecord(line, kind === "codex" && !index && file.size > sessionBytes);
    if (!record) continue;
    let project;
    if (kind === "codex" && ["session_meta", "turn_context"].includes(record.type)) {
      project = workspace(record.payload?.cwd);
    } else if (kind === "claude" && !record.isSidechain &&
        (["user", "assistant", "system", "progress"].includes(record.type) || record.sessionId)) {
      project = workspace(record.cwd);
    }
    if (project) return {
      ...project, url: "", start: "", purpose: "",
      evidence: [{ source, ref: file.relative + " · line " + (index + 1), clue: "Session working directory" }]
    };
  }
}

function manifest(text, npm) {
  let name, description, start = "";
  if (npm) {
    let data;
    try { data = JSON.parse(text); } catch { return; }
    const script = ["dev", "start", "serve", "preview"].find(key =>
      typeof data?.scripts?.[key] === "string" && data.scripts[key].trim());
    // Keep a known script name only. Script bodies are not commands to import.
    if (script) start = "npm run " + script;
    name = data?.name;
    description = data?.description;
  } else {
    let project = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) project = /^\s*\[(project|tool\.poetry)\]\s*(?:#.*)?$/i.test(line);
      const field = project && /^\s*(name|description)\s*=\s*(["'])(.*?)\2\s*(?:#.*)?$/.exec(line);
      if (field && field[1] === "name") name = field[3];
      if (field && field[1] === "description") description = field[3];
    }
  }
  name = clean(name);
  if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) name = "";
  if (name || start) return { name, purpose: clean(description).slice(0, 300), start };
}

function readme(text) {
  let name = "", purpose = "", url = "", start = "", introduction = true, fence = "";
  for (const raw of text.split(/\r?\n/, 500)) {
    const line = raw.trim();
    if (!line || privateText.test(line)) continue;
    const marker = /^(?:\x60{3}|~~~)/.exec(line)?.[0];
    if (marker) { fence = !fence ? marker : marker === fence ? "" : fence; continue; }
    if (!fence && /^#/.test(line)) {
      if (!name && /^#\s/.test(line)) name = clean(line.slice(2).replace(/[*#]/g, ""));
      else introduction = false;
      continue;
    }
    if (!url) {
      const link = /(?:^|[\s(\x60<"'\[])((?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5})(?=[/.,;\s)\x60>"'\]]|$)/i.exec(line)?.[1];
      if (link) {
        try {
          const local = new URL(/^http/i.test(link) ? link : "http://" + link);
          if (local.port !== "0") url = local.origin + "/";
        } catch { /* Invalid port */ }
      }
    }
    const action = /^\$?\s*\x60?((?:npm|pnpm|yarn) (?:run (?:dev|start|serve|preview)|start|dev)|python3? (?:-m [\w.]+|[\w-]+\.py)|node [\w-]+\.[cm]?js)\x60?$/.exec(line);
    if (action) start = action[1];
    if (!fence && !purpose && introduction && line.length > 8 && /^[\p{L}\p{N}]/u.test(line) && !action) {
      purpose = clean(line.replace(/\*\*/g, "")).slice(0, 300);
    }
  }
  if (/^(?:readme|overview|setup|install(?:ation)?|usage|quick start|documentation|notes)$/i.test(name)) name = "";
  if (name || start || url) return { name, purpose, url, start };
}

export async function assertDirectory(root) {
  // Reject symlinked ancestors and Windows junctions as well as a symlinked root.
  const ancestors = [];
  for (let dir = root; path.dirname(dir) !== dir; dir = path.dirname(dir)) ancestors.push(dir);
  for (const dir of ancestors.reverse()) {
    const stat = await lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error("Choose a local directory without symbolic links.");
  }
}

async function readFile(file, limit) {
  const handle = await open(file.full, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== file.dev || stat.ino !== file.ino) throw Error("File changed during scan.");
    const buffer = Buffer.alloc(Math.min(limit, file.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "");
  } finally { await handle.close(); }
}

async function folderProject(group, source) {
  let info, notes;
  const evidence = [];
  for (const file of group.files) {
    const doc = /^readme/i.test(file.name);
    const text = await readFile(file, metadataBytes);
    const data = doc ? readme(text) : manifest(text, /^package/i.test(file.name));
    if (!data) continue;
    if (doc) notes = data;
    else if (!info?.start) info = data;
    evidence.push({ source, ref: file.relative, clue: doc ? "Project README" : "Project manifest" });
  }
  // Ordinary folders and notes without a project signal do not become cards.
  if (!info && !notes?.start && !(notes?.name && group.marker)) return;
  return {
    name: (notes?.name || info?.name || path.basename(group.location)).slice(0, 150),
    location: group.location, purpose: info?.purpose || notes?.purpose || "",
    url: notes?.url || "", start: info?.start || notes?.start || "", evidence
  };
}

export async function inventory(root, kind, progress, activity = false) {
  const mode = sources[kind];
  const groups = [];
  async function visit(dir, depth) {
    const children = [], files = [];
    let marker = false;
    for await (const entry of await opendir(dir)) {
      if (--progress.left < 0) { progress.skipped++; break; }
      const { name } = entry;
      const sidechain = activity && kind === "claude" && depth === 2 && name === "subagents";
      if (entry.isSymbolicLink() || (ignored.test(name) && !sidechain) || !clean(name)) continue;
      const full = path.join(dir, name);
      if (entry.isDirectory()) {
        const sessionDir = activity && kind === "claude" && depth === 1 && /^[\da-f-]{36}$/i.test(name);
        if (depth >= mode.depth && !(sidechain || sessionDir) || docs.test(name)) continue;
        if (kind === "codex" && !/^(?:\d{2}|\d{4})$/.test(name)) continue;
        children.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (kind === "claude" && depth === 2) continue;
      if (/^(?:(?:main|app|server)\.(?:py|[cm]?js|ts)|Cargo\.toml|go\.mod|index\.html|manifest\.json|.*\.sln)$/i.test(name)) marker = true;
      const archive = activity && kind === 'codex' && /\.jsonl\.zst$/i.test(name);
      if (mode.sessions ? !archive && !/\.jsonl$/i.test(name) : !metadata.test(name)) continue;
      const relative = path.relative(root, full).split(path.sep).join("/");
      const file = { name, full, relative };
      if (mode.sessions) groups.push({ key: relative, files: [file] });
      else files.push(file);
    }
    if (files.length) {
      files.sort((a,b) => a.name.localeCompare(b.name));
      groups.push({ key: path.relative(root, dir) || ".", location: dir, files, marker });
    }
    if (kind === "codex") children.sort().reverse();
    for (const child of children) {
      if (progress.left < 0) break;
      try {
        const stat = await lstat(child);
        if (stat.isDirectory()) await visit(child, depth + 1);
      } catch { progress.skipped++; }
    }
  }
  await visit(root, 0);
  return groups.sort((a,b) => b.key.localeCompare(a.key));
}

// Bound concurrent file operations across the WSL filesystem bridge.
async function chunks(items, fn) {
  for (let i = 0; i < items.length; i += 8) await Promise.all(items.slice(i, i + 8).map(fn));
}

export async function scanSource({ kind, root, label, cursor }) {
  if (!Object.hasOwn(sources, kind)) throw Error("Unknown project source.");
  if (typeof root !== "string" || !path.isAbsolute(root)) throw Error("Choose an absolute local path.");
  if (/^[\\/]{2}/.test(root)) {
    const wsl = /^\\\\(?:wsl\.localhost|wsl\$)\\Ubuntu(?:-[\d.]+)?\\home\\[a-z_][\w-]*\\(\.codex\\sessions|\.claude\\projects)\\?$/i.exec(root);
    if (process.platform !== "win32" || !wsl || kind !== wsl[1].slice(1).split("\\")[0].toLowerCase()) {
      throw Error("Choose a local folder or a WSL session directory.");
    }
  }
  root = path.resolve(root);
  await assertDirectory(root);
  const source = clean(label).slice(0, 80) || sources[kind].label;
  const progress = { left: 12000, skipped: 0 };
  const groups = await inventory(root, kind, progress);
  const seen = new Map(cursor?.seen || []);
  const changed = [];
  const offset = cursor?.offset > 0 && cursor.offset < groups.length ? cursor.offset : 0;
  // Always include new sessions even when this cycle checks an older page.
  const unseen = groups.filter(group => !seen.has(group.key));
  const targets = new Set([...unseen.slice(0,batch), ...groups.slice(offset, offset + page)]);
  await chunks([...targets], async group => {
    const readable = [];
    for (const file of group.files) {
      const stat = await lstat(file.full).catch(() => null);
      if (!stat?.isFile() || (!sources[kind].sessions && stat.size > metadataBytes)) { progress.skipped++; continue; }
      readable.push({ ...file, size: stat.size, mtime: stat.mtimeMs, dev: stat.dev, ino: stat.ino });
    }
    if (!readable.length) return;
    group.files = readable;
    group.stamp = group.files.map(f => [f.name, f.size, f.mtime].join(":")).join("|") + (group.marker ? "+" : "");
    group.time = Math.max(...group.files.map(f => f.mtime));
    if (seen.get(group.key) !== group.stamp) changed.push(group);
  });
  changed.sort((a,b) => Number(seen.has(a.key))-Number(seen.has(b.key)) || b.time - a.time || b.key.localeCompare(a.key));
  const projects = new Map();
  let scanned = 0;
  const selected = changed.slice(0, batch);
  await chunks(selected, async group => {
    scanned += group.files.length;
    try {
      const file = group.files[0];
      group.item = sources[kind].sessions
        ? session(await readFile(file, sessionBytes), file, kind, source)
        : await folderProject(group, source);
      if (!group.item) progress.skipped++;
      seen.set(group.key, group.stamp);
    } catch { progress.skipped++; }
  });
  for (const { item } of selected) {
    if (!item) continue;
    const key = /^[a-z]:\\/i.test(item.location) ? item.location.toLowerCase() : item.location;
    if (!projects.has(key)) projects.set(key, item);
  }
  const keys = new Set(groups.map(group => group.key));
  const saved = [...seen].filter(([key]) => keys.has(key));
  const pending = changed.length > batch;
  const next = pending ? offset : offset + page < groups.length ? offset + page : 0;
  return { items: [...projects.values()], cursor: { seen: saved, offset: next }, scanned,
    skipped: progress.skipped, more: pending || unseen.length > batch };
}
