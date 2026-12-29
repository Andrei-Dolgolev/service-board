import test from 'node:test';
import assert from 'node:assert/strict';
import { workflowStep, workflowOutput } from '../lib/workflow-step.mjs';

const cwd = 'D:\\Projects\\Report studio';
const session = '11111111-2222-4333-8444-555555555555';
const generated = 'C:/Users/demo/.codex/visualizations/2025/03/27/' + session;
const posix = '/home/demo/studio';

test('A generated script belongs to the project it ran in, without retaining its arguments or interpreter', () => {
  const runtime = 'C:\\Program Files\\WindowsApps\\Example.Runtime\\dependencies\\python\\python.exe';
  const command = "& '" + runtime + "' '" + generated + "/collect_pages.py' --reconcile --topic 'discard this'";
  assert.deepEqual(workflowStep(command, cwd), {
    script: generated.replaceAll('/', '\\') + '\\collect_pages.py', location: cwd, outputs: []
  });
  const output = generated + '/monthly/feed.xml';
  assert.equal(workflowOutput(output), output.replaceAll('/', '\\'));
  const linux = generated.replace('C:/Users', '/home');
  assert.deepEqual(workflowStep('/usr/bin/python3 -I -B ' + linux + '/finish.py', posix), {
    script: linux + '/finish.py', location: posix, outputs:[]
  });
});

test('Literal named file outputs are normalized and deduplicated independently of input arguments', () => {
  const input = "node 'tools/render report.mjs' input.json --note 'forget me' -o 'weekly/month 2.html' --rss=weekly/items.xml --output 'weekly/items.xml'";
  assert.deepEqual(workflowStep(input, posix), {
    script: posix + '/tools/render report.mjs', location: posix,
    outputs:[posix + '/weekly/month 2.html',posix + '/weekly/items.xml']
  });
  assert.deepEqual(workflowStep("pwsh -NoLogo -NoProfile -File .\\publish.ps1 -OutputPath 'exports\\report.xlsx'",cwd), {
    script: cwd + '\\publish.ps1', location: cwd, outputs:[cwd + '\\exports\\report.xlsx']
  });
  assert.deepEqual(workflowStep('py -3.12 -u exporter.py --out="preview 2.pdf"',cwd)?.outputs,[cwd + '\\preview 2.pdf']);
  for (const name of ['feed.rss','post.json','entries.atom','export.csv','notes.md','results/words.xml','results/Отчёт.docx']) {
    assert.equal(workflowOutput(name,posix),posix + '/' + name);
  }
});

test('Common local and WSL script invocations preserve the recorded cwd', () => {
  for (const [command,script] of [
    ['python3 ./stats.py','stats.py'],['uv run python tools/assemble.py','tools/assemble.py'],
    ['node --no-warnings tools/chart.cjs','tools/chart.cjs'],['node rotate.js','rotate.js'],
    ['./tools/build.sh','tools/build.sh'],['bash tools/translate.sh','tools/translate.sh']
  ]) {
    assert.deepEqual(workflowStep(command,posix),{script:posix+'/'+script,location:posix,outputs:[]},command);
  }
  for (const [command,script] of [
    ["& '.\\tools\\Export-Pack.ps1'",'tools\\Export-Pack.ps1'],['cmd.exe /c monthly.bat','monthly.bat'],
    ['.\\publish.cmd','publish.cmd'],["'D:\\Tools\\node.exe' .\\sales.mjs",'sales.mjs']
  ]) assert.equal(workflowStep(command,cwd)?.script,cwd+'\\'+script,command);
  const folder='\\\\wsl.localhost\\Ubuntu\\home\\demo\\reports';
  assert.equal(workflowStep('python3 tools/parse.py',folder)?.script,folder+'\\tools\\parse.py');
});

test('Absolute and relative artifact paths must be local and visibly safe', () => {
  for(const name of [
    '',null,12,'../outside.json','okay/../outside.html','x.json:meta','C:notes.md','NUL.xml','./con.pdf',
    'file:///home/demo/data.md','https://example.test/x.xml','\\\\host\\share\\todo.json','//host/share/file.md',
    'D:\\Windows\\source.json','C:\\Users\\demo\\AppData\\report.html','C:\\Users\\demo\\.ssh\\report.csv',
    '/etc/keys.xml','/home/demo/.config/a.xml','/home/demo/w/.codex/sessions/x.json',
    generated + '/.codex/note.html', generated + '/.git/settings.json', generated + '/../../notes.xml',
    generated.replace(session,'not-a-session')+'/report.xml',generated.replace('03','13')+'/archive.rss',
    'token.json','credentials.csv','apikey.xml','private/report.xml','auth_key.json','logs/exports.json',
    'README.md','activity.jsonl','package.json','launch.json','appsettings.Development.json','settings.xml',
    'npm-shrinkwrap.json','bundle.exe','sample.cmd','a.py','data.log','test-output.pdf','../../.env'
  ]) assert.equal(workflowOutput(name,cwd),'',String(name));
});

test('Reject shell programs, sensitive input, noise, dynamic commands and unrecognized hidden directories', () => {
  for (const command of [
    'git status','npm.cmd test','npx.cmd vite','npm run dev','node server.js','node dev-server.mjs',
    'python -m http.server','python pipeline.py --port 8080','python task.py --test','node --eval x.js',
    'python tests/run.py','python verify_data.py','node node_modules/pkg/run.js','python scheduler.py --token ignored',
    'python ../outside.py','node example.mjs --output ../outside.json','python .ssh/a.py','python /tmp/a.py',
    'python /home/other/app/script.py','python .codex/questions.py','python /home/demo/.codex/auth/data.py',
    'python task.py; open result.html','python task.py | tee log','python task.py && ls','node script.js\npwd',
    'python task.py > out.xml','python task.py $(env)','python task.py --output https://example.test/foo.md',
    "pwsh -Command '.\\run.ps1'","python 'unterminated.py","node 'tool.js'ignored",'python -c helper.py',
    'node ./.hidden.js','python ./-run.py','bash -c path.sh','\\\\host\\x\\python.exe download.py',
    'C:\\apps\\python.exe /home/demo/file.py',null,7,{},'', ' '.repeat(8193)
  ]) assert.equal(workflowStep(command,posix),undefined,String(command));
  for (const dir of ['/tmp/app','..','/home/demo','/etc','\\\\remote\\project','C:\\Windows','C:\\Users\\demo\\.codex\\config']) {
    assert.equal(workflowStep('python fetch.py',dir),undefined,dir);
  }
});
