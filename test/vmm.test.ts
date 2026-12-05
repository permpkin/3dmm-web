import { describe, it, expect } from 'vitest';
import { zipSync } from 'fflate';
import { isVmm, parseVmm } from '../src/format/vmm.ts';

// build a synthetic .vmm: magic + count + entries + concatenated zips + CHN2 movie tail
function makeVmm(entries, movieBytes = null) {
  const enc = new TextEncoder();
  const head = [enc.encode('v3dmm\x01'), u32(entries.length), u32(0)];
  const parts = [...head];
  const zips = [];
  for (const e of entries) {
    const nb = enc.encode(e.name);
    parts.push(u16(nb.length), nb, u32(e.zip ? e.zip.length : 0));
    if (e.zip) zips.push(e.zip);
  }
  const movie = movieBytes || enc.encode('CHN2 COS' + 'x'.repeat(64));
  return concat([...parts, ...zips, movie]).buffer;
}
const u16 = (n) => new Uint8Array([n & 0xff, (n >> 8) & 0xff]);
const u32 = (n) => new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]);
const concat = (arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let p = 0; for (const a of arrs) { out.set(a, p); p += a.length; } return out; };
const zip = (files): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v as Uint8Array])));

describe('vmm parser', () => {
  it('detects the magic', () => {
    expect(isVmm(makeVmm([]))).toBe(true);
    expect(isVmm(new TextEncoder().encode('CHN2 COSxxxx').buffer)).toBe(false);
  });
  it('splits entries, zips, and movie', () => {
    const z1 = zip({ 'pack.cfg': '[expansion]\nextInfo=Test Pack', 'a.3cn': 'data' });
    const z2 = zip({ 'b.3th': 'thumbs' });
    const buf = makeVmm([
      { name: '3dmm', zip: null }, // stock — no embedded zip
      { name: 'Test Pack', zip: z1 },
      { name: 'Second', zip: z2 },
    ]);
    const v = parseVmm(buf);
    expect(v.expansions.length).toBe(2);
    expect(v.expansions[0].name).toBe('Test Pack');
    expect(v.expansions[1].name).toBe('Second');
    expect(v.expansions[0].zip.length).toBe(z1.length);
    expect(v.expansions[1].zip.length).toBe(z2.length);
    expect(new TextDecoder().decode(v.movie.slice(0, 8))).toBe('CHN2 COS');
  });
  it('handles zips whose compressed data contains PK-like bytes', () => {
    // random-ish content compressed — the scan must validate via central dir, not first-hit
    const payload = new Uint8Array(4096).map((_, i) => (i * 7 + 0x50) & 0xff);
    const z = zip({ 'big.3cn': payload });
    const v = parseVmm(makeVmm([{ name: 'P', zip: z }]));
    expect(v.expansions[0].zip.length).toBe(z.length);
  });
  it('throws on missing movie', () => {
    expect(() => parseVmm(new TextEncoder().encode('v3dmm\x01\0\0\0\0\0\0\0\0').buffer)).toThrow();
  });
});
