import { unzipSync } from 'fflate';

/** unzipSync with a decompressed-size cap — the filter sees each entry's
 *  declared size before it's inflated, so a hostile zip bails before the
 *  memory lands instead of expanding into it. */
export const unzipCapped = (data: Uint8Array, capBytes = 50 * 1024 * 1024) => {
  let expanded = 0;
  return unzipSync(data, {
    filter: (f: any) => { expanded += f.size; if (expanded > capBytes) throw new Error('zip too large'); return true; },
  });
};
