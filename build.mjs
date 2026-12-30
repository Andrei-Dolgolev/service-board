// Build the Windows shell with the compiler included with .NET Framework.
// No npm dependencies, custom fonts, external icons or online build steps.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const sources = [
  'Board.cs','Activity.cs','DailyActivity.cs','ActivityFeed.cs','Rediscover.cs','ActivitySessions.cs','ActivityNavigation.cs','Dialogs.cs','Shell.cs','LibrarySearch.cs','Onboarding.cs','Datasets.cs','RelatedDatasets.cs','DatasetExplorer.cs','Runtime.cs','Ubuntu.cs',
  'Coverage.cs','LiveBoard.cs','WindowsFolder.cs','WindowsIdentity.cs',
  'Launchers.cs','Compose.cs','UbuntuApps.cs'
];

// Same three layers as the WPF mark. Generate native 32-bit images for
// taskbar, Start, Explorer and high-DPI displays, with an AND mask per size.
function frame(n) {
  const stride = 4*Math.ceil(n/32);
  const bytes = 40+4*n*n;
  const data = Buffer.alloc(bytes+stride*n);
  data.writeUInt32LE(40);
  data.writeUInt32LE(n,4);
  data.writeUInt32LE(2*n,8);
  data.writeUInt16LE(1,12);
  data.writeUInt16LE(32,14);
  data.writeUInt32LE(4*n*n,20);
  const layers = [[10,0x61cd9a],[15.5,0x269978],[21,0x0c5f4a]];
  for(let y=0;y<n;y++) for(let x=0;x<n;x++){
    let alpha=0,r=0,g=0,b=0;
    for(let i=0;i<4;i++) for(let j=0;j<4;j++){
      const u=Math.abs((x+(i+.5)/4)*32/n-16)/15;
      const v=(y+(j+.5)/4)*32/n;
      for(const [center,color] of layers){
        if(u+Math.abs(v-center)/8>1)continue;
        r+=color>>16;g+=(color>>8)&255;b+=color&255;alpha++;break;
      }
    }
    const row=n-y-1;
    if(alpha){
      let pos=40+4*(row*n+x);
      for(const value of [b/alpha,g/alpha,r/alpha,255*alpha/16])data[pos++]=Math.round(value);
    }else data[bytes+row*stride+(x>>3)]|=128>>(x%8);
  }
  return data;
}
export function icon(){
  const sizes=[16,20,24,32,40,48,64,96,128,256];
  const header=Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  const frames=sizes.map((size,index)=>{
    const start=6+index*16, data=frame(size);
    header[start]=header[start+1]=size%256;
    header.writeUInt16LE(1,start+4);
    header.writeUInt16LE(32,start+6);
    header.writeUInt32LE(data.length,start+8);
    header.writeUInt32LE(offset,start+12);
    offset+=data.length;
    return data;
  });
  return Buffer.concat([header,...frames]);
}

export function build(root=import.meta.dirname,dest=root,{bundled=false}={}){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('The desktop app requires x64 Windows and x64 Node.js.');
  const fx=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319');
  const compiler=join(fx,'csc.exe');
  if(!existsSync(compiler))throw Error('Enable .NET Framework 4.8 before building the desktop app.');
  const refs=['WPF/PresentationFramework','WPF/PresentationCore','WPF/WindowsBase','System.Xaml',
    'System.Web.Extensions','System.Security','System.Management','System.Windows.Forms'];
  const mark=join(dest,'service-board.ico');
  writeFileSync(mark,icon());
  execFileSync(compiler,[
    '/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
    ...(bundled?['/define:BUNDLED_NODE']:[]),
    '/win32icon:'+mark,'/resource:Board.xaml,Board.xaml','/out:'+join(dest,'Service Board.exe'),
    ...refs.map(name=>'/r:'+join(fx,name+'.dll')),...sources
  ],{cwd:root,windowsHide:true,stdio:'inherit'});
  if(!bundled)writeFileSync(join(dest,'node.path'),process.execPath);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)build();
