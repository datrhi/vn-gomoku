import { mkdir,cp,readFile,writeFile,rm,readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname,resolve,join,relative } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const {version:baseVersion}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
let appVersion=baseVersion;
if(process.env.GITHUB_ACTIONS==='true'){
  const {GITHUB_RUN_NUMBER:n,GITHUB_RUN_ATTEMPT:a}=process.env;
  if(!/^[1-9][0-9]*$/.test(n||'')||!/^[1-9][0-9]*$/.test(a||''))throw Error('Invalid build version');
  appVersion+=`+build.${n}.${a}`;
} else {
  try { const commit=execFileSync('git',['rev-parse','--short=12','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    if (/^[a-f0-9]{12}$/.test(commit)) appVersion+=`+git.${commit}`;
  } catch { /* Source archives without Git keep their package version. */ }
}
await readFile(join(root,'app/wasm/gomoku_engine_bg.wasm')); // Fail early if the engine was not built.
const dist=join(root,'dist');await rm(dist,{recursive:true,force:true});
await cp(join(root,'app'),dist,{recursive:true});
await cp(join(root,'LICENSE'),join(dist,'LICENSE.txt'));
await cp(join(root,'engine/LICENSE'),join(dist,'engine-license.txt'));
await writeFile(join(dist,'credits.txt'),'VN Gomoku by Hiếu Đặng.\nPWA foundation: datrhi/spider-solitaire (MIT), derived from btahir/stillplay (MIT).\nRust engine adapted from tombelieber/gomoku (MIT); modified rules and bounded search.\nhttps://github.com/datrhi/vn-gomoku\nhttps://github.com/tombelieber/gomoku\n');
const origin=new URL(process.env.APP_ORIGIN||'https://caro.hieuintech.com');
if(origin.protocol!=='https:')throw Error('APP_ORIGIN must use HTTPS');
const icon=(await readFile(join(root,'app/icon-512.png'))).toString('base64');
await writeFile(join(dist,'vn-gomoku.mobileconfig'),`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>PayloadType</key><string>Configuration</string><key>PayloadVersion</key><integer>1</integer><key>PayloadIdentifier</key><string>com.hieuintech.caro.webclip-profile</string><key>PayloadUUID</key><string>34D8D27E-750B-4B3B-9393-B4ED9E6EC36D</string><key>PayloadDisplayName</key><string>Cờ Caro Việt Nam</string><key>PayloadOrganization</key><string>Hiếu Đặng</string><key>PayloadContent</key><array><dict><key>PayloadType</key><string>com.apple.webClip.managed</string><key>PayloadVersion</key><integer>1</integer><key>PayloadIdentifier</key><string>com.hieuintech.caro.webclip</string><key>PayloadUUID</key><string>1F21C9E8-61DD-4C10-965F-91AE13212E3F</string><key>PayloadDisplayName</key><string>Cờ Caro Việt Nam</string><key>Label</key><string>Cờ Caro</string><key>URL</key><string>${origin.origin}/</string><key>Icon</key><data>${icon}</data><key>FullScreen</key><true/><key>Precomposed</key><true/><key>IsRemovable</key><true/><key>IgnoreManifestScope</key><false/></dict></array></dict></plist>`);
const index=join(dist,'index.html');await writeFile(index,(await readFile(index,'utf8')).replaceAll('<!-- app-version -->',`v${appVersion}`));
async function walk(dir){const files=[];for(const i of await readdir(dir,{withFileTypes:true})){const p=join(dir,i.name);files.push(...(i.isDirectory()?await walk(p):[p]));}return files;}
const paths=(await walk(dist)).map(p=>'/'+relative(dist,p).replaceAll('\\','/')).filter(p=>p!=='/_headers').sort();
const hash=createHash('sha256');for(const p of paths)hash.update(p).update(await readFile(join(dist,p)));
const build=hash.digest('hex').slice(0,12),prefix=`/builds/${build}`,versionDir=join(dist,prefix);
await mkdir(versionDir,{recursive:true});
const runtime=paths.filter(p=>!['/service-worker.js','/index.html','/vn-gomoku.mobileconfig'].includes(p));
for(const p of runtime){await mkdir(dirname(join(versionDir,p)),{recursive:true});await cp(join(dist,p),join(versionDir,p));if(p==='/manifest.webmanifest'){const m=JSON.parse(await readFile(join(versionDir,p),'utf8'));for(const icon of m.icons)icon.src=prefix+icon.src;await writeFile(join(versionDir,p),JSON.stringify(m));}}
let html=(await readFile(index,'utf8')).replace('</head>',`<meta name="gomoku-build" content="${build}"><meta name="gomoku-version" content="${appVersion}"></head>`)
.replace(/(href|src)="(\/[^"#]+)"/g,(_,attr,url)=>`${attr}="${url!=='/manifest.webmanifest'&&runtime.includes(url)?prefix+url:url}"`);
await writeFile(index,html);await writeFile(join(versionDir,'index.html'),html);
const precache=[];for(const p of [...runtime,'/index.html'])precache.push([p==='/index.html'?prefix+'/':prefix+p,createHash('sha256').update(await readFile(join(versionDir,p))).digest('hex')]);
const source=await readFile(join(root,'app/service-worker.js'),'utf8');
await writeFile(join(dist,'sw.js'),source.replace("'__BUILD__'",JSON.stringify(build)).replace("'__VERSION__'",JSON.stringify(appVersion)).replace('__FILES__',JSON.stringify(precache)));
await rm(join(dist,'service-worker.js'));await writeFile(join(dist,'version.json'),JSON.stringify({build,version:appVersion}));
console.log(`Built VN Gomoku v${appVersion}: ${precache.length} verified offline resources, build ${build}.`);
