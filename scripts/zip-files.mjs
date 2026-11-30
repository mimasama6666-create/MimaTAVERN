import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
function crc32(bytes){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
export function buildZipEntries(entries) {
  const locals=[], centrals=[];let cursor=0;
  for(const entry of entries){
    const name=entry.name,data=Buffer.isBuffer(entry.data)?entry.data:Buffer.from(entry.data);const encoded=Buffer.from(name,'utf8');
    const compressed=zlib.deflateRawSync(data,{level:9});const method=8;const crc=crc32(data);
    const hdr=Buffer.alloc(30);hdr.writeUInt32LE(0x04034b50,0);hdr.writeUInt16LE(20,4);hdr.writeUInt16LE(0x0800,6);hdr.writeUInt16LE(method,8);hdr.writeUInt32LE(crc,14);hdr.writeUInt32LE(compressed.length,18);hdr.writeUInt32LE(data.length,22);hdr.writeUInt16LE(encoded.length,26);
    locals.push(hdr,encoded,compressed);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(encoded.length,28);central.writeUInt32LE(cursor,42);
    centrals.push(central,encoded);cursor+=hdr.length+encoded.length+compressed.length;
  }
  const size=centrals.reduce((a,b)=>a+b.length,0),count=entries.length;const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(size,12);end.writeUInt32LE(cursor,16);
  return Buffer.concat([...locals,...centrals,end]);
}
export function buildZip(root,files){return buildZipEntries(files.map(name=>({name,data:fs.readFileSync(path.join(root,name))})));}
