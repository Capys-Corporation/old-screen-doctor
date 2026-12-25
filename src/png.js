// Reads a browser screenshot (PNG) and measures how much there is to see on it.
import { inflateSync } from 'node:zlib';

export function decodePng(buffer) {
  let at = 8, width, height, channels;
  const parts = [];
  while (at < buffer.length) {
    const size = buffer.readUInt32BE(at);
    const kind = buffer.toString('latin1', at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + size);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || !channels || body[12]) throw new Error('Unexpected kind of PNG');
    } else if (kind === 'IDAT') parts.push(body);
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1, to = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[to + x - channels] : 0;
      const b = y ? out[to + x - stride] : 0;
      const c = x >= channels && y ? out[to + x - stride - channels] : 0;
      let v = raw[from + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[to + x] = v;
    }
  }
  return { width, height, channels, data: out };
}

/** Share of points that differ clearly from the point next to them. Plain colours and soft fades score about 0. */
export function detail(buffer) {
  const { width, height, channels, data } = decodePng(buffer);
  let edges = 0, seen = 0;
  for (let y = 0; y < height - 2; y += 2) {
    for (let x = 0; x < width - 2; x += 2) {
      const i = (y * width + x) * channels;
      const r = i + 2 * channels, d = i + 2 * width * channels;
      let most = 0;
      for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(data[i + c] - data[r + c]), Math.abs(data[i + c] - data[d + c]));
      seen += 1;
      if (most > 20) edges += 1;
    }
  }
  return edges / seen;
}

export const BLANK = 0.0004;
export const isBlank = (share) => share < BLANK;
