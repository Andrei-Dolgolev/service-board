// Called from build.ps1 with the exact same Node binary we distribute.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from '../build.mjs';

const root=resolve(import.meta.dirname,'..');
const app=dirname(dirname(process.execPath));
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
if (readdirSync(app).join()!=='runtime'||readdirSync(join(app,'runtime')).sort().join()!=='LICENSE.txt,node.exe')
  throw Error('Expected a new staging folder containing only the runtime and its license.');
build(root,app,{bundled:true});

// Never copy the checkout or a user installation wholesale.
for(const file of pkg.files){
  if(!['skills/service-board/SKILL.md','skills/service-board/agents/openai.yaml'].includes(file) && !/^(?:lib\/[\w-]+\.(?:mjs|py)|board\.(?:mjs|cmd)|setup-(?:process-tools|funes)\.ps1|process-tools\.txt|LICENSE)$/.test(file))
    continue;
  const output=join(app,file);
  mkdirSync(dirname(output),{recursive:true});
  copyFileSync(join(root,file),output);
}
writeFileSync(join(app,'installed.json'), JSON.stringify({name:pkg.name,version:pkg.version,channel:'setup'}));
