import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const fail=message=>{throw Error('RESOURCE_ISOLATION: '+message);};
export function sourceFiles(root,dir=''){
 return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(entry=>{
  if(['.git','node_modules'].includes(entry.name))return [];
  const name=dir?dir+'/'+entry.name:entry.name;
  if(entry.isSymbolicLink())fail('symbolic link is not a self-contained release file: '+name);
  return entry.isDirectory()?sourceFiles(root,name):[name];
 }).sort();
}
export function verifyIsolation(root,files=null){
 const registryName='scripts/public-resources.json';
 const registry=JSON.parse(fs.readFileSync(path.join(root,registryName),'utf8'));
 if(registry.version!==2||!registry.entries||typeof registry.entries!=='object')fail('approved source registry is missing');
 const source=files||new Map(sourceFiles(root).map(name=>[name,fs.readFileSync(path.join(root,name))]));
 let checked=0,examples=0;
 for(const [name,data]of source){
  // The registry cannot hash itself. It is validated as release metadata, not
  // exempted as an arbitrary content directory. Every other file needs approval.
  if(name===registryName)continue;
  const approval=registry.entries[name];
  if(!approval||!approval.kind||!approval.origin||!approval.purpose||!approval.approval)fail('unapproved built-in file: '+name);
  if(!/^[a-f0-9]{64}$/.test(approval.sha256)||approval.sha256!==hash(data))fail('bytes changed without reviewed source approval: '+name);
  checked++;
  if(!/\.(?:json|webmanifest)$/.test(name))continue;
  const value=JSON.parse(data.toString('utf8'));
  const userExport=value&&typeof value==='object'&&(/^mima(?:mao)?[-_]/i.test(value.format||'')||['sessions','messages','masks','personas','worldbooks','presets','regexPacks','apiKey'].some(key=>Object.hasOwn(value,key)));
  if((name.startsWith('protocols/')||userExport)&&!['public-example','approved-extension'].includes(approval.kind))fail('resource lacks explicit public distribution approval: '+name);
  if(approval.kind==='public-example')examples++;
 }
 if(!files){const stale=Object.keys(registry.entries).filter(name=>!source.has(name));if(stale.length)fail('approval points to missing files: '+stale.join(', '));}
 return {ok:true,files:source.size,approvedFiles:checked,publicExamples:examples};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{console.log('RESOURCE ISOLATION PASS',JSON.stringify(verifyIsolation(path.resolve(process.argv[2]||'.'))));}
 catch(error){console.error(error.stack||error);process.exitCode=1;}
}
