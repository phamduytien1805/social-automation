/** Browser-only image preparation: decode, optionally pad to the Instagram ratio, downscale, encode JPEG. */
import { checkInstagramAspect, fitWithin, MAX_IMAGE_BYTES, padToInstagramRatio } from "@/lib/validation/media";

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
  /** Non-null when the ratio is not allowed on Instagram. */
  ratioError: string | null;
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error("This file is not an image the browser can read.");
  }
}

const toBlob = (c: HTMLCanvasElement, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));

export async function prepareImage(file: File, opts: { pad: boolean }): Promise<PreparedImage> {
  const bmp = await decode(file);
  let w = bmp.width;
  let h = bmp.height;
  let cw = w;
  let ch = h;
  if (opts.pad) ({ width: cw, height: ch } = padToInstagramRatio(w, h));
  const fit = fitWithin(cw, ch);
  const k = fit.width / cw;
  const canvas = document.createElement("canvas");
  canvas.width = fit.width;
  canvas.height = fit.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser cannot process images.");
  ctx.fillStyle = "#ffffff"; // JPEG has no alpha: flatten onto white
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  w = Math.round(bmp.width * k);
  h = Math.round(bmp.height * k);
  ctx.drawImage(bmp, Math.round((canvas.width - w) / 2), Math.round((canvas.height - h) / 2), w, h);
  bmp.close();
  for (const q of [0.9, 0.8, 0.7]) {
    const blob = await toBlob(canvas, q);
    if (blob && blob.size <= MAX_IMAGE_BYTES) return { blob, width: canvas.width, height: canvas.height, ratioError: checkInstagramAspect(canvas.width, canvas.height) };
  }
  throw new Error("The image is still larger than 8 MB after compression.");
}
