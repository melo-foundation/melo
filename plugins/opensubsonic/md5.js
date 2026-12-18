const T = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
const SHIFT = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
];

const rotl = (x, n) => (x << n) | (x >>> (32 - n));

function padded(bytes) {
  const blocks = Math.ceil((bytes.length + 9) / 64);
  const out = new Uint8Array(blocks * 64);
  out.set(bytes);
  out[bytes.length] = 0x80;
  const view = new DataView(out.buffer);
  const bits = bytes.length * 8;
  view.setUint32(out.length - 8, bits >>> 0, true);
  view.setUint32(out.length - 4, Math.floor(bits / 2 ** 32), true);
  return view;
}

export function md5(text) {
  const msg = padded(new TextEncoder().encode(String(text)));
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const X = new Array(16);
  for (let off = 0; off < msg.byteLength; off += 64) {
    for (let j = 0; j < 16; j++) X[j] = msg.getUint32(off + j * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      let f, k;
      if (round === 0) { f = (b & c) | (~b & d); k = i; }
      else if (round === 1) { f = (b & d) | (c & ~d); k = (5 * i + 1) & 15; }
      else if (round === 2) { f = b ^ c ^ d; k = (3 * i + 5) & 15; }
      else { f = c ^ (b | ~d); k = (7 * i) & 15; }
      const sum = (a + f + X[k] + T[i]) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(sum, SHIFT[round][i & 3])) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((w, i) => out.setUint32(i * 4, w >>> 0, true));
  let hex = "";
  for (let i = 0; i < 16; i++) hex += out.getUint8(i).toString(16).padStart(2, "0");
  return hex;
}
