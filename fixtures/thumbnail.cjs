const { crc32, deflateSync } = require('node:zlib');

function chunk(type, data) {
    const part = Buffer.alloc(data.length + 12);
    part.writeUInt32BE(data.length);
    part.write(type, 4);
    data.copy(part, 8);
    part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
    return part;
}

// Small synthetic swatches keep fixtures offline, varied and reproducible.
function thumbnail(index) {
    const side = 96;
    const stride = side * 3 + 1;
    const rgb = Buffer.alloc(side * stride);
    const color = [0, 1, 2].map((channel) => 62 + ((index * 97 + channel * 59) % 166));
    const width = 14 + (index % 6) * 2;
    const top = 19 + (index % 5) * 4;
    for (let y = 0; y < side; ++y) {
        for (let x = 0; x < side; ++x) {
            const dx = Math.abs(x - side / 2);
            let shade = y > 74 ? 0.22 : 0.1;
            if (y > top - 7 && y < top && dx < 9) shade = 0.78;
            if (y >= top && y < 78 && dx < width) {
                shade = 1 - ((x - 44) / 90) ** 2;
                if (y > 47 && y < 64 && dx < width - 3) shade = y === 54 || y === 58 ? 0.7 : 0.16;
            }
            for (let c = 0; c < 3; ++c) rgb[y * stride + x * 3 + 1 + c] = 254 - shade * (254 - color[c]);
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(side);
    header.writeUInt32BE(side, 4);
    header[8] = 8;
    header[9] = 2;
    return Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(rgb)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

module.exports = { thumbnail };
