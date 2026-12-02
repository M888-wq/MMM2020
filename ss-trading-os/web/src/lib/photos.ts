import type { LocalDB } from "./db.js";
import { uuidv7 } from "./uuid.js";

const MAX_SIDE = 1600;

/** Shrinks a camera photo to at most 1600 px on its long side, as JPEG, so it uploads fast on a weak connection. */
export async function shrinkImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.8));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** Keeps the photo on the device and returns its final id; the sync engine uploads it before the record. */
export async function queuePhoto(db: LocalDB, file: File, linkedTable: string | null = null, linkedId: string | null = null): Promise<string> {
  const id = uuidv7();
  const blob = await shrinkImage(file);
  await db.pendingFiles.put({ id, blob, name: file.name || "photo.jpg", linkedTable, linkedId, createdAt: new Date().toISOString(), attempts: 0, lastError: null });
  return id;
}
