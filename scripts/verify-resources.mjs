import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export function verifyResources(root,files=null,inventoryOverride=null){
 const inventory=inventoryOverride||JSON.parse(fs.readFileSync(path.join(root,'scripts/release-files.json'),'utf8'));
 const names=new Set(inventory),read=name=>files?files.get(name):fs.readFileSync(path.join(root,name));
 const references=new Set(),missing=new Set();
 for(const name of inventory){
  if(!/\.(?:js|css|html|webmanifest)$/.test(name))continue;
  const source=read(name).toString('utf8');
  // Literal source/worker/import/fetch/HTML/CSS asset URLs. Dynamic user URLs
  // and user-created resources are not part of the application's file graph.
  const candidates=[...source.matchAll(/["'`](\.\.?\/[^"'`\s<>${}]+)["'`]/g)].map(m=>m[1]);
  if(name.endsWith('.css'))for(const m of source.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g))candidates.push(m[1]);
  if(name.endsWith('.html'))for(const m of source.matchAll(/\b(?:src|href)=["']([^"']+)["']/g))candidates.push(m[1]);
  if(name.endsWith('.webmanifest'))for(const icon of JSON.parse(source).icons||[])candidates.push(icon.src);
  for(const url of candidates){
   if(/^(?:[a-z]+:|\/\/|#|data:|blob:)/i.test(url))continue;
   const clean=url.split(/[?#]/)[0];
   if(!/\.(?:js|mjs|css|html|json|webmanifest|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|txt|md)$/.test(clean))continue;
   const target=path.posix.normalize(path.posix.join(name.endsWith('.js')?'':path.posix.dirname(name),clean));
   references.add(name+' -> '+target);
   if(!names.has(target)||!read(target))missing.add(name+' -> '+target);
  }
 }
 if(missing.size)throw Error('RESOURCE_GRAPH: missing production references\n'+[...missing].join('\n'));
 return {ok:true,files:inventory.length,references:references.size};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{console.log('RESOURCE GRAPH PASS',JSON.stringify(verifyResources(path.resolve(process.argv[2]||'.'))));}
 catch(error){console.error(error.stack||error);process.exitCode=1;}
}
