import { createHmac } from 'node:crypto';
export const verifierHost = 'verifier.baci-internal.invalid';
export const verifierSignatureHeader = 'x-baci-verifier-signature';
export type VerifierKind = 'build' | 'capture';
export function verifierSignature(
  key: Uint8Array,
  kind: VerifierKind,
  body: string
): string {
  return createHmac('sha256', key)
    .update(`verifier-${kind}/v1\n${body}`)
    .digest('hex');
}

export function isPrivatePort(port: number) {
  return Number.isSafeInteger(port) && port > 0 && port <= 65535;
}
