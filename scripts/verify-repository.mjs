import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sourceFiles,verifyIsolation} from './verify-isolation.mjs';
import {verifyResources} from './verify-resources.mjs';
export function verifyRepository(root){
 const inventory=JSON.parse(fs.readFileSync(path.join(root,'scripts/repository-files.json'),'utf8'));
 const actual=sourceFiles(root),expected=new Set(inventory);
 if(expected.size!==inventory.length||actual.length!==inventory.length||actual.some(name=>!expected.has(name)))throw Error('REPOSITORY_INVENTORY: unexpected/missing files: '+JSON.stringify({extra:actual.filter(p=>!expected.has(p)),missing:inventory.filter(p=>!actual.includes(p))}));
 for(const name of inventory)if(path.posix.normalize(name)!==name||name.startsWith('/')||name.startsWith('../')||name.includes('\\'))throw Error('unsafe repository path: '+name);
 const production=JSON.parse(fs.readFileSync(path.join(root,'scripts/release-files.json'),'utf8'));
 if(production.some(name=>!expected.has(name)))throw Error('runtime dependency absent from repository');
 for(const required of ['.nojekyll','.github/workflows/license-integrity.yml','AGENTS.md','scripts/package-repository.mjs','scripts/verify-isolation.mjs'])if(!expected.has(required))throw Error('required repository configuration absent: '+required);
 return {ok:true,files:inventory.length,isolation:verifyIsolation(root),resources:verifyResources(root)};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{console.log('REPOSITORY PASS',JSON.stringify(verifyRepository(path.resolve(process.argv[2]||'.'))));}
 catch(error){console.error(error.stack||error);process.exitCode=1;}
}
