import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {inspectUbuntu,runUbuntu,ubuntuReplaySource} from '../lib/workflow-replay-ubuntu.mjs';

const directory='/home/demo/Project';
const step={directory,runtime:'.venv/bin/python',prefix:['-u'],args:['--kind','daily'],
  script:directory+'/tools/collect.py',target:'tools/collect.py'};
const pin={hash:'1'.repeat(64),interpreter:directory+'/.venv/bin/python',problem:''};

test('Ubuntu batches only path metadata and keeps relative targets, flags and arguments for a confirmed run',async()=>{
  const unusable={...step,prefix:['-c']};
  const inspect=await inspectUbuntu([step,unusable,step],async request=>{
    assert.deepEqual(Object.keys(request),['inspect']);
    assert.equal(request.inspect.length,2);
    assert.deepEqual(request.inspect[0],{runtime:step.runtime,directory,script:step.script});
    return [pin,{problem:'Missing file.'}];
  });
  assert.deepEqual(inspect[0],pin);
  assert.match(inspect[1].problem,/Unsupported/);
  assert.equal(inspect[2].problem,'Missing file.');
  const result=await runUbuntu({...step,...pin},{timeoutMs:8000,send:async request=>{
    assert.deepEqual(request,{step:{...step,hash:pin.hash,interpreter:pin.interpreter},timeoutMs:8000});
    return {ok:true,message:'Done.'};
  }});
  assert.equal(result.ok,true);
});

test('Ubuntu refuses invalid pins, switched files, shell commands and unsupported interpreter switches before execution',async()=>{
  let calls=0;
  const send=async()=>{calls++;return {ok:true,message:'Called'};};
  for(const change of [{hash:''},{interpreter:'python'},{target:'-m'},{target:'tools/other.py'},
    {target:'../Project/tools/collect.py'},{runtime:'bash'},{runtime:'../../bin/python'},
    {args:['--out','name\nvalue']},{prefix:['-m','http.server']},{script:directory+'/tools/collect.js'},
    {script:directory+'/credentials.py',target:'credentials.py'},
    {runtime:'node',script:directory+'/main.js',target:'main.js',prefix:['--eval']}]){
    assert.equal((await runUbuntu({...step,...pin,...change},{send})).ok,false);
  }
  assert.equal(calls,0);
  const [unavailable]=await inspectUbuntu([step],async()=>{throw Error('private data');});
  assert.match(unavailable.problem,/Ubuntu is unavailable/);
  assert.doesNotMatch(unavailable.problem,/private/);
});

const python=(process.platform==='win32'?
  [[join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe')],['py.exe','-3']]:
  [['python3']]).find(([exe,...args])=>spawnSync(exe,[...args,'-I','-B','-c','import hashlib'],{windowsHide:true,timeout:5000}).status===0);

test('Fixed bridge limits project roots, interpreter symlinks and hash checks before Popen',
  {skip:python?false:'Requires Python 3'},()=>{
    const [exe,...args]=python;
    const fixture=String.raw`
from unittest.mock import patch, Mock
home='/home/demo'
directory=Path(home)/'Project'
assert project(str(directory),home)==directory
assert project('/mnt/e/data/project',home)==Path('/mnt/e/data/project')
for path in ('/home/stranger/Project','/home/demo/.ssh/file','/home/demo/folder/../file','/mnt/c/Windows/project','/tmp/project'):
    try: project(path,home)
    except ValueError: continue
    raise AssertionError('unsafe path')
runtime='.venv-examples/bin/python'
def mode(p):
    return Mock(st_mode=stat.S_IFLNK if str(p).endswith('/python') else stat.S_IFREG)
with patch('__main__.parents'),patch('os.lstat',side_effect=mode),patch('os.access',return_value=True):
    for dest in ('/usr/bin/python3.12',home+'/.local/share/uv/python/cpython-3.13.3-linux-x86_64-gnu/bin/python3.13'):
        with patch('os.readlink',return_value=dest):
            assert interpreter(runtime,directory,home)==str(directory/runtime)
    with patch('os.readlink',return_value='/tmp/python3'):
        try: interpreter(runtime,directory,home)
        except ValueError: pass
        else: raise AssertionError('foreign interpreter')
with patch('os.lstat',return_value=Mock(st_mode=stat.S_IFLNK)):
    try: parents(directory/'script.py')
    except ValueError: pass
    else: raise AssertionError('parent symlink')
with patch('__main__.inspect',return_value=dict(problem='',hash='changed',interpreter='python3')),patch('subprocess.Popen') as popen:
    assert not execute(dict(hash='original',interpreter='python3'),home,1)['ok']
    popen.assert_not_called()
`;
    execFileSync(exe,[...args,'-I','-B','-c',ubuntuReplaySource+fixture],{windowsHide:true,timeout:10000});
  });

// Explicit opt-in only. This test never executes a real workflow. The sample
// has no external dependencies and runs from a disposable mounted directory.
test('Running Ubuntu checks a synthetic Python entry in WSL and rejects stale pins',
  {skip:process.env.SERVICE_BOARD_WSL_REPLAY_TEST==='1'?false:'Optional Windows + running Ubuntu integration'},async t=>{
    const tmp=mkdtempDisposableSync(join(import.meta.dirname,'Example workflow '));
    t.after(()=>tmp.remove());
    const dir=tmp.path.replaceAll('\\','/').replace(/^([a-z]):/i,(_,d)=>'/mnt/'+d.toLowerCase());
    const file=join(tmp.path,'example.py');
    writeFileSync(file,[
      'import sys',
      'assert sys.argv==["./example.py","hello world","two"]',
      'print("not part of the result")',
      'print("SERVICE_BOARD_RESULT Example done")'
    ].join('\n'));
    const input={directory:dir,script:dir+'/example.py',target:'./example.py',prefix:['-B'],runtime:'python3',args:['hello world','two']};
    const [binding]=await inspectUbuntu([input]);
    assert.equal(binding.problem,'');
    const approved={...input,...binding};
    assert.deepEqual(await runUbuntu(approved),{ok:true,message:'Example done'});
    writeFileSync(file,'raise RuntimeError("changed")');
    assert.match((await runUbuntu(approved)).message,/changed/);
  });
