"""Disposable loopback smoke test. Run in Ubuntu with python3 -I -B."""
import json
import os
from pathlib import Path
import runpy
import socket
import tempfile


helper = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'lib/ubuntu-apps.py'))
execute = helper['execute']


def refuse(request):
    try:
        execute(request)
    except ValueError:
        return
    raise AssertionError('Expected request to be refused')


def check(folder):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    request = dict(folder=str(folder), port=port)
    live = execute(dict(request, action='start'))
    try:
        assert live['owned'] and live == execute(dict(request, action='inspect'))
        assert helper['listeners']()[port][0][0] == '0100007F'
        with socket.create_connection(('127.0.0.1', port), 2):
            pass
        refuse(dict(request, action='start'))
        refuse(dict(request, action='stop', pid=live['pid'], proof='0' * 64))
        refuse(dict(request, action='stop', pid=live['pid'], proof=live['proof'], folder=str(folder.parent)))
        first = live
        live = execute(dict(request, action='restart', pid=first['pid'], proof=first['proof']))
        assert live['owned'] and first['proof'] != live['proof']
        refuse(dict(request, action='stop', pid=first['pid'], proof=first['proof']))
        assert live == execute(dict(request, action='inspect'))
    finally:
        execute(dict(request, action='stop', pid=live['pid'], proof=live['proof']))
    assert execute(dict(request, action='inspect')) == {}
    print('Passed loopback launch, conflict, identity, restart and stop for Vite')


with tempfile.TemporaryDirectory(prefix='board-node-', dir=Path.home()) as tmp:
    project = Path(tmp)
    client = project / 'client'
    client.mkdir()
    package = client / 'package.json'
    package.write_text(json.dumps({'scripts': {'dev': 'vite && another-script'}}))
    refuse(dict(folder=str(client), action='validate', port=5173))
    package.write_text(json.dumps({'scripts': {'dev': 'vite'}}))
    vite = project / 'node_modules/vite/bin/vite.js'
    vite.parent.mkdir(parents=True)
    if os.getenv('SERVICE_BOARD_TEST_VITE'):
        # Optional integration with an installed Vite CLI, using only this
        # isolated fixture as the project. Its config defaults to a public bind.
        vite.write_text('import(' + json.dumps(Path(os.environ['SERVICE_BOARD_TEST_VITE']).as_uri()) + ');')
        (client / 'vite.config.mjs').write_text('export default {server:{host:true}};')
        (client / 'index.html').write_text('<title>Temporary preview</title>')
    else:
        vite.write_text("require('node:net').createServer().listen(Number(process.argv[5]), process.argv[3]);")
    check(client)
