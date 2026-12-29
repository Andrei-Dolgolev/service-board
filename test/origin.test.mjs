import assert from 'node:assert/strict';
import {mkdirSync, mkdtempDisposableSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {codexOrigins, originLabel} from '../lib/origin.mjs';

function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),'board-origin-'));
  t.after(()=>tmp.remove());
  const home=join(tmp.path,'.codex'), root=join(home,'sessions');
  mkdirSync(root,{recursive:true});
  return {base:tmp.path,home,root,file:join(home,'state_5.sqlite')};
}

function create(file) {
  const db=new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,originator TEXT,source TEXT,title TEXT)");
    const put=db.prepare("INSERT INTO threads VALUES (?,?,?,'HIDDEN TITLE')");
    put.run('desktop','Codex Desktop','vscode');
    put.run('child','Codex Desktop','{"subagent":"HIDDEN SOURCE"}');
    put.run('tui','codex-tui','vscode');
    put.run('unknown',null,'vscode');
    put.run('exec',null,'exec');
    put.run('cli',null,'cli');
    put.run('unlisted','HIDDEN ORIGIN','vscode');
    put.run('bad / id','Codex Desktop','vscode');
  } finally {db.close();}
}

test('Origin labels accept known client metadata without echoing arbitrary headers',()=>{
  assert.equal(originLabel('Codex Desktop'),'Codex Desktop');
  for(const name of ['codex_cli_rs','codex-tui','codex_exec'])assert.equal(originLabel(name),'Codex CLI');
  assert.equal(originLabel('codex_vscode'),'Codex VS Code');
  for(const val of ['vscode','Codex Desktop plus','unknown',{},null,2])assert.equal(originLabel(val),'');
});

test('A mixed store is attributed per thread, including a CLI thread reporting vscode',async t=>{
  const {root,file}=fixture(t);
  create(file);
  const origins=await codexOrigins(root);
  assert.deepEqual(Object.fromEntries(origins),{
    desktop:'Codex Desktop',child:'Codex Desktop',tui:'Codex CLI',cli:'Codex CLI',exec:'Codex CLI'
  });
  assert.doesNotMatch(JSON.stringify([...origins]),/HIDDEN/);
});

test('An originator-only metadata projection can still identify the app',async t=>{
  const {root,file}=fixture(t);
  const db=new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,originator TEXT); INSERT INTO threads VALUES('old','Codex Desktop')");
  } finally {db.close();}
  assert.equal((await codexOrigins(root)).get('old'),'Codex Desktop');
});

test('Missing, corrupt or unrelated stores never block a scan or create a database',async t=>{
  const {base,root,file}=fixture(t);
  assert.equal((await codexOrigins(root)).size,0);
  writeFileSync(file,'not a database',{flag:'wx'});
  assert.equal((await codexOrigins(root)).size,0);
  const alien=join(base,'extra','sessions');
  mkdirSync(alien,{recursive:true});
  create(join(base,'extra','state_5.sqlite'));
  for (const path of [alien,'relative',null,'\\\\remote\\share\\.codex\\sessions'])
    assert.equal((await codexOrigins(path)).size,0);
});

test('A linked Codex home cannot introduce foreign thread metadata',async t=>{
  const {base,home,file}=fixture(t);
  create(file);
  const alias=join(base,'elsewhere','.codex');
  mkdirSync(join(base,'elsewhere'));
  try { symlinkSync(home,alias,process.platform==='win32'?'junction':'dir'); }
  catch(error) {if(error.code==='EPERM')return t.skip('Link creation is unavailable.');throw error;}
  assert.equal((await codexOrigins(join(alias,'sessions'))).size,0);
});
