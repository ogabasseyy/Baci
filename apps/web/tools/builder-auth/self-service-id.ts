import { createHash } from 'node:crypto';
// RFC 9562 UUIDv5. This is a retry key, never authorization evidence.
export function selfServiceId(namespace: string, actor: string) {
  const bytes = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update(`baci-builder:${actor.toLowerCase()}`)
    .digest();
  bytes.writeUInt8((bytes.readUInt8(6) & 15) | 80, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 63) | 128, 8);
  const hex = bytes.subarray(0, 16).toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
