import { unzipSync } from 'fflate';

/** unzipSync with a decompressed-size cap and a per-entry compression-ratio
 *  limit — the filter sees each entry's declared sizes before it's inflated,
 *  so a hostile zip bails before the memory lands instead of expanding into
 *  it. (fflate's filter `size` is the COMPRESSED size; `originalSize` is the
 *  decompressed one.) Entries smaller than 1KB skip the ratio check — deflate
 *  overhead makes their ratios noisy, and they can't expand meaningfully. */
export const unzipCapped = (data: Uint8Array, capBytes = 50 * 1024 * 1024, maxRatio = 100) => {
  let expanded = 0;
  return unzipSync(data, {
    filter: (f: any) => {
      expanded += f.originalSize;
      if (expanded > capBytes) throw new Error('zip too large');
      if (f.compression === 8 && f.originalSize > 1024 && f.originalSize / Math.max(f.size, 1) > maxRatio)
        throw new Error('zip compression ratio too high');
      return true;
    },
  });
};
