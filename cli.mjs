#!/usr/bin/env node
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { build } from './build.mjs';

const root=import.meta.dirname;
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const dest=resolve(process.env.SERVICE_BOARD_INSTALL_DIR||join(
  process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'),'Programs','Service Board'));
const exe=join(dest,'Service Board.exe'), marker=join(dest,'installed.json');
const args=process.argv.slice(2);
const [action='open']=args;

function shortcut(){
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const code=[
    "$ErrorActionPreference='Stop'",
    "$folder=[Environment]::GetFolderPath('Programs')",
    "$link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $folder 'Service Board.lnk'))",
    "$link.TargetPath=$env:BOARD_BINARY",
    "$link.WorkingDirectory=Split-Path -LiteralPath $env:BOARD_BINARY",
    "$link.IconLocation=$env:BOARD_BINARY+',0'",
    "$link.Description='Find and launch local services'",
    "$link.Save()"
  ].join(';');
  execFileSync(shell,['-NoProfile','-NonInteractive','-Command',code],{
    windowsHide:true,env:{...process.env,BOARD_BINARY:exe}
  });
}

function installed(){return existsSync(marker)?JSON.parse(readFileSync(marker,'utf8')):{};}

function install(){
  if(installed().channel==='setup')throw Error('Use the Windows installer to update this copy of Service Board.');
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('Desktop installation requires Windows x64.');
  if(dest===root)throw Error('Use build.cmd to build directly in a source checkout.');
  mkdirSync(dest,{recursive:true});
  if(readdirSync(dest).some(f=>f!=='.local')&&(!existsSync(marker)||JSON.parse(readFileSync(marker,'utf8')).name!==pkg.name))
    throw Error('This location contains other files. Choose a new SERVICE_BOARD_INSTALL_DIR.');
  // Compile before replacing the previous installation. The .local directory
  // is never in the release manifest and survives package upgrades.
  if(!existsSync(marker))writeFileSync(marker,JSON.stringify({name:pkg.name}));
  build(root,dest);
  const runtime=pkg.files.filter(f=>!f.endsWith('.cs')&&!['cli.mjs','build.mjs','build.cmd','Board.xaml'].includes(f));
  for(const name of runtime){
    mkdirSync(dirname(join(dest,name)),{recursive:true});
    copyFileSync(join(root,name),join(dest,name));
  }
  if(!args.includes('--no-shortcut'))shortcut();
  writeFileSync(marker,JSON.stringify({name:pkg.name,version:pkg.version}));
  console.log('Installed Service Board in '+dest);
}

try{
  if(Number(process.versions.node.split('.')[0])<24)throw Error('Use Node.js 24 or newer.');
  if(action==='install'){
    install();
  }else if(action==='open'||action.startsWith('--')&&['--desktop','--cli','--running','--workflows','--datasets','--activity'].includes(action)){
    const current=installed();
    if(!existsSync(exe)||(current.version!==pkg.version&&current.channel!=='setup'))install();
    const child=spawn(exe,args.filter(a=>['--desktop','--cli','--running','--workflows','--datasets','--activity'].includes(a)),
      {cwd:dest,detached:true,stdio:'ignore'});
    child.on('error',e=>{console.error(e.message);process.exitCode=1;});
    child.unref();
  }else{
    if(['-h','help','--help'].includes(action)){
      console.log('service-board                 Open the Windows app (installs on first launch)');
      console.log('service-board install         Build or update the per-user app and Start menu shortcut');
    }
    process.env.SERVICE_BOARD_HOME ||= join(dest,'.local');
    await import('./board.mjs');
  }
}catch(e){
  console.error(e.message);
  if(['EBUSY','EPERM','EACCES'].includes(e.code))console.error('Close Service Board and run service-board install again.');
  process.exitCode=1;
}
