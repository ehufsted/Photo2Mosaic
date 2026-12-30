import { section, check } from './runner.js';
import { crc32, storeZip } from '../src/core/zip.js';

const enc = new TextEncoder(), dec = new TextDecoder();

/** An independent reader: every entry by the central directory, with its local header checked against it. */
function read(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const e = b.length - 22;
  if (dv.getUint32(e, true) !== 0x06054b50) throw new Error('no end record where it belongs');
  const n = dv.getUint16(e + 10, true), dirSize = dv.getUint32(e + 12, true), dir = dv.getUint32(e + 16, true);
  if (dir + dirSize !== e) throw new Error('the directory does not end at the end record');
  const out = [];
  for (let k = 0, p = dir; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error(`central header ${k}`);
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true);
    const cs = dv.getUint32(p + 20, true), us = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    if (dv.getUint32(off, true) !== 0x04034b50 || dv.getUint32(off + 14, true) !== crc || dv.getUint16(off + 26, true) !== nl) throw new Error(`local header ${k}`);
    const start = off + 30 + nl + dv.getUint16(off + 28, true);
    out.push({ name, flags, method, cs, us, crc, text: dec.decode(b.subarray(start, start + cs)), bytes: b.subarray(start, start + cs) });
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}

export function run() {
  section('core.zip', 'Section SVGs download as one stored ZIP (core/zip.js). Predictions: CRC-32 matches the published check values; an independent reader finds every file, its name (UTF-8) and its bytes, with matching local and central headers.');
  check('CRC-32 of "123456789" is cbf43926', crc32(enc.encode('123456789')).toString(16) === 'cbf43926', crc32(enc.encode('123456789')).toString(16));
  check('CRC-32 of the quick brown fox is 414fa339', crc32(enc.encode('The quick brown fox jumps over the lazy dog')).toString(16) === '414fa339');
  check('CRC-32 of nothing is 0', crc32(new Uint8Array(0)) === 0);

  const files = [
    { name: 'rhino-square-A1.svg', text: '<svg xmlns="http://www.w3.org/2000/svg"><text>1</text></svg>' },
    { name: 'Mösaïk-B2.svg', text: '<svg>ΔE ≈ 0</svg>' },
    { name: 'empty.txt', text: '' },
  ];
  const z = storeZip(files, new Date(2026, 11, 30, 14, 7, 42));
  let got = [];
  try { got = read(z); } catch (e) { check('the archive reads back', false, e.message); }
  check('every file is in it, in order, names in UTF-8', got.length === 3 && got.every((g, i) => g.name === files[i].name && (g.flags & 0x0800)), got.map((g) => g.name).join(', '));
  check('every file is stored, its bytes as given and its CRC right', got.length === 3 && got.every((g, i) => g.method === 0 && g.cs === g.us && g.text === files[i].text && crc32(g.bytes) === g.crc));
  const dv = new DataView(z.buffer);
  check('the date and time are DOS-encoded (2026-12-30 14:07:42)', dv.getUint16(12, true) === ((46 << 9) | (12 << 5) | 30) && dv.getUint16(10, true) === ((14 << 11) | (7 << 5) | 21));
  check('nothing at all: an empty archive is the end record alone', storeZip([]).length === 22);
}
