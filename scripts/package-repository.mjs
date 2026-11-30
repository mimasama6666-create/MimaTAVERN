import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyRelease} from './license-contract.mjs';
import {verifyRepository} from './verify-repository.mjs';
import {buildZip} from './zip-files.mjs';
import {inspectArchive} from './verify-release-archive.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.resolve(process.argv[2]||path.join(root,'../MimaTAVERN-repository.zip'));
try{
 const result=verifyRepository(root);verifyRelease(root);
 const inventory=JSON.parse(fs.readFileSync(path.join(root,'scripts/repository-files.json'),'utf8'));
 const blob=buildZip(root,inventory),written=inspectArchive(blob);
 if(written.size!==inventory.length||inventory.some(name=>!written.has(name)||!written.get(name).equals(fs.readFileSync(path.join(root,name)))))throw Error('repository ZIP differs from reviewed tree');
 fs.mkdirSync(path.dirname(out),{recursive:true});const temp=out+'.tmp-'+process.pid;
 try{fs.writeFileSync(temp,blob);fs.renameSync(temp,out);}catch(error){fs.rmSync(temp,{force:true});throw error;}
 console.log('COMPLETE REPOSITORY ZIP',out,'files',result.files);
}catch(error){console.error('REPOSITORY RELEASE BLOCKED:',error.stack||error);process.exitCode=1;}
