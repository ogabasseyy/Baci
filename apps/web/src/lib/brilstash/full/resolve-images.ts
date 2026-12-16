import sharp from 'sharp';
import { fullSourceSchema } from '../../../schemas/brilstash-full';

type ImageReader = (url: string, init: RequestInit) => Promise<Response>;
const maxBytes = 8 * 1024 * 1024;
async function valid(
  url: string,
  read: ImageReader,
  retries = 2
): Promise<boolean> {
  try {
    const res = await read(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (res.status >= 500 && retries > 0) {
      await res.body?.cancel();
      return valid(url, read, retries - 1);
    }
    if (!res.body) return false;
    const reader = res.body.getReader();
    try {
      if (
        res.status !== 200 ||
        !/^image\/(jpeg|webp|png|avif)(;|$)/i.test(
          res.headers.get('content-type') ?? ''
        )
      )
        return false;
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) return false;
        chunks.push(value);
      }
      try {
        const image = sharp(Buffer.concat(chunks), {
          limitInputPixels: 32000000,
        });
        const meta = await image.metadata();
        if (
          !['jpeg', 'png', 'webp', 'heif'].includes(meta.format) ||
          meta.width < 2 ||
          meta.height < 2
        )
          return false;
        await image.resize(8, 8).raw().toBuffer();
        return true;
      } catch {
        return false;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    return retries > 0 ? valid(url, read, retries - 1) : false;
  }
}

// Only try first-party, selection-bound URLs from the scoped SQL export.
export async function resolveImages(input: unknown, read: ImageReader = fetch) {
  const source = fullSourceSchema.parse(input);
  const cache = new Map<string, Promise<boolean>>();
  const pending = source.rows.filter(
    (r) => r.images.length === 0 && r.fallback?.length
  );
  async function worker() {
    for (let row = pending.pop(); row; row = pending.pop()) {
      for (const url of row.fallback ?? []) {
        const result = cache.get(url) ?? valid(url, read);
        cache.set(url, result);
        if (await result) {
          row.images = [url];
          break;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  return source;
}
