"""Run in Ubuntu with /usr/bin/python3 -I -B test/ubuntu-lifecycle.py.

Exercise the actual fixed Python helpers in Ubuntu.cs. Use an isolated HOME,
an OS-selected loopback port and disposable workers. No board index required.
"""
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time


PYTHON = "/usr/bin/python3"
SOURCE = (Path(__file__).resolve().parents[1] / "Ubuntu.cs").read_text(encoding="utf-8")


def body(name):
    """Extract the verbatim literal appended to each shared script fragment."""
    prefix = "const string " + name + "="
    return SOURCE.split(prefix, 1)[1].split('@"', 1)[1].split('";', 1)[0].replace('""', '"')


COMMON = body("ProcessChecks")
CHECKS = COMMON + body("ListenerChecks")
INSPECT = CHECKS + body("InspectSockets")
EXTERNAL = CHECKS + body("ExternalStop")

# Accept no requests. The transient child intentionally shares the socket
# until the test releases it, to verify the single-owner rule.
SHARED_LISTENER = """
import os, signal, socket, sys, time
from pathlib import Path
signal.alarm(25)
sock = socket.socket()
sock.bind(('127.0.0.1', int(sys.argv[1])))
def share(*_):
    child = os.fork()
    if child == 0:
        signal.alarm(8)
        Path('shared').touch()
        while not Path('release').exists():
            time.sleep(.025)
        os._exit(0)
    os.waitpid(child, 0)
    Path('single').touch()
signal.signal(signal.SIGUSR1, share)
sock.listen(1)
while True:
    time.sleep(.025)
    if not Path('extra').exists():
        continue
    version=Path('extra').read_text()
    ipv6=version=='6'
    with socket.socket(socket.AF_INET6 if ipv6 else socket.AF_INET) as extra:
        extra.bind(('::1' if ipv6 else '127.0.0.1',0))
        extra.listen(1)
        Path('listening').touch()
        while Path('extra').exists():
            time.sleep(.025)
    Path('listening').unlink()
"""


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def wait_for(predicate, message):
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(.05)
    raise AssertionError(message)


def exercise(home):
    folder = home / "demo"
    folder.mkdir()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {"HOME": str(home), "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
    static = [port, "files", str(folder), "test/static"]

    def run(program, data):
        result = subprocess.run(
            [PYTHON, "-I", "-S", "-c", program], cwd=home, env=env,
            input=json.dumps(data), text=True, capture_output=True, timeout=13, check=True,
        )
        return result.stdout.strip()

    def inspect(*rows):
        return json.loads(run(INSPECT, rows))

    def stop(row, process, proof):
        # A caller cannot supply a PID from the user's saved board or system.
        check(process.poll() is None, "fixture worker already exited")
        return run(EXTERNAL, dict(pid=process.pid, proof=proof, row=row))

    def reject_extra_listener(row, refuse_stop):
        # Only the main port appears in this service card. A second listener
        # must block control even on the opposite address family.
        versions=["4"]
        if socket.has_ipv6:
            try:
                with socket.socket(socket.AF_INET6) as test:
                    test.bind(("::1",0))
                versions.append("6")
            except OSError:
                pass
        trigger=folder / "extra"
        marker=folder / "listening"
        original=inspect(row)[0]
        for version in versions:
            staging=folder / "extra.tmp"
            staging.write_text(version)
            staging.rename(trigger)
            try:
                wait_for(marker.exists,"additional listener failed to start")
                check(inspect(row)[0]==original[:3]+[""],"multi-listener process remained controllable")
                check(refuse_stop(),"stop accepted a previously unregistered listener")
            finally:
                trigger.unlink()
                wait_for(lambda: not marker.exists(),"additional listener failed to close")
            check(inspect(row)[0]==original,"expected listener did not recover")
        print("Read-only with an extra listener on",", ".join("IPv"+v for v in versions))

    # Use a fixture module with the same argv for the shared-socket case,
    # then the standard library for two independent same-port launches.
    previous = None
    for shared in (True, False, False):
        row = static
        args = [PYTHON, "-m", "http.server", str(port), "--bind", "127.0.0.1"]
        if shared:
            module = home / "fixture" / "http"
            module.mkdir(parents=True)
            (module / "__init__.py").write_text("")
            (module / "server.py").write_text(SHARED_LISTENER, encoding="utf-8")
            env["PYTHONPATH"] = str(module.parent)
        else:
            env.pop("PYTHONPATH", None)
        proc = subprocess.Popen(args, cwd=folder, env=env, start_new_session=True,
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            def proof_for_child():
                check(proc.poll() is None, "fixture failed to bind")
                found = inspect(row)
                return found[0][3] if found and found[0][:3] == [port, proc.pid, 0] else None

            proof = wait_for(proof_for_child, "could not verify throwaway process")
            check(inspect(row, row)[0][2:] == [-1, ""], "ambiguous cards accepted")
            wrong = row.copy()
            wrong[2] = str(folder / "absent")
            check(stop(wrong, proc, proof) == "refused", "changed folder accepted")
            check(stop(row, proc, "0" * 64) == "refused", "forged fingerprint accepted")
            if previous:
                check(stop(row, proc, previous) == "refused", "old fingerprint accepted for replacement")
            if shared:
                reject_extra_listener(row, lambda: stop(row,proc,proof)=="refused")
                proc.send_signal(signal.SIGUSR1)
                wait_for((folder / "shared").exists, "could not share fixture socket")
                try:
                    check(not inspect(row)[0][3], "shared listener got a fingerprint")
                    check(stop(row, proc, proof) == "refused", "shared listener accepted")
                finally:
                    (folder / "release").touch()
                wait_for((folder / "single").exists, "shared socket was not released")
            check(stop(row, proc, proof) == "stopped", "verified external test worker was not stopped")
            proc.wait(timeout=2)
            check(not inspect(row), "external listener remained")
            previous = proof
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=2)
    print("External static workers, ambiguity, socket sharing, stale proof and stop checks passed.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="service-board-test-", dir="/tmp") as work:
        exercise(Path(work))
