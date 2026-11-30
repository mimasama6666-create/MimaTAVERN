// Zero-dependency official production ZIP packager. Fails closed before producing an archive.
// Usage: node scripts/package-release.mjs [../MimaTAVERN-release.zip]
import fs from 'node:fs';
import path from 'node:path';
import {buildZipEntries} from './zip-files.mjs';
import {verifyRepository} from './verify-repository.mjs';
import {fileURLToPath} from 'node:url';
import {sha256,verifyRelease} from './license-contract.mjs';
import {verifyFinishedArchive} from './verify-release-archive.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.resolve(process.argv[2]||path.join(root,'../MimaTAVERN-release.zip'));

try {
  if (out===root) throw new Error('invalid output');
  // Catch the exact class of regression where a stylesheet <link rel> is corrupted
  // but the file is still included in the ZIP. CSS existence alone cannot detect it.
  const entry=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const navTag=(entry.match(/<link\b[^>]*>/gi)||[]).find(tag=>/\bhref\s*=\s*["']\.\/ux-r6\.css(?:\?|["'])/i.test(tag));
  if(!navTag||!/\brel\s*=\s*["']stylesheet["']/i.test(navTag))
    throw new Error('Mobile topbar stylesheet ux-r6.css missing or malformed in index.html');
  verifyRepository(root);
  const result=verifyRelease(root);
  const inventory=JSON.parse(fs.readFileSync(path.join(root,'scripts/release-files.json'),'utf8'));
  // Only files in the pinned normal production inventory are packaged; audit/test/rollback files are excluded.
  const entries=inventory.map(name=>({name,data:fs.readFileSync(path.join(root,name))}));
  const manifest=Buffer.from(JSON.stringify({format:'mimatavern-release-manifest',version:1,files:entries.map(entry=>({path:entry.name,sha256:sha256(entry.data)}))},null,2)+'\n');
  const blob=buildZipEntries([...entries,{name:'release-manifest.json',data:manifest}]);
  const {records:written}=verifyFinishedArchive(blob);
  if(written.size!==inventory.length+1)throw new Error('ZIP incomplete');
  fs.mkdirSync(path.dirname(out),{recursive:true});
  const temp=out+'.tmp-'+process.pid;
  try {fs.writeFileSync(temp,blob);fs.renameSync(temp,out);} catch(e){try{fs.rmSync(temp,{force:true});}catch{}throw e;}
  console.log('OFFICIAL PRODUCTION ZIP',out,'files',inventory.length,'licenseSHA256',result.sha256);
} catch(e) {console.error('RELEASE BLOCKED:',e.stack||e);process.exitCode=1;}
