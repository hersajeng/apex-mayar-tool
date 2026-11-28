// Reproducible, code-drawn application and menu-bar icons. No image dependencies.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const directory = path.join(__dirname, '..', 'desktop', 'assets');
fs.mkdirSync(directory, { recursive: true });

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}
function distance(x, y, ax, ay, bx, by) {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}
function png(size, template) {
  const data = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = (x + .5) / size, py = (y + .5) / size;
    const stroke = Math.min(distance(px, py, .27, .72, .5, .25), distance(px, py, .5, .25, .73, .72), distance(px, py, .38, .58, .62, .58));
    const ink = Math.max(0, Math.min(1, (.052 - stroke) * size + .5));
    const corner = Math.hypot(Math.max(0, Math.abs(px - .5) - .29), Math.max(0, Math.abs(py - .5) - .29));
    const alpha = template ? ink : Math.max(0, Math.min(1, (.19 - corner) * size + .5));
    const index = y * (size * 4 + 1) + 1 + x * 4;
    const background = [33, 77, 181];
    for (let c = 0; c < 3; c++) data[index + c] = template ? 0 : Math.round(background[c] * (1 - ink) + 255 * ink);
    data[index + 3] = Math.round(alpha * 255);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(data)), chunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(path.join(directory, 'icon.png'), png(1024, false));
fs.writeFileSync(path.join(directory, 'trayTemplate.png'), png(18, true));
fs.writeFileSync(path.join(directory, 'trayTemplate@2x.png'), png(36, true));
