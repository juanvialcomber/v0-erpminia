import { inflateRawSync } from 'node:zlib';

/** Bound the ZIP central directory before passing untrusted XLSX to SheetJS.
 * Reject ZIP64, encryption, excessive expansion, and inconsistent local headers. */
export function validateWorkbookZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  if (bytes.length < 22 || bytes.length > 2 * 1024 * 1024 || u32(0) !== 0x04034b50) throw new Error('Archivo XLSX inválido o superior a 2 MB.');
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && !(u32(end) === 0x06054b50 && end + 22 + u16(end+20) === bytes.length)) end--;
  if (end < Math.max(0, bytes.length-65557) || u16(end+4) || u16(end+6)) throw new Error('Archivo XLSX inválido.');
  const count = u16(end+10), size = u32(end+12), offset = u32(end+16);
  if (!count || count > 256 || u16(end+8) !== count || offset + size !== end) throw new Error('Estructura XLSX no admitida.');
  let cursor = offset, expanded = 0;
  const names=new Set<string>();
  const spans: {start:number;end:number}[]=[];
  for (let i=0; i<count; i++) {
    if (cursor+46 > end || u32(cursor)!==0x02014b50) throw new Error('Directorio XLSX inválido.');
    const flags=u16(cursor+8), method=u16(cursor+10), compressed=u32(cursor+20), uncompressed=u32(cursor+24), local=u32(cursor+42);
    if ((flags & 1) || ![0,8].includes(method) || local+30>offset || u32(local)!==0x04034b50 ||
        u16(local+6)!==flags || u16(local+8)!==method || local+30+u16(local+26)+u16(local+28)+compressed>offset ||
        (!(flags&8) && (u32(local+18)!==compressed || u32(local+22)!==uncompressed))) throw new Error('Estructura XLSX no admitida.');
    const nameLength=u16(cursor+28), localNameLength=u16(local+26), dataStart=local+30+localNameLength+u16(local+28);
    if (cursor+46+nameLength>end || nameLength!==localNameLength) throw new Error('Nombre XLSX inválido.');
    const name=Buffer.from(bytes.subarray(cursor+46,cursor+46+nameLength)).toString('utf8');
    if (!name || names.has(name) || !Buffer.from(bytes.subarray(local+30,local+30+localNameLength)).equals(Buffer.from(bytes.subarray(cursor+46,cursor+46+nameLength)))) throw new Error('Entrada XLSX duplicada o inválida.');
    names.add(name);
    expanded+=uncompressed;
    if (expanded>16*1024*1024) throw new Error('El archivo XLSX expandido supera el límite.');
    const actual=method===0?compressed:inflateRawSync(bytes.subarray(dataStart,dataStart+compressed),{maxOutputLength:Math.max(1,uncompressed)}).length;
    if (actual!==uncompressed) throw new Error('Tamaño XLSX inconsistente.');
    let localEnd=dataStart+compressed;
    if (flags&8) {
      if (localEnd+12>offset) throw new Error('Descriptor XLSX inválido.');
      if (u32(localEnd)===0x08074b50) localEnd+=4;
      if (localEnd+12>offset || u32(localEnd+4)!==compressed || u32(localEnd+8)!==uncompressed) throw new Error('Descriptor XLSX inválido.');
      localEnd+=12;
    }
    spans.push({start:local,end:localEnd});
    cursor+=46+nameLength+u16(cursor+30)+u16(cursor+32);
  }
  if (cursor!==end) throw new Error('Directorio XLSX inválido.');
  spans.sort((a,b)=>a.start-b.start);
  let position=0;
  for (const span of spans) {
    if (span.start!==position) throw new Error('Entradas XLSX solapadas o no identificadas.');
    position=span.end;
  }
  if (position!==offset) throw new Error('Directorio XLSX inconsistente.');
}
