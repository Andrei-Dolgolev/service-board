import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sources,icon } from '../build.mjs';

const root=join(import.meta.dirname,'..');
const files=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).files;

test('package is an explicit, source-only list with every build input',()=>{
  for(const name of [...sources,'lib/ubuntu-apps.py','Board.xaml','build.mjs','cli.mjs','board.mjs'])
    assert.ok(files.includes(name),name);
  for(const name of files){
    if(!["skills/service-board/SKILL.md","skills/service-board/agents/openai.yaml"].includes(name))assert.match(name,/^(?:lib\/)?[\w-]+(?:\.[\w-]+)?$/);
    assert.doesNotMatch(name,/(starter|\.local|node\.path|\.(ico|exe|sqlite|log|env|db|bin)$)/i);
    assert.ok(existsSync(join(root,name)),name);
  }
});

test('native icon contains taskbar, Start and high-DPI sizes and alpha',()=>{
  const data=icon();
  const sizes=[];
  assert.equal(data.readUInt16LE(2),1);
  for(let i=0;i<data.readUInt16LE(4);i++){
    const start=6+i*16,size=data[start]||256,offset=data.readUInt32LE(start+12);
    sizes.push(size);
    assert.equal(data.readUInt32LE(offset+4),size);
    assert.equal(data.readUInt32LE(offset+8),2*size);
    assert.equal(data.readUInt16LE(offset+14),32);
    assert.equal(data[offset+43],0);
    assert.equal(data[offset+43+4*(size*size/2+size/2)],255);
  }
  for(const n of [16,20,24,32,48,256])assert.ok(sizes.includes(n));
});

test('portable CLI starts empty without a seed or connected sources',()=>{
  const dir=mkdtempSync(join(tmpdir(),'board-cli-'));
  const env={...process.env,SERVICE_BOARD_INSTALL_DIR:dir,SERVICE_BOARD_HOME:''};
  try{
    const out=execFileSync(process.execPath,['--no-warnings',join(root,'cli.mjs'),'status','--all','--json'],{encoding:'utf8',env});
    const result=JSON.parse(out);
    assert.deepEqual(result.services,[]);
    assert.deepEqual(result.sources,[]);
    assert.ok(existsSync(join(dir,'.local')));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
