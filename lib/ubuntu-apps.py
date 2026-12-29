"""Local WSL helper. Accept one JSON request on stdin, never a shell command."""
import hashlib
import json
import os
from pathlib import Path
import re
import select
import signal
import subprocess
import sys
import time


HOME = Path.home()
CHANGED = 'The Ubuntu worker changed or has additional listeners. Nothing was stopped.'


def runtimes():
    versions = HOME / '.nvm/versions/node'
    candidates = []
    for path in versions.glob('v*/bin/node'):
        version = re.fullmatch(r'v(\d+)\.(\d+)\.(\d+)', path.parents[1].name)
        if version and path.resolve() == path:
            major, minor, patch = map(int, version.groups())
            candidates.append(((major % 2 == 0, major, minor, patch), path))
    for _, path in sorted(candidates, reverse=True):
        yield path
    for path in (Path('/usr/bin/node'), Path('/usr/local/bin/node')):
        if path.is_file():
            yield path.resolve()


def node():
    for path in runtimes():
        try:
            result = subprocess.run([path, '--version'], env={'PATH': '/usr/bin:/bin'},
                                    capture_output=True, timeout=1, check=True)
            version = re.fullmatch(rb'v(\d+)\.(\d+)\.(\d+)\s*', result.stdout)
            if version:
                major, minor, _ = map(int, version.groups())
                if (major == 20 and minor >= 19) or (major, minor) >= (22, 12):
                    return path
        except (OSError, subprocess.SubprocessError):
            continue
    raise ValueError('Install Node.js 22.12+ in Ubuntu using nvm or the system package manager.')


def arguments(folder, port):
    if not folder.is_dir() or folder.resolve() != folder:
        raise ValueError('The Ubuntu project directory is missing or linked.')
    package = folder / 'package.json'
    if package.resolve() != package or not package.is_file() or package.stat().st_size > 1048576:
        raise ValueError('The Ubuntu Vite package manifest is missing or invalid.')
    manifest = json.loads(package.read_bytes())
    if manifest.get('scripts', {}).get('dev') != 'vite':
        raise ValueError('Only a direct Vite development script is supported.')
    for root in (folder, folder.parent):
        entry = root / 'node_modules/vite/bin/vite.js'
        if entry.is_file() and entry.resolve() == entry:
            return [str(entry), '--host', '127.0.0.1', '--port', str(port), '--strictPort']
    raise ValueError('Vite is missing. Install the project dependencies in Ubuntu first.')


def listeners():
    result = {}
    for path in ('/proc/net/tcp', '/proc/net/tcp6'):
        if not os.path.exists(path):
            continue
        with open(path) as table:
            for line in table:
                row = line.split()
                if len(row) >= 10 and row[3] == '0A':
                    address, port = row[1].split(':')
                    result.setdefault(int(port, 16), []).append((address, row[9]))
    return result


def fds(root):
    for fd in (root / 'fd').iterdir():
        try:
            yield os.readlink(fd)
        except FileNotFoundError:
            continue


def owner(inode):
    socket = 'socket:[' + inode + ']'
    result = []
    for root in Path('/proc').iterdir():
        if not root.name.isdigit():
            continue
        try:
            if root.stat().st_uid == os.getuid() and socket in fds(root):
                result.append(int(root.name))
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue
    return result[0] if len(result) == 1 else 0


def birth(root):
    return (root / 'stat').read_text().rsplit(')', 1)[1].split()[19]


