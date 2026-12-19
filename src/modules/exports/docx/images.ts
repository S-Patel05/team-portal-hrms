/**
 * Raster sniffing and fitting for ImageRun. No dependencies: reads PNG IHDR and JPEG SOFn
 * headers directly so the renderer never needs sharp at runtime.
 */
import type { RasterImage } from "./types";

export interface Dimensions {
  width: number;
  height: number;
}

export function imageDimensions(img: RasterImage): Dimensions {
  const b = Buffer.from(img.data);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  throw new Error("Unsupported or corrupt image (expected PNG or JPEG)");
}

/** Detects the actual format from magic bytes so a mislabelled upload cannot corrupt the package. */
export function sniffType(data: Uint8Array): "png" | "jpg" | null {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "png";
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpg";
  return null;
}

/** Scale to fit a box (px at 96 dpi), never upscale beyond the intrinsic size at 150 dpi. */
export function fitImage(dim: Dimensions, maxWidthPx: number, maxHeightPx: number): Dimensions {
  const intrinsicW = (dim.width / 150) * 96; // treat sources as 150 dpi so screenshots are not blown up
  const intrinsicH = (dim.height / 150) * 96;
  const scale = Math.min(1, maxWidthPx / intrinsicW, maxHeightPx / intrinsicH);
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { width: Math.max(1, Math.round(intrinsicW * s)), height: Math.max(1, Math.round(intrinsicH * s)) };
}

/** Fit to an exact width (logos, signatures) keeping aspect ratio. */
export function fitWidth(dim: Dimensions, widthPx: number): Dimensions {
  return { width: widthPx, height: Math.max(1, Math.round((dim.height / dim.width) * widthPx)) };
}
