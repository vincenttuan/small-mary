import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url), checking = process.argv.includes('--check');
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const files = ['index.html','player.html','monitor.html'];
for (const directory of ['js','css']) for (const file of (await readdir(new URL(directory+'/',root))).sort()) {
  if (/\.(js|css)$/.test(file)) files.push(directory+'/'+file);
}
const localAsset = /((?:\.{1,2}\/)[^\s'"`?<>]+\.(?:js|css|png|jpg|jpeg|svg|mp3))(?=[?'"`\s)]|$)(?:\?v=[^\s'"`<>)]*)?/g;
const normalized = new Map();
for (const path of files) {
  let source = (await readFile(new URL(path,root),'utf8')).replace(/\r\n/g,'\n');
  source = source.replace(localAsset, '$1?v=BUILD');
  if (path.endsWith('.html')) source = source.replace(/(<meta name="app-build" content=")[^"]*(")/, '$1BUILD$2').replace(/v\d+\.\d+\.\d+/g,'v'+pkg.version);
  normalized.set(path, source);
}
const hash=createHash('sha256'); hash.update(pkg.version);
for (const [path,source] of normalized) hash.update(path+'\0'+source+'\0');
async function hashAssets(directory) {
  for (const entry of (await readdir(new URL(directory+'/',root),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    const path=directory+'/'+entry.name;
    if (entry.isDirectory()) await hashAssets(path);
    else hash.update(path+'\0').update(await readFile(new URL(path,root)));
  }
}
await hashAssets('assets');
const build=hash.digest('hex').slice(0,16);
const stale=[];
for (const [path,source] of normalized) {
  const output=source.replace(/\?v=BUILD/g,'?v='+build).replace('name="app-build" content="BUILD"','name="app-build" content="'+build+'"');
  if (checking) {
    if ((await readFile(new URL(path,root),'utf8')).replace(/\r\n/g,'\n')!==output) stale.push(path);
  } else await writeFile(new URL(path,root),output);
}
const manifest=JSON.stringify({version:pkg.version,build},null,2)+'\n';
if (checking) {
  let actual=''; try { actual=await readFile(new URL('version.json',root),'utf8'); } catch {}
  if (actual.replace(/\r\n/g,'\n')!==manifest) stale.push('version.json');
  if (stale.length) throw new Error('Release metadata is stale; run npm run release before publishing: '+stale.join(', '));
} else await writeFile(new URL('version.json',root),manifest);
console.log(`${checking?'Verified':'Prepared'} v${pkg.version} build ${build}`);
