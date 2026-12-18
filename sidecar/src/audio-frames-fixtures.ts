export function adts(len: number): Buffer {
  const b = Buffer.alloc(len);
  b[0] = 0xff; b[1] = 0xf1; b[2] = (1 << 6) | (4 << 2); b[3] = (2 << 6) | ((len >> 11) & 3);
  b[4] = (len >> 3) & 0xff; b[5] = ((len & 7) << 5) | 0x1f; b[6] = 0xfc;
  return b;
}
const MP3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
export function mp3(idx: number): Buffer {
  const len = Math.floor(144000 * MP3_KBPS[idx] / 44100);
  const b = Buffer.alloc(len);
  b[0] = 0xff; b[1] = 0xfb; b[2] = idx << 4;
  return b;
}