def inspect(folder, port):
    table = listeners()
    matches = table.get(port, [])
    if not matches:
        return {}
    busy = {'busy': True}
    if len(matches) != 1 or matches[0][0] != '0100007F':
        return busy
    inode = matches[0][1]
    pid = owner(inode)
    if pid <= 1:
        return busy
    root = Path('/proc') / str(pid)
    try:
        started = birth(root)
        uids = next(line.split()[1:] for line in (root / 'status').read_text().splitlines() if line.startswith('Uid:'))
        if uids != [str(os.getuid())] * 4 or os.readlink(root / 'cwd') != str(folder):
            return busy
        # Verify the executable independently of the displayed arguments.
        exe = os.readlink(root / 'exe')
        if Path(exe) not in runtimes():
            return busy
        with (root / 'cmdline').open('rb') as f:
            raw = f.read(16385)
        if len(raw) > 16384 or not raw.endswith(b'\0'):
            return busy
        argv = raw[:-1].decode().split('\0')
        args = arguments(folder, port)
        if argv[0] not in ('node', exe):
            return busy
        if argv[1:] != args:
            # npm may point to the workspace's .bin symlink. Verify its
            # target and the exact options before offering external control.
            if len(argv) < 2 or not Path(argv[1]).is_absolute():
                return busy
            if Path(argv[1]).resolve() != Path(args[0]) or argv[2:] not in (
                    [], ['--port', str(port)], args[1:], args[1:-1]):
                return busy
        descriptors = set(fds(root))
        listening = {'socket:[' + i + ']' for values in listeners().values() for _, i in values}
        if descriptors & listening != {'socket:[' + inode + ']'} or birth(root) != started:
            return busy
        marker = next((fd for fd in descriptors if re.fullmatch(r'/memfd:service-board-node-[0-9a-f]{32} \(deleted\)', fd)), '')
        boot = Path('/proc/sys/kernel/random/boot_id').read_text()
        fields = [boot, pid, started, str(folder), port, inode, exe, argv, marker]
        proof = hashlib.sha256(json.dumps(fields).encode()).hexdigest()
        return {'pid': pid, 'proof': proof, 'owned': bool(marker)}
    except (OSError, ValueError, UnicodeError, StopIteration):
        return busy


def start(folder, port, command):
    if port in listeners():
        raise ValueError('The Ubuntu port is already in use. No worker was started.')
    env = {'HOME': str(HOME), 'PATH': str(command[0].parent) + ':/usr/local/bin:/usr/bin:/bin',
           'LANG': 'C.UTF-8', 'PORT': str(port)}
    marker = os.memfd_create('service-board-node-' + os.urandom(16).hex())
    try:
        child = subprocess.Popen(command, cwd=folder, env=env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 pass_fds=(marker,), start_new_session=True)
    finally:
        os.close(marker)
    ready = False
    try:
        until = time.monotonic() + 8
        while time.monotonic() < until and child.poll() is None:
            state = inspect(folder, port)
            if state.get('pid') == child.pid and state.get('owned'):
                ready = True
                return state
            time.sleep(.15)
        raise ValueError('Ubuntu Node failed to start on loopback. Check project dependencies, configuration and port.')
    finally:
        if not ready and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=1)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def stop(folder, port, pid, proof):
    if pid <= 1 or not re.fullmatch('[a-f0-9]{64}', proof):
        raise ValueError(CHANGED)
    try:
        handle = os.pidfd_open(pid)
    except OSError:
        raise ValueError(CHANGED)
    try:
        live = inspect(folder, port)
        if live.get('pid') != pid or live.get('proof') != proof:
            raise ValueError(CHANGED)
        signal.pidfd_send_signal(handle, signal.SIGTERM)
        poll = select.poll()
        poll.register(handle, select.POLLIN)
        if not poll.poll(3500):
            raise ValueError('The Ubuntu worker has not confirmed shutdown. Refresh its status.')
    finally:
        os.close(handle)


def execute(request):
    folder, port = Path(request['folder']), request['port']
    action = request['action']
    if (HOME not in folder.parents or '..' in folder.parts or os.getuid() == 0 or
            not isinstance(port, int) or not 1024 <= port <= 65535):
        raise ValueError('Expected an Ubuntu project inside the current user’s home folder and an unprivileged port.')
    if action == 'inspect':
        return inspect(folder, port)
    if action not in ('stop', 'start', 'restart', 'validate'):
        raise ValueError('Unknown Ubuntu app action.')
    if not hasattr(os, 'memfd_create') or not hasattr(os, 'pidfd_open') or not hasattr(signal, 'pidfd_send_signal'):
        raise ValueError('Update Ubuntu Python and WSL for verified process control.')
    if action != 'stop':
        command = [node()] + arguments(folder, port)
    if action in ('stop', 'restart'):
        stop(folder, port, request['pid'], request['proof'])
    if action in ('start', 'restart'):
        try:
            return start(folder, port, command)
        except (OSError, ValueError) as exc:
            if action == 'restart':
                raise ValueError('The original worker stopped. Restart failed. ' + str(exc))
            raise
    return {}


if __name__ == '__main__':
    try:
        print(json.dumps(execute(json.load(sys.stdin))))
    except ValueError as exc:
        print(json.dumps({'error': str(exc)}))
    except (AttributeError, OSError, TypeError, KeyError):
        print(json.dumps({'error': 'Unable to verify the Ubuntu project, process or dependencies.'}))
