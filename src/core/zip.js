// A ZIP archive of text files, stored (not compressed): the Section SVGs as one
// download, since browsers block or ask about a burst of separate ones.
//
// STORED IS ENOUGH: the templates are a few hundred kB of SVG, and a deflate
// would be the only code here that is hard to check. Every reader opens method
// 0 (stored) entries. Names are UTF-8 (general purpose flag bit 11); the dates
// are the time the archive is made, in the DOS format ZIP uses.

let CRC_TABLE = null;

/** CRC-32 (IEEE, as ZIP uses) of bytes. */
export function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {{name: string, text: string}[]} files
 * @param {Date} [when]  the entries' modification time
 * @returns {Uint8Array} the archive
 */
export function storeZip(files, when = new Date()) {
  const enc = new TextEncoder();
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const entries = files.map((f) => {
    const name = enc.encode(f.name), data = enc.encode(f.text);
    return { name, data, crc: crc32(data) };
  });
  const size = entries.reduce((a, e) => a + 30 + e.name.length + e.data.length + 46 + e.name.length, 0) + 22;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let p = 0;
  const u16 = (v) => { dv.setUint16(p, v, true); p += 2; };
  const u32 = (v) => { dv.setUint32(p, v, true); p += 4; };
  const bytes = (b) => { out.set(b, p); p += b.length; };
  // the fields a local header and a central one share, from "version needed" on
  const common = (e) => { u16(20); u16(0x0800); u16(0); u16(time); u16(date); u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0); };
  for (const e of entries) {
    e.offset = p;
    u32(0x04034b50); common(e);
    bytes(e.name); bytes(e.data);
  }
  const dir = p;
  for (const e of entries) {
    u32(0x02014b50); u16(20); common(e);
    u16(0); u16(0); u16(0); u32(0); u32(e.offset);
    bytes(e.name);
  }
  const dirSize = p - dir;
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length); u32(dirSize); u32(dir); u16(0);
  return out;
}
