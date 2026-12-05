// v3dmm-enhanced movie files (.vmm) — reverse-engineered from samples.
// Layout: 'v3dmm\x01' magic, dword expansion count, dword 0, then per
// expansion a uint16-length-prefixed name plus a uint32 embedded-zip size
// (0 for stock expansions like Nickelodeon/Doraemon that aren't embedded;
// the last entry's size can be truncated in the wild). The embedded .vxp
// zips follow concatenated in entry order, and the movie itself (a standard
// CHN2 chunky file, same as .3mm) is the tail. Because the size table is
// unreliable, the zips/movie split is scan-driven: zip boundaries validate
// through their central directory, and the movie is the last 'CHN2 COS'.
export interface VmmMovie {
  /** Expansion names in table order with their embedded zip bytes (null for stock). */
  expansions: { name: string; zip: Uint8Array | null }[];
  /** The embedded movie bytes (CHN2 — same format as .3mm). */
  movie: Uint8Array;
}

export const isVmm = (buf: ArrayBuffer | Uint8Array) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf, 0, Math.min(6, buf.byteLength));
  return b.length >= 5 && b[0] === 0x76 && b[1] === 0x33 && b[2] === 0x64 && b[3] === 0x6d && b[4] === 0x6d; // 'v3dmm'
};

const view32 = (d: Uint8Array, p: number) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;

/** End offset of the zip starting at `pos` — located via its end-of-central-
 *  directory record, validated by the central directory landing exactly on it. */
function zipEnd(d: Uint8Array, pos: number, limit: number) {
  let i = pos;
  for (;;) {
    i = d.indexOf(0x50, i); // scan for PK\x05\x06 candidates
    if (i < 0 || i > limit - 22) return -1;
    if (d[i + 1] === 0x4b && d[i + 2] === 5 && d[i + 3] === 6) {
      const cdSize = view32(d, i + 12), cdOff = view32(d, i + 16), commentLen = d[i + 20] | (d[i + 21] << 8);
      if (cdOff + cdSize === i - pos) return i - pos + 22 + commentLen; // central dir ends where the eocd begins
    }
    i++;
  }
}

function findPk(d: Uint8Array, from: number, limit: number) {
  for (let i = Math.max(0, from); i < limit - 4; i++)
    if (d[i] === 0x50 && d[i + 1] === 0x4b && d[i + 2] === 3 && d[i + 3] === 4) return i;
  return -1;
}

/** Parse a .vmm buffer — throws on malformed input. */
export function parseVmm(buf: ArrayBuffer): VmmMovie {
  const d = new Uint8Array(buf);
  if (!isVmm(d)) throw new Error('not a v3dmm movie');
  // the movie is the tail — scan backwards so 'CHN2 ' bytes inside zip data can't decoy
  let movieAt = -1;
  for (let i = d.length - 8; i >= 14; i--)
    if (d[i] === 0x43 && d[i + 1] === 0x48 && d[i + 2] === 0x4e && d[i + 3] === 0x32 && d[i + 4] === 0x20) { movieAt = i; break; }
  if (movieAt < 0) throw new Error('no movie in vmm file');
  const count = view32(d, 6);
  const firstPk = findPk(d, 14, movieAt);
  // entry table — best effort; a truncated final size just ends the parse early
  const entries: { name: string; size: number }[] = [];
  let pos = 14; // magic(6) + count(4) + reserved(4)
  const tableEnd = firstPk >= 0 ? firstPk : movieAt;
  for (let i = 0; i < count && pos + 4 < tableEnd; i++) {
    const nl = d[pos] | (d[pos + 1] << 8);
    if (pos + 2 + nl > tableEnd) break;
    entries.push({
      name: new TextDecoder('latin1').decode(d.subarray(pos + 2, pos + 2 + nl)),
      size: pos + 2 + nl + 4 <= tableEnd ? view32(d, pos + 2 + nl) : 1, // truncated final size still means embedded
    });
    pos += 2 + nl + 4; // may overrun into the zip for the last entry — the loop ends regardless
  }
  // walk the concatenated zips — central-directory validation settles each end
  const zips: Uint8Array[] = [];
  pos = firstPk;
  while (pos >= 0 && pos < movieAt) {
    const end = zipEnd(d, pos, movieAt + 22);
    if (end <= 0 || pos + end > movieAt) break;
    zips.push(d.slice(pos, pos + end));
    pos = findPk(d, pos + end, movieAt); // tolerate padding/length-prefix gaps between archives
  }
  if (!zips.length) throw new Error('no expansions in vmm file');
  // pair zips with the nonzero-size entries in order — the embedded archives
  // are in table order; stock expansions (size 0) hold no bytes
  const embedded = entries.filter((e) => e.size > 0).map((e) => e.name);
  const expansions = zips.map((zip, i) => ({ name: embedded[i] || `expansion ${i + 1}`, zip }));
  return { expansions, movie: d.slice(movieAt) };
}
