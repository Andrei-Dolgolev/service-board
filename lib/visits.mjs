// Literal read-only probes only. Never return the command, path, headers or body.
const target = /^(https?):\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?(\/[\w./-]*)?$/i;
const unsafe = /(?:password|passwd|secret|credential|(?:api|access|private|auth)[_ -]?key|token|bearer|signature|authorization|\.env\b|\.ssh\b|\.aws\b|sk-[\w-]{12,}|[A-Za-z0-9]{40,})/i;
const actions = /(?:^|\/)(?:auth|login|logout|shutdown|restart|stop|delete|reset|remove|purge|clear|reboot|activate|run|execute|revoke|callback|redirect)(?:\/|$)/i;
const number = value => /^\d{1,4}(?:\.\d{1,3})?$/.test(value) && Number(value) > 0;

export function localVisit(command) {
  if (typeof command !== "string" || command.length > 2048 || unsafe.test(command) ||
      /[\r\n\x00-\x08\x0b-\x1f\u202a-\u202e\u2066-\u2069|;&<>$\x60!?#*]/.test(command)) return null;
  const text = command.trim().replace(/^\((Invoke-(?:WebRequest|RestMethod)\s+[^()]+)\)\.StatusCode$/i, "$1");
  if (/[()]/.test(text)) return null;
  const tokens = text.split(/\s+/).map(value => value.replace(/^(["'])([^"']+)\1$/, "$2"));
  if (tokens.some(value => /['"]/.test(value))) return null;
  const exe = tokens.shift().toLowerCase().replace(/\.exe$/, "");
  const curl = exe === "curl", wget = exe === "wget";
  if (!curl && !wget && !["invoke-webrequest", "invoke-restmethod", "iwr", "irm"].includes(exe)) return null;
  let url, failOnHttpError = !curl;
  while (tokens.length) {
    const word = tokens.shift();
    const match = target.exec(word);
    if (match) {
      if (url) return null;
      url = match;
      continue;
    }
    if (curl) {
      if (/^-[sSfiI]+$/.test(word)) { failOnHttpError ||= word.includes("f"); continue; }
      if (["--fail", "--fail-with-body"].includes(word)) { failOnHttpError = true; continue; }
      if (["--silent", "--show-error", "--head", "--include"].includes(word)) continue;
      if (["-X", "--request"].includes(word) && /^(GET|HEAD)$/i.test(tokens.shift())) continue;
      if (["-m", "--max-time", "--connect-timeout"].includes(word) && number(tokens.shift())) continue;
      if (["-o", "--output"].includes(word) && /^(?:\/dev\/null|nul|-)$/i.test(tokens.shift())) continue;
      if (["-w", "--write-out"].includes(word) && /^%\{(?:http_code|response_code)\}(?:\\n)?$/.test(tokens.shift())) continue;
    } else if (wget) {
      if (/^-[qS]+$/.test(word) || /^(?:-q?O-|--output-document=-|--spider|--quiet|--server-response)$/.test(word)) continue;
      if (["-O", "-qO", "--output-document"].includes(word) && /^(?:-|\/dev\/null|nul)$/i.test(tokens.shift())) continue;
      if (["-T", "--timeout"].includes(word) && number(tokens.shift())) continue;
    } else {
      if (/^-uri$/i.test(word) && target.test(tokens[0])) continue;
      if (/^-usebasicparsing$/i.test(word)) continue;
      if (/^-method$/i.test(word) && /^(GET|HEAD)$/i.test(tokens.shift())) continue;
      if (/^-timeoutsec$/i.test(word) && number(tokens.shift())) continue;
      if (/^-maximumredirection$/i.test(word) && tokens.shift() === "0") continue;
      if (/^-erroraction$/i.test(word) && /^stop$/i.test(tokens.shift())) continue;
    }
    return null;
  }
  if (!url) return null;
  const protocol = url[1].toLowerCase() + ":";
  const port = url[3] ? Number(url[3]) : protocol === "https:" ? 443 : 80;
  const route = url[4] || "/";
  if (port < 1 || port > 65535 || route.includes("//") || route.includes("/.") || actions.test(route)) return null;
  const purpose = /\/(?:healthz?|readyz?|status|ping)(?:\/|$)/i.test(route) ? "Check service health"
    : /\/(?:api|v\d+)(?:\/|$)/i.test(route) ? "Check the local API" : "Check the local web service";
  return { port, protocol, purpose, failOnHttpError };
}

const response = /^(?:HTTP\/\d(?:\.\d)?\s+|(?:HTTP )?Status(?:Code| Code)?(?:\s*[:=]\s*|\s+)|HTTP request sent, awaiting response\.\.\.\s*)([1-5]\d\d)(?:\s+.*)?$/i;
const exitLine = /^(?:process exited with code|exit code|command failed with exit code|process completed with exit code)\s*:?\s*(-?\d+)\b/im;
const contentFields = ["output", "stdout", "aggregated_output", "content"];

// Accept the sanitized failOnHttpError flag when the caller has already
// correlated the original localVisit by call ID. Never infer it from output.
export function visitSucceeded(record) {
  if (!record || typeof record !== "object") return false;
  // exec_command_end may repeat the already-correlated shell as an argv array.
  const request = record.command == null || (Array.isArray(record.command) && typeof record.failOnHttpError === "boolean")
    ? record : localVisit(record.command);
  if (!request) return false;
  let ok = false, failed = false, exited = false, body = false;
  function exit(code) {
    if (code == null) return;
    exited = true;
    if (code !== 0 && code !== "0") failed = true;
  }
  function status(code) {
    if (code >= 200 && code <= 299) ok = true;
    else if (code >= 300) failed = true;
  }
  function inspect(value, depth = 0) {
    if (depth > 4 || value == null) return;
    if (typeof value === "string") {
      if (value.length > 1024 * 1024) return;
      const text = value.replace(/\x1b\[[\d;]*m/g, "").trim();
      const code = exitLine.exec(text);
      if (code) exit(code[1]);
      if (/^(?:Process running with session ID|Command running in (?:the )?background|curl: \(\d+\)|.*connection refused)/im.test(text)) failed = true;
      const payload = text.split(/^(?:Final )?Output:\s*$/im).at(-1).trim();
      for (const raw of payload.split(/\r?\n/, 64)) {
        const line = raw.trim();
        const hit = response.exec(line);
        if (hit) status(Number(hit[1]));
      }
      if (/^[1-5]\d\d$/.test(payload)) status(Number(payload));
      if (/^(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(payload)) body = true;
      if (!/^[{[]/.test(payload)) return;
      let parsed;
      try { parsed = JSON.parse(payload); } catch { return; }
      if (["exit_code", "exitCode", "session_id", "sessionId", "session", "metadata", "output", "stdout",
        "aggregated_output", "command", "cmd", "is_error", "backgroundTaskId"].some(k => Object.hasOwn(parsed, k))) {
        inspect(parsed, depth + 1);
      } else if (!/(?:localhost|127\.0\.0\.1|\[::1\])|(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod)\s/i.test(payload)) body = true;
      return;
    }
    if (Array.isArray(value)) {
      for (const part of value) if (["text", "output_text"].includes(part?.type)) inspect(part.text, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    if (value.failed || value.running || value.is_error || value.interrupted || value.session_id != null || value.sessionId != null ||
        value.backgroundTaskId || /^(?:failed|declined|cancell?ed|running)$/i.test(value.status)) failed = true;
    exit(value.exit_code ?? value.exitCode ?? value.metadata?.exit_code);
    const http = value.statusCode ?? value.status_code;
    if (/^[1-5]\d\d$/.test(http)) status(Number(http));
    if (typeof value.stderr === "string") {
      for (const line of value.stderr.slice(0, 16384).split(/\r?\n/)) {
        const hit = response.exec(line.trim());
        if (hit) status(Number(hit[1]));
        if (/^(?:curl: \(\d+\)|.*connection refused)/i.test(line)) failed = true;
      }
    }
    for (const key of contentFields) if (Object.hasOwn(value, key)) inspect(value[key], depth + 1);
  }
  inspect(record);
  return !failed && (ok || (request.failOnHttpError === true && exited && body));
}
