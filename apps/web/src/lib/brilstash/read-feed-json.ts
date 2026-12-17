import { BRILSTASH_JSON_MAX_BYTES } from '../../config/brilstash-feed';

const failure = 'BrilStash feed verification failed';
export async function readFeedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error(failure);

  const chunks: Uint8Array[] = [];
  let size = 0;
  let drained = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        drained = true;
        break;
      }
      size += value.byteLength;
      if (size > BRILSTASH_JSON_MAX_BYTES) throw new Error(failure);
      chunks.push(value);
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    );
  } finally {
    if (!drained) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
