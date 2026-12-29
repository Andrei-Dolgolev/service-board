import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowInvocation,workflowStep} from '../lib/workflow-step.mjs';

const cwd='/home/demo/Project';
test('Versioned model names and literal fallback switches preserve exact spelling',()=>{
  assert.deepEqual(workflowInvocation('python3 render.py --model example-1.2-mini --fallback-after-timeout',cwd).args,
    ['--model','example-1.2-mini','--fallback-after-timeout']);
  for(const name of ['secret.2','secret.data','"some arbitrary text"'])
    assert.equal(workflowInvocation('python3 render.py --model '+name,cwd),undefined);
});
const windows='C:\\Projects\\Studio';
const runtime='C:\\Users\\demo\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe';
const scratch='C:/Users/demo/.codex/visualizations/2025/03/27/11111111-2222-4333-8444-555555555555/collect_pages.py';

test('Recover exact Python argv for WSL virtual environments, including positional actions and quoted flag values',()=>{
  const command='.venv-data/bin/python -u -B ./tools/report.py publish data/weekly.jsonl --phase=build --database /mnt/e/Reports/jobs.db --output="weekly/Report 1.html" --limit 13 --retry-errors';
  assert.deepEqual(workflowInvocation(command,cwd),{
    runtime:'.venv-data/bin/python',prefix:['-u','-B'],script:cwd+'/tools/report.py',directory:cwd,
    target:'./tools/report.py',args:['publish','data/weekly.jsonl','--phase=build','--database','/mnt/e/Reports/jobs.db','--output=weekly/Report 1.html','--limit','13','--retry-errors']
  });
  assert.deepEqual(workflowStep(command,cwd),{script:cwd+'/tools/report.py',location:cwd,outputs:[cwd+'/weekly/Report 1.html']});
  for(const exe of ['python','python3','python3.11','/usr/bin/python3','.venv/bin/python','./.venv-report/bin/python3']){
    const step=workflowInvocation(exe+' -IB tools/fetch.py --reconcile --mode brief --role reader',cwd);
    assert.equal(step.runtime,exe);
    assert.deepEqual(step.prefix,['-IB']);
    assert.deepEqual(step.args,['--reconcile','--mode','brief','--role','reader']);
  }
});

test('Windows invocation retains original interpreter, script token, working directory and argument boundaries',()=>{
  const command="& '"+runtime+"' -B '"+scratch+"' --refresh";
  assert.deepEqual(workflowInvocation(command,windows),{
    runtime,prefix:['-B'],script:scratch.replaceAll('/','\\'),target:scratch,directory:windows,args:['--refresh']
  });
  const node=workflowInvocation('"C:\\Program Files\\nodejs\\node.exe" --no-warnings "tools/chart report.cjs" --batch-size=5 --input "data/example 1.csv"',windows);
  assert.equal(node.script,windows+'\\tools\\chart report.cjs');
  assert.deepEqual(node.prefix,['--no-warnings']);
  assert.deepEqual(node.args,['--batch-size=5','--input','data/example 1.csv']);
  assert.deepEqual(workflowInvocation('node ./render.mjs',cwd).args,[]);
});

test('Unsupported runtimes and ambiguous shell syntax never produce a partial run',()=>{
  for (const command of [
    'py -3 report.py', 'python -3 report.py', 'uv run python report.py','./report.py','cmd /c report.cmd',
    'bash build.sh','pwsh -File report.ps1','other/bin/python report.py','../python report.py',
    'python -c report.py','python -m report.py','node --require preload.js report.mjs',
    'python report.py ""','python report.py \n','python report.py;x','python report.py | echo',
    'python report.py x\\ y','python report.py "$HOME"','python report.py "$(echo hi)"',
    'python report.py "*"','python report.py --mode=','python report.py --limit','python report.py --unknown x',
    'node work.js && node other.js','node work.js --mode=foo=bar','python ../../run.py',null,7
  ])assert.equal(workflowInvocation(command,cwd),undefined,String(command));
});

test('Reject unsafe or private argument data as a whole, leaving script metadata independently available',()=>{
  for (const input of [
    '--api-key sample','--mode sk-confidential','--mode=github_pat_demo','--token xyz','--key abc',
    '--role "free text"','--role','--role=alice@example.test','--role=auth',
    '--mode=secret','--mode Bearer','--mode=auth','--input /etc/passwd','--output ../../db.json',
    '--input /home/demo/.ssh/file.csv','--input /usr/local/data.txt','--input https://example.test/a.json',
    '--input /home/demo/script.sh','--input //server/share/file.txt','--input C:/Reports/data.json',
    '--language INTERNAL_ARG','--why "a private reason"','--query word','--prompt sample',
    '--mode "some free text"','--mode demo@example.test','--phase "one two"','--eval import',
    '--phase 1234567890123456','--mode abcdef0123456789abcdef0123456789'
  ])assert.equal(workflowInvocation('python report.py --phase run '+input,cwd),undefined,input);
  const command='python report.py --query "never keep this"';
  assert.deepEqual(workflowStep(command,cwd),{script:cwd+'/report.py',location:cwd,outputs:[]});
});
