// Zip-bomb guard — decompressed-size cap counts ORIGINAL sizes, and entries
// above ~100:1 compression are rejected before inflating.
import { describe, it, expect } from 'vitest';
import { zipSync, unzipSync } from 'fflate';
import { unzipCapped } from '../src/format/zip.ts';

const zipOf = (entries: [string, Uint8Array][]) => zipSync(Object.fromEntries(entries));

describe('unzipCapped', () => {
  it('loads normal expansion-pack-shaped zips', () => {
    // realistic binary content: noisy bytes — compressible a little, nowhere near 100:1
    const content = new Uint8Array(200 * 1024).map((_, i) => ((i * 1103515245 + 12345) >>> 16) & 0xff);
    const zipped = zipOf([['pack/file.3cn', content], ['pack/cfg.txt', new Uint8Array(200).fill(65)]]);
    const out = unzipCapped(zipped);
    expect(out['pack/file.3cn'].length).toBe(content.length);
  });

  it('rejects a high-ratio entry before inflating it', () => {
    // 10MB of zeros deflates to ~10KB — a ~1000:1 classic zip bomb
    const bomb = zipOf([['bomb.bin', new Uint8Array(10 * 1024 * 1024)]]);
    const compressedSize = bomb.length;
    expect(compressedSize).toBeLessThan(100 * 1024); // the input really is tiny
    expect(() => unzipCapped(bomb)).toThrow('compression ratio');
  });

  it('rejects zips whose declared decompressed total exceeds the cap', () => {
    // incompressible random bytes dodge the ratio check but not the size cap
    const big = new Uint8Array(60 * 1024 * 1024);
    for (let i = 0; i < big.length; i += 4096) big[i] = i & 0xff;
    const zipped = zipSync({ 'big.bin': [big, { level: 0 }] }); // stored — ratio 1:1, size is what matters
    expect(() => unzipCapped(zipped)).toThrow('too large');
  });

  it('does not reject small compressible entries on ratio noise', () => {
    const zipped = zipOf([['tiny.txt', new Uint8Array(500).fill(32)]]);
    expect(unzipCapped(zipped)['tiny.txt'].length).toBe(500);
  });

  it('still round-trips through stock unzipSync-compatible output', () => {
    const zipped = zipOf([['a.bin', new Uint8Array(1024).fill(1)]]);
    expect([...unzipCapped(zipped)['a.bin']]).toEqual([...unzipSync(zipped)['a.bin']]);
  });
});
