"use client";

const MAX_EDGE_PX = 800;
const WEBP_QUALITY = 0.8;

function loadImageFallback(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(url),
    });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image decode failed"));
    };
    img.src = url;
  });
}

/**
 * Generates a WebP thumbnail (max 800px longest edge, quality 0.80) in the browser.
 * Returns null for videos, unsupported formats, or decode failures (e.g. HEIC on non-Apple browsers)
 * so the caller can always proceed with uploading the original untouched.
 */
export async function createWebpThumbnail(file: File): Promise<Blob | null> {
  if (!file.type.startsWith("image/") || file.size < 1) return null;

  let source: { width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void } | null = null;
  try {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file);
        source = {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          close: () => bitmap.close(),
        };
      } catch {
        source = await loadImageFallback(file);
      }
    } else {
      source = await loadImageFallback(file);
    }

    if (!source || source.width < 1 || source.height < 1) return null;
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    source.draw(ctx, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", WEBP_QUALITY));
    if (!blob || blob.type !== "image/webp" || blob.size < 1) return null;
    return blob;
  } catch {
    return null;
  } finally {
    source?.close();
  }
}
