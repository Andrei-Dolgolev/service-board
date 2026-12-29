// Read literals from successful tool calls only. No shell, expression evaluation,
// or reconstruction of commands. Only validated paths and their roles leave here.
import {datasetPath,fileKey} from './dataset-access.mjs';

const absolute=/^(?:[a-z]:[\\/]|\/|\\\\)/i;
const ext=String.raw`\.(?:csv|tsv|jsonl?|ndjson|sqlite3?|db|atom|rss|xml)`;
// Consume the entire quoted token, including invalid paths. This prevents a
// rejected path such as "hidden folder/file.csv" from yielding a shorter tail.
const candidate=new RegExp(String.raw`(?:(?<![^\s(=,;<>|&\[])|(?<=:)(?=["']))`+
  String.raw`(?:[rubf]{0,2}(["'])([^"'\r\n]{1,640}?${ext})\1|((?:[a-z]:[\\/])?[-\p{L}\p{N}._\\/+@]{1,640}${ext})(?=$|[\s"',;)\]|&<>]))`,'giu');

function commandDirectory(text,cwd){
  const moves=[...text.matchAll(/(?:^|[;(&|\n]|\s(?:-[lc]{1,3}|-command|\/c)\s+["']?)[ \t]*(?:cd|chdir|set-location|push-location|pushd|popd|pop-location)\b/gi)];
  if(!moves.length)return cwd;
  if(moves.length!==1)return '';
  const move=moves[0];
  if(move.index!==0&&!/^\s(?:-[lc]{1,3}|-command|\/c)\s+/i.test(move[0]))return '';
  if(/(?:popd|pop-location)$/i.test(move[0]))return '';
  const tail=text.slice(move.index+move[0].length);
  const match=/^[ \t]+(?:(?:-literalpath|-path|\/d|--)[ \t]+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"';&|]+))[ \t]*(?:&&|;|\r?\n)/i.exec(tail);
  if(!match)return '';
  const dir=match[1]||match[2]||match[3];
  if(absolute.test(dir))return dir;
  return cwd&&!/^[-~\\]/.test(dir)?cwd+'/'+dir:'';
}

function roleBefore(before,after){
  if(/\bopen\(\s*$/i.test(before))return /^\s*,\s*(?:mode\s*=\s*)?["'][wax]/i.test(after)?'output':'input';
  if(/(?:--(?:out(?:put)?|save|result|export|dest|csv|json|xml|rss|report)(?:[-_](?:path|file))?|-o|\b(?:out-file|set-content|add-content|export-csv)(?:\s+-(?:literal)?path)?|>|\b(?:writeFile(?:Sync)?|to_csv|to_json)\()\s*=?\s*$/i.test(before))return 'output';
  if(/(?:--(?:db|database)(?:[-_](?:path|file))?|\bsqlite3(?:\.exe|\.connect\()?|\bDatabase(?:Sync)?\()\s*=?\s*$/i.test(before))return 'database';
  if(/(?:--(?:input|source|data)(?:[-_](?:path|file))?|\b(?:read_csv|read_json|readFile(?:Sync)?)\(|\b(?:get-content|import-csv)(?:\s+-(?:literal)?path)?|<)\s*=?\s*$/i.test(before))return 'input';
  return 'reference';
}

function linkedPath(destination){
  let raw=destination.trim().replace(/#.*$/,'').replace(/:\d+(?::\d+)?$/,'');
  if(/^file:\/\/\//i.test(raw))raw=raw.slice(7);
  try{raw=decodeURIComponent(raw)}catch{return ''}
  if(/^\/[a-z]:\//i.test(raw))raw=raw.slice(1);
  return absolute.test(raw)?raw:'';
}

export function extractEvidence(text,cwd,kind='command'){
  if(typeof text!=='string'||text.length>256*1024)return [];
  const found=new Map();
  function add(raw,role,base=cwd){
    const path=datasetPath(raw,base);
    if(!path)return;
    const key=fileKey(path);
    if(!found.has(key)||found.get(key).role==='reference')found.set(key,{path,role});
  }
  if(kind==='patch'||(kind==='command'&&/^(?:\s*|[ \t]*apply_patch\s+<<[^\r\n]*\r?\n)\*\*\* Begin Patch/.test(text))){
    for(const m of text.matchAll(/^\*\*\* (?:Add File|Update File|Move to):[ \t]*([^\r\n]+)/gm))add(m[1].trim(),'edit');
  }else if(kind==='link'){
    for(const m of text.matchAll(/\]\((?:<([^<>\r\n]{1,2048})>|((?:[^()\r\n]|\([^()\r\n]*\))+))\)/g))add(linkedPath(m[1]||m[2]),'link','');
  }else if(kind==='command'){
    // Unwrap shell and inline language arguments, preserving nested literals.
    text=text.trim().replace(/'"'"'/g,"'").replace(/\\(["'])/g,'$1')
      .replace(/(\b(?:python[\d.]*|node|(?:ba|da|z)?sh|pwsh|powershell|cmd)(?:\.exe)?["']?(?:\s+-(?:noprofile|nologo|noninteractive|I|u))*\s+(?:-[lc]{1,3}|-command|\/c|-e|--eval)\s+)["']/gi,'$1 ');
    const base=commandDirectory(text,cwd);
    // SQLite accepts file: URIs. Extract a literal local path only. Never pass
    // the historical connection options or any network authority to SQLite.
    for(const m of text.matchAll(/\bsqlite3\.connect\(\s*(?:database\s*=\s*)?[ru]?(['"])file:([^'"\r\n?#]{1,640})(?:\?[^'"\r\n#]{1,256})?\1/gi)){
      let raw=m[2];
      try{raw=decodeURIComponent(raw);}catch{continue;}
      if(/^\/\/\/(?!\/)/.test(raw))raw=raw.slice(2);
      if(/^\/[a-z]:\//i.test(raw))raw=raw.slice(1);
      if(!/^[\\/]{2}/.test(raw)&&/\.(?:sqlite3?|db)$/i.test(raw))add(raw,'database',base);
    }
    for(const m of text.matchAll(candidate)){
      const raw=m[2]||m[3];
      const before=text.slice(Math.max(0,m.index-128),m.index);
      if(/(?:\/\/|[%{}?*])[^\s"'();]*$/.test(before))continue;
      add(raw,roleBefore(before,text.slice(m.index+m[0].length,m.index+m[0].length+48)),base);
    }
  }
  return [...found.values()];
}
