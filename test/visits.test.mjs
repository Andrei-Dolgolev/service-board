import test from "node:test";
import assert from "node:assert/strict";
import { localVisit, visitSucceeded } from "../lib/visits.mjs";

test("local probes keep only a service port, protocol, category and failure semantics", () => {
  const command = "curl.exe -sSf --max-time 2 'http://127.0.0.1:8123/api/health'";
  assert.deepEqual(localVisit(command), {
    port: 8123, protocol: "http:", purpose: "Check service health", failOnHttpError: true
  });
  for (const [command, port, fail] of [
    ["curl -sS -o /dev/null -w '%{http_code}\\n' http://localhost:9000/private-file", 9000, false],
    ["curl -I --connect-timeout 2 https://[::1]:8443/", 8443, false],
    ["curl --fail -X GET http://localhost/api/items", 80, true],
    ["wget -qO- http://localhost:8001/", 8001, true],
    ["wget --spider https://127.0.0.1/status", 443, true],
    ["Invoke-WebRequest -Method Head -Uri 'http://127.0.0.1:9010' -UseBasicParsing", 9010, true],
    ["(Invoke-WebRequest 'http://localhost:5555/' -UseBasicParsing).StatusCode", 5555, true],
    ["Invoke-RestMethod -Uri https://localhost:7900/api/items -TimeoutSec 5", 7900, true]
  ]) {
    const visit = localVisit(command);
    assert.equal(visit?.port, port, command);
    assert.equal(visit.failOnHttpError, fail);
    assert.doesNotMatch(JSON.stringify(visit), /private-file|localhost|healthz|items|\[::1\]/);
  }
});

test("reject non-loopback, credential-bearing, compound, dynamic and mutating requests", () => {
  const url = "http://localhost:3000/";
  for (const input of [
    "echo curl " + url, "curl " + url + " && echo 200", "wget " + url + " | grep ok",
    "curl " + url + "\ncurl " + url, "curl " + url + " " + url, "curl " + url + " > file",
    "curl http://localhost:0", "curl http://127.1:8080/", "curl http://localhost:99999",
    "curl http://localhost:3000@example.com", "curl http://user:pass@localhost:3000/",
    "curl http://localhost.example:3000/", "curl http://0.0.0.0:8000", "curl file:///etc/passwd",
    "curl http://localhost:3000/../", "curl " + url + "?query=term", "curl " + url + "#fragment",
    "curl " + url + "api/restart", "curl " + url + "auth/key", "curl " + url + "my-token",
    "curl -X POST " + url, "curl --data-binary abc " + url, "curl -L " + url, "curl -H x:y " + url,
    "curl --proxy example.org " + url, "curl -s -w '200' " + url, "wget --post-data=a " + url,
    "curl http://localhost:$PORT/", "curl 'http://localhost:3000/$(echo hi)'", "curl 'http://localhost:3000/%2e'",
    "Invoke-WebRequest -Method PUT " + url, "Invoke-RestMethod -Headers $headers -Uri " + url,
    "(Invoke-WebRequest '" + url + "').Content", "irm " + url + "; echo ok", "", null, {}, []
  ]) assert.equal(localVisit(input), null, String(input));
});

test("HTTP status evidence succeeds without retaining a result body", () => {
  for (const result of [
    { output: "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n" },
    { aggregated_output: "HTTP/2 204\r\n", exit_code: 0 },
    { output: "StatusCode        : 200\nStatusDescription : OK\n" },
    { output: "HTTP status 200" },
    { stderr: "  HTTP/1.1 200 OK", exit_code: 0 },
    { command: ["bash", "-lc", "curl -I http://localhost:3000"], failOnHttpError: false, output: "HTTP/2 200" },
    { output: "Process exited with code 0\nOutput:\n200\n" },
    { content: [{ type: "text", text: "HTTP request sent, awaiting response... 200 OK" }] },
    { statusCode: 202 }, { command: "curl -I http://localhost:3000", stdout: "HTTP/1.0 200 OK" }
  ]) assert.equal(visitSucceeded(result), true, JSON.stringify(result));
});

test("structured JSON or HTML needs explicit successful exit and fail-on-error semantics", () => {
  const probe = localVisit("curl -fsS http://localhost:8888/");
  for (const data of [
    { exitCode: 0, output: '{"ok":true}' },
    { exit_code: 0, stdout: "<!DOCTYPE html><html></html>" },
    { output: "Process exited with code 0\nOutput:\n<html>hello</html>" },
    { output: JSON.stringify({ output: '{"items":[]}', metadata: { exit_code: 0 } }) },
    { content: [{ type: "text", text: "[1,2,3]" }], exit_code: 0 }
  ]) {
    assert.equal(visitSucceeded({ ...data, failOnHttpError: probe.failOnHttpError }), true);
    assert.equal(visitSucceeded({ ...data, command: "curl -s http://localhost:8888/" }), false);
  }
});

test("failures, live sessions, echoes and bare addresses cannot become successful visits", () => {
  const output = "HTTP/1.1 200 OK";
  for (const data of [
    { failed: true, output }, { output, exitCode: 1 }, { is_error: true, output },
    { output, stderr: "curl: (7) Failed to connect" }, { output: '{"sessionId":220}', exit_code: 0 },
    { session_id: 123, output }, { output: "Process running with session ID 200\nOutput:\n" },
    { output: '{"session_id":200,"output":""}' }, { output: "HTTP/1.1 404 Error" },
    { output: "HTTP/1.1 302 Found\nHTTP/1.1 200 OK" }, { output: "curl: (7) Failed to connect" },
    { output: "echo HTTP/1.1 200 OK" }, { output: "curl -sSf http://localhost:3000/" },
    { output: "http://localhost:3000", exit_code: 0 }, { output: '{"url":"http://localhost:3000"}', exit_code: 0 },
    { command: "echo curl http://localhost:3000", output },
    { output: '{"ok":true}' }, { output: "Not JSON", exit_code: 0 }, { exitCode: 0 }, {}
  ]) assert.equal(visitSucceeded({ ...data, failOnHttpError: true }), false, JSON.stringify(data));
});
