import 'server-only';
import { Buffer } from 'node:buffer';
import { JumiaShopsResponseSchema } from '@/schemas/jumia/shops';

// Match the protected connection epoch's UTF-8 identity limit. Bound the
// recognized shape before Zod can walk it; the response adapter must cap the
// full decoded body bytes and JSON nodes, including unknown fields.
const MAX_IDENTITY_BYTES = 256;
const MAX_SHOPS = 100;
const MAX_TOTAL_CLIENTS = 512;
const MAX_FIELD_LENGTH = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBoundedList(value: unknown, max: number): value is unknown[] {
  return Array.isArray(value) && value.length > 0 && value.length <= max;
}

function isBoundedField(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_FIELD_LENGTH;
}

function isBoundedIdentity(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_IDENTITY_BYTES &&
    !value.includes('\0') &&
    Buffer.byteLength(value) <= MAX_IDENTITY_BYTES &&
    Buffer.from(value).toString() === value
  );
}

/** Checks parsed shop evidence against an already trusted scope; grants no authority. */
export function matchesJumiaPreflightShopEvidence(
  body: unknown,
  expected: Readonly<{ shopId: string; businessClientCode: string }>
): boolean {
  if (
    !isBoundedIdentity(expected.shopId) ||
    !isBoundedIdentity(expected.businessClientCode)
  ) {
    return false;
  }

  let shops = body;
  if (isRecord(body)) {
    // The shared schema strips wrapper metadata. A partial list cannot prove
    // uniqueness, so the proof wrapper cannot contain any such metadata.
    if (!Object.hasOwn(body, 'shops')) return false;
    for (const key in body) {
      if (key !== 'shops') return false;
    }
    shops = body.shops;
  }
  if (!isBoundedList(shops, MAX_SHOPS)) return false;

  let clientsRemaining = MAX_TOTAL_CLIENTS;
  let selected: { shopIndex: number; clientIndex: number } | undefined;
  for (const [shopIndex, shop] of shops.entries()) {
    if (
      !isRecord(shop) ||
      !isBoundedIdentity(shop.id) ||
      !isBoundedField(shop.name) ||
      !isBoundedField(shop.email) ||
      !isBoundedList(shop.businessClients, clientsRemaining)
    ) {
      return false;
    }

    clientsRemaining -= shop.businessClients.length;
    // Match and count raw identities: the shared schema trims these fields.
    const isSelected = shop.id === expected.shopId;
    if (isSelected && selected) return false;
    let exactClientIndex = -1;
    for (const [clientIndex, client] of shop.businessClients.entries()) {
      if (
        !isRecord(client) ||
        !isBoundedIdentity(client.code) ||
        !isBoundedField(client.name) ||
        !isBoundedField(client.countryCode) ||
        (client.countryName !== undefined &&
          !isBoundedField(client.countryName)) ||
        !isBoundedField(client.status) ||
        !isBoundedField(client.shortCode)
      ) {
        return false;
      }
      if (isSelected && client.code === expected.businessClientCode) {
        if (exactClientIndex !== -1) return false;
        exactClientIndex = clientIndex;
      }
    }
    if (isSelected) {
      if (exactClientIndex === -1) return false;
      selected = { shopIndex, clientIndex: exactClientIndex };
    }
  }

  if (!selected) return false;
  const parsed = JumiaShopsResponseSchema.safeParse(shops);
  if (!parsed.success) return false;
  const clients = parsed.data.shops[selected.shopIndex]?.businessClients;
  if (!clients) return false;
  const client = clients[selected.clientIndex];
  return (
    client?.countryCode === 'NG' &&
    client.status === 'active' &&
    clients.every(
      (candidate, index) =>
        index === selected.clientIndex || candidate.status !== 'active'
    )
  );
}
