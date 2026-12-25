// Tiny dependency-free CAPTCHA PNG generator (digits only) shared by the lab server
// and the CAPTCHA solver self-test. Uses zlib for PNG compression.
import zlib from 'node:zlib';
import fs from 'node:fs';

const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgb) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

export function generateCaptchaPng(length = 4, fixedCode) {
  const code = fixedCode && new RegExp(`^[0-9]{${length}}$`).test(fixedCode) ? fixedCode : Array.from({ length }, () => String(Math.floor(Math.random() * 10))).join('');
  const scale = Number(process.env.CAP_SCALE) || 7;
  const padX = Number(process.env.CAP_PAD) || 18;
  const padY = Number(process.env.CAP_PAD) || 14;
  const gw = 5;
  const gh = 7;
  const gap = process.env.CAP_GAP !== undefined ? Number(process.env.CAP_GAP) : 3;
  const width = padX * 2 + length * gw * scale + (length - 1) * gap * scale;
  const height = padY * 2 + gh * scale;
  const rgb = Buffer.alloc(width * height * 3, 255);
  const setBlack = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 3;
    rgb[i] = 10;
    rgb[i + 1] = 10;
    rgb[i + 2] = 12;
  };
  // very light noise dots far from the glyphs (kept subtle so OCR stays reliable)
  for (let n = 0; n < 24; n++) {
    const x = Math.floor(Math.random() * width);
    const y = Math.floor(Math.random() * height);
    const i = (y * width + x) * 3;
    rgb[i] = 238;
    rgb[i + 1] = 238;
    rgb[i + 2] = 242;
  }
  for (let c = 0; c < length; c++) {
    const glyph = FONT[code[c]];
    const ox = padX + c * (gw * scale + gap * scale);
    const oy = padY;
    for (let r = 0; r < gh; r++) {
      for (let col = 0; col < gw; col++) {
        if (glyph[r][col] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            setBlack(ox + col * scale + dx, oy + r * scale + dy);
          }
        }
      }
    }
  }
  return { code, png: encodePng(width, height, rgb), width, height };
}

// CLI: node captcha-png.mjs <outfile> [code]
// Prints JSON { code, path, width, height }
const isMain = process.argv[1] && process.argv[1].endsWith('captcha-png.mjs');
if (isMain) {
  const out = process.argv[2];
  const gen = generateCaptchaPng(4, process.argv[3]);
  if (out) {
    fs.writeFileSync(out, gen.png);
    console.log(JSON.stringify({ code: gen.code, path: out, width: gen.width, height: gen.height }));
  } else {
    console.log(JSON.stringify({ code: gen.code, base64: gen.png.toString('base64'), width: gen.width, height: gen.height }));
  }
}
