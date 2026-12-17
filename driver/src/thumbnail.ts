import { decode } from 'jpeg-js';
import { PNG } from 'pngjs';
import { imageMime, preview } from './preview';

// Decode only bounded raster payloads. Interlaced PNG uses an unbounded
// inflation path in pngjs, so leave it as a normal on-demand preview.
export const THUMBNAIL_INPUT_LIMIT = 8_000_000;
const pixelLimit = 8_000_000;
function decodeImage(bytes: Buffer, mime: string | null) {
    if (bytes.length > THUMBNAIL_INPUT_LIMIT) return;
    if (mime === 'image/jpeg') return decode(bytes, { maxResolutionInMP: 8, maxMemoryUsageInMB: 96, tolerantDecoding: false });
    if (
        mime !== 'image/png' ||
        bytes.length < 33 ||
        bytes.readUInt32BE(8) !== 13 ||
        bytes.toString('ascii', 12, 16) !== 'IHDR' ||
        bytes[28] !== 0
    )
        return;
    const width = bytes.readUInt32BE(16),
        height = bytes.readUInt32BE(20);
    if (!width || !height || width * height > pixelLimit) return;
    for (let offset = 33; offset + 12 <= bytes.length; offset += 12 + bytes.readUInt32BE(offset)) {
        if (bytes.toString('ascii', offset + 4, offset + 8) === 'IHDR') return;
    }
    return PNG.sync.read(bytes);
}

export function thumbnail(value: Uint8Array, side = 160) {
    const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    const mime = imageMime(bytes);
    try {
        const image = decodeImage(bytes, mime);
        if (!image) return;
        const scale = Math.min(1, side / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale)),
            height = Math.max(1, Math.round(image.height * scale));
        const out = new PNG({ width, height });
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const source =
                    (Math.floor(((y + 0.5) * image.height) / height) * image.width + Math.floor(((x + 0.5) * image.width) / width)) * 4;
                out.data.writeUInt32BE(image.data.readUInt32BE(source), 4 * (y * width + x));
            }
        return 'data:image/png;base64,' + PNG.sync.write(out, { deflateLevel: 3 }).toString('base64');
    } catch {
        // Bad bytes in a single sample should not prevent browsing the page.
        return;
    }
}

export type DisplayMode = 'preview' | 'detail' | 'cover' | 'export';
export function displayBinary(value: Uint8Array, mode: DisplayMode) {
    if (mode === 'cover') return thumbnail(value) ?? preview(value, true);
    if (mode === 'detail') return preview(value, true, 0, true);
    return preview(value);
}
