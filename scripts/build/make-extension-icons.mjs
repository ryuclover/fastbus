// Gera os ícones PNG da extensão (um ônibus branco sobre fundo verde), sem dependências.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const out = "extension/fastbus-clickbus/icons";
mkdirSync(out, { recursive: true });
const GREEN = [23, 98, 76];
const WHITE = [255, 255, 255];

const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
// Coordenadas de 0 a 1. Devolve a cor do ponto ou null (transparente).
function color(x, y) {
  if (!inRound(x, y, 0, 0, 1, 1, 0.22)) return null;
  const body = inRound(x, y, 0.2, 0.24, 0.8, 0.7, 0.08);
  const window = inRound(x, y, 0.27, 0.31, 0.73, 0.5, 0.03);
  const wheel =
    inCircle(x, y, 0.33, 0.74, 0.07) || inCircle(x, y, 0.67, 0.74, 0.07);
  const stripe = y > 0.56 && y < 0.6 && x > 0.2 && x < 0.8;
  if (window || stripe) return GREEN;
  if (body || wheel) return WHITE;
  return GREEN;
}
function png(size) {
  const rows = [];
  const samples = 4;
  for (let py = 0; py < size; py++) {
    const row = [0];
    for (let px = 0; px < size; px++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < samples; sy++)
        for (let sx = 0; sx < samples; sx++) {
          const c = color(
            (px + (sx + 0.5) / samples) / size,
            (py + (sy + 0.5) / samples) / size,
          );
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a++;
          }
        }
      const n = samples * samples;
      row.push(
        a ? Math.round(r / a) : 0,
        a ? Math.round(g / a) : 0,
        a ? Math.round(b / a) : 0,
        Math.round((a / n) * 255),
      );
    }
    rows.push(Buffer.from(row));
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
for (const size of [16, 32, 48, 128])
  writeFileSync(`${out}/icon-${size}.png`, png(size));
console.log("ícones gerados em", out);
