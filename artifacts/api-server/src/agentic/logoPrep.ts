import sharp from "sharp";

/**
 * Logos for creatives: always a transparent PNG trimmed to the logo itself (no white square around it).
 * - A logo that already has transparency is only trimmed.
 * - A logo on a plain background (white JPG, the usual case) gets that background removed: from the edges inwards, plus
 *   the small enclosed bits of the same colour (the insides of letters), with soft edges.
 * - A logo on a busy background (a photo) cannot be cut out cleanly: it stays as it is, `transparent: false`, and the
 *   creative then puts it on a panel of its own background colour, or (last resort) in a rounded box.
 */
export interface PreparedLogo {
  png: Buffer; w: number; h: number;
  transparent: boolean;
  /** Average brightness of the logo's own pixels, 0-1 (decides light or dark surroundings / glow). */
  lum: number;
  /** Share of the logo's ink in 10 brightness steps (0-0.1 … 0.9-1): a logo of dark text + gold is "mid" on average
   *  but its dark text still vanishes on a dark background. */
  lumHist?: number[];
  /** Background colour of a logo that could not be cut out. */
  bg?: string;
}

const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

export async function prepareLogo(bytes: Buffer): Promise<PreparedLogo | null> {
  const { data, info } = await sharp(bytes).rotate().ensureAlpha().resize(900, 900, { fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, N = W * H;
  if (W < 16 || H < 16) return null;
  const px = Buffer.from(data);
  let clear = 0;
  for (let i = 0; i < N; i++) if (px[i * 4 + 3] < 200) clear++;
  let transparent = clear / N > 0.03;
  let bg: string | undefined;

  if (!transparent) {
    // Background = the edge colour, if the edge is one plain colour.
    const edge: number[] = [];
    for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
    for (let y = 0; y < H; y++) edge.push(y * W, y * W + W - 1);
    const mean = [0, 1, 2].map((c) => edge.reduce((a, i) => a + px[i * 4 + c], 0) / edge.length);
    const sd = Math.sqrt(edge.reduce((a, i) => a + [0, 1, 2].reduce((s, c) => s + (px[i * 4 + c] - mean[c]) ** 2, 0) / 3, 0) / edge.length);
    bg = toHex(mean[0], mean[1], mean[2]);
    if (sd < 22) {
      const dist = (i: number) => Math.sqrt([0, 1, 2].reduce((s, c) => s + (px[i * 4 + c] - mean[c]) ** 2, 0));
      const T = 48;
      const seen = new Uint8Array(N);
      const stack: number[] = [];
      for (const i of edge) if (!seen[i] && dist(i) < T) { seen[i] = 1; stack.push(i); }
      while (stack.length) {
        const i = stack.pop()!; const x = i % W, y = (i - x) / W;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
          if (j >= 0 && !seen[j] && dist(j) < T) { seen[j] = 1; stack.push(j); }
        }
      }
      // Enclosed bits of the background colour (insides of letters): small regions very close to it.
      const lab = new Int32Array(N).fill(-1); const sizes: number[] = [];
      for (let s = 0; s < N; s++) {
        if (seen[s] || lab[s] >= 0 || dist(s) >= T * 0.6) continue;
        const id = sizes.length; let n = 0; const st = [s]; lab[s] = id;
        while (st.length) {
          const i = st.pop()!; n++; const x = i % W, y = (i - x) / W;
          for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
            if (j >= 0 && !seen[j] && lab[j] < 0 && dist(j) < T * 0.6) { lab[j] = id; st.push(j); }
          }
        }
        sizes.push(n);
      }
      let kept = 0;
      for (let i = 0; i < N; i++) {
        const small = lab[i] >= 0 && sizes[lab[i]] < N * 0.02;
        if (seen[i] || small) {
          // Soft edge: pixels nearly the background colour fully clear, in-between ones partly.
          const d = dist(i);
          px[i * 4 + 3] = d < T * 0.5 ? 0 : Math.round(255 * Math.min(1, (d - T * 0.5) / (T * 0.5)));
        }
        if (px[i * 4 + 3] > 16) kept++;
      }
      // A sane cut keeps between 2% and 92% of the picture; otherwise keep the original.
      if (kept / N > 0.02 && kept / N < 0.92) transparent = true;
      else { for (let i = 0; i < N; i++) px[i * 4 + 3] = data[i * 4 + 3]; }
    }
  }

  // Trim to the visible logo (with a small margin) and measure its brightness.
  let x0 = W, y0 = H, x1 = 0, y1 = 0, lw = 0, ls = 0;
  const hist = new Array(10).fill(0);
  for (let i = 0; i < N; i++) {
    const a = px[i * 4 + 3];
    if (a <= 16) continue;
    const x = i % W, y = (i - x) / W;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    const l = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
    lw += a; ls += l * a; hist[Math.min(9, Math.floor(l * 10))] += a;
  }
  if (x1 <= x0 || y1 <= y0) return null;
  const m = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
  const left = Math.max(0, x0 - m), top = Math.max(0, y0 - m);
  const width = Math.min(W - left, x1 - x0 + 1 + 2 * m), height = Math.min(H - top, y1 - y0 + 1 + 2 * m);
  const png = await sharp(px, { raw: { width: W, height: H, channels: 4 } }).extract({ left, top, width, height }).png().toBuffer();
  return { png, w: width, h: height, transparent, lum: lw ? ls / lw : 0.5, lumHist: lw ? hist.map((v) => v / lw) : undefined, bg: transparent ? undefined : bg };
}

/** Share of the logo's ink that stands out from a background of brightness `bgLum` (0-1). */
export function logoInkContrast(L: PreparedLogo, bgLum: number, min = 0.3): number {
  if (!L.lumHist) return Math.abs(L.lum - bgLum) >= min ? 1 : 0;
  return L.lumHist.reduce((a, share, i) => a + (Math.abs((i + 0.5) / 10 - bgLum) >= min ? share : 0), 0);
}

/** The logo with a soft glow of `colour` around its shape, so it reads on any background (no box). */
export async function withGlow(logo: Buffer, w: number, h: number, colour: string, strength = 0.75): Promise<{ png: Buffer; pad: number }> {
  const pad = Math.max(4, Math.round(Math.max(w, h) * 0.08));
  const base = await sharp(logo).resize(w, h).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  const sil = Buffer.from(base.data);
  for (let i = 0; i < sil.length; i += 4) { sil[i] = r; sil[i + 1] = g; sil[i + 2] = b; sil[i + 3] = Math.min(255, Math.round(sil[i + 3] * strength * 1.6)); }
  const raw = { width: base.info.width, height: base.info.height, channels: 4 as const };
  const glow = await sharp(sil, { raw }).blur(Math.max(2, pad / 2.2)).png().toBuffer();
  const png = await sharp(glow).composite([{ input: await sharp(base.data, { raw }).png().toBuffer() }]).png().toBuffer();
  return { png, pad };
}
