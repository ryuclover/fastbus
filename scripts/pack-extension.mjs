// Empacota a extensão do navegador em public/fastbus-extensao.zip (baixada pelo card do site).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateRawSync, crc32 } from "node:zlib";
import path from "node:path";

const source = "extension/fastbus-clickbus";
const target = "public/fastbus-extensao.zip";
const folder = "fastbus-extensao";

function list(dir = "") {
  return readdirSync(path.join(source, dir), { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? list(path.posix.join(dir, entry.name))
        : [path.posix.join(dir, entry.name)],
    )
    .sort();
}
const files = list();
const local = [];
const central = [];
let offset = 0;
// Data fixa para o arquivo gerado ser idêntico a cada build.
const time = 0x0000,
  date = 0x5821; // 2024-01-01
for (const name of files) {
  const data = readFileSync(path.join(source, name));
  const packed = deflateRawSync(data, { level: 9 });
  const entryName = Buffer.from(`${folder}/${name}`, "utf8");
  const crc = crc32(data) >>> 0;
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(time, 10);
  header.writeUInt16LE(date, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(packed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(entryName.length, 26);
  local.push(header, entryName, packed);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50, 0);
  record.writeUInt16LE(20, 4);
  record.writeUInt16LE(20, 6);
  record.writeUInt16LE(0x0800, 8);
  record.writeUInt16LE(8, 10);
  record.writeUInt16LE(time, 12);
  record.writeUInt16LE(date, 14);
  record.writeUInt32LE(crc, 16);
  record.writeUInt32LE(packed.length, 20);
  record.writeUInt32LE(data.length, 24);
  record.writeUInt16LE(entryName.length, 28);
  record.writeUInt32LE(offset, 42);
  central.push(record, entryName);
  offset += header.length + entryName.length + packed.length;
}
const centralSize = central.reduce((sum, part) => sum + part.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);
mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, Buffer.concat([...local, ...central, end]));
console.log(`${target}: ${files.length} arquivos`);
