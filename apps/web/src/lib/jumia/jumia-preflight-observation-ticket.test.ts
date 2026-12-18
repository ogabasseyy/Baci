import { describe, expect, it } from 'vitest';
import { parseJumiaPreflightObservationTicket } from './jumia-preflight-observation-ticket';

const enrollment = {
  observationId: '86dd4fdd-d154-473e-9d00-4d150f0c04ce',
  kind: 'enrollment',
  scope: {
    integrationId: 'c74bdfa8-8a28-45a6-8d19-1f601ce85844',
    merchantId: '0f754865-8014-4e8b-890e-fbb1ce85eab5',
    authorizationId: 'b5e48c2a-3a20-4d86-8c96-2a530a767bfe',
    environment: 'staging',
    origin: 'https://vendor-api-staging.jumia.com',
    shopId: ' Shop-Local-É ',
    businessClientCode: ' NG-Client ',
    countryCode: 'NG',
  },
  openedAt: '2024-02-29T23:59:45.0319+00:00',
  expiresAt: '2024-03-01T00:00:15.031900+00:00',
  grantRevision: '1',
};

const acceptedProof = {
  ...enrollment,
  kind: 'accepted-proof',
  scope: {
    ...enrollment.scope,
    environment: 'production',
    origin: 'https://vendor-api.jumia.com',
    batchId: '0917abdc-865a-4a51-9e07-c0e9a60e509d',
    epochId: '7b09b282-d1a5-489c-9eb0-941b4897e4be',
    requestFingerprint: 'a3'.repeat(32),
    sourceDigest: 'c0'.repeat(32),
  },
  openedAt: '2099-12-31T23:59:47Z',
  expiresAt: '2100-01-01T00:00:17.000000Z',
  grantRevision: '9223372036854775807',
};

describe('parseJumiaPreflightObservationTicket', () => {
  it.each([
    ['past enrollment with PostgreSQL UTC fractions', enrollment],
    ['future accepted proof with canonical UTC Z', acceptedProof],
  ])('preserves %s without applying an age check', (_name, ticket) => {
    expect(parseJumiaPreflightObservationTicket(ticket)).toStrictEqual(ticket);
  });

  it('pins an immutable copy of both levels without freezing the input', () => {
    const input = { ...acceptedProof, scope: { ...acceptedProof.scope } };
    const result = parseJumiaPreflightObservationTicket(input);

    expect(result?.kind).toBe('accepted-proof');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result?.scope)).toBe(true);
    input.grantRevision = '2';
    input.scope.shopId = 'Other shop';
    expect(result).toStrictEqual(acceptedProof);
  });

  it.each([
    null,
    [],
    [enrollment],
    JSON.stringify(enrollment),
    { ...enrollment, kind: 'other' },
    { ...enrollment, observationId: undefined },
    { ...enrollment, url: 'https://vendor-api-staging.jumia.com/shops' },
    { ...enrollment, authorization: 'synthetic-grant' },
    { ...enrollment, [Symbol('provenance')]: 'extra' },
    { ...enrollment, scope: { ...enrollment.scope, provenance: 'extra' } },
    {
      ...acceptedProof,
      scope: { ...acceptedProof.scope, accessToken: 'extra' },
    },
    { ...acceptedProof, kind: 'enrollment' },
    { ...enrollment, kind: 'accepted-proof' },
    { ...enrollment, scope: { ...enrollment.scope, batchId: undefined } },
  ])('rejects invalid, augmented, or cross-kind ticket shape: %#', (input) => {
    expect(parseJumiaPreflightObservationTicket(input)).toBeNull();
  });

  it('rejects inherited and hidden fields outside a plain JSON result', () => {
    expect(
      parseJumiaPreflightObservationTicket(Object.create(enrollment))
    ).toBeNull();
    const scope = Object.defineProperty({ ...enrollment.scope }, 'url', {
      value: 'extra',
    });
    expect(
      parseJumiaPreflightObservationTicket({ ...enrollment, scope })
    ).toBeNull();
  });

  it('rejects accessors without invoking them', () => {
    let read = false;
    const scope = {
      ...enrollment.scope,
      get shopId() {
        read = true;
        return enrollment.scope.shopId;
      },
    };
    expect(
      parseJumiaPreflightObservationTicket({ ...enrollment, scope })
    ).toBeNull();
    expect(read).toBe(false);
  });

  it('rejects a proxy even if it wraps a valid ticket', () => {
    const input = new Proxy(enrollment, {});
    expect(parseJumiaPreflightObservationTicket(input)).toBeNull();
  });

  it('rejects a malformed observation ID', () => {
    expect(
      parseJumiaPreflightObservationTicket({
        ...enrollment,
        observationId: 'not-a-uuid',
      })
    ).toBeNull();
  });

  it.each([
    ['integrationId', { ...enrollment.scope, integrationId: 'not-a-uuid' }],
    ['merchantId', { ...enrollment.scope, merchantId: 'not-a-uuid' }],
    ['authorizationId', { ...enrollment.scope, authorizationId: 'not-a-uuid' }],
    [
      'origin mismatch',
      { ...enrollment.scope, origin: acceptedProof.scope.origin },
    ],
    [
      'origin suffix',
      { ...enrollment.scope, origin: `${enrollment.scope.origin}/` },
    ],
    [
      'origin prefix',
      { ...enrollment.scope, origin: ` ${enrollment.scope.origin}` },
    ],
    ['environment', { ...enrollment.scope, environment: 'STAGING' }],
    ['country', { ...enrollment.scope, countryCode: 'ng' }],
    ['blank shop', { ...enrollment.scope, shopId: ' \t' }],
    ['blank client', { ...enrollment.scope, businessClientCode: '' }],
    ['NUL', { ...enrollment.scope, shopId: 'N\0G' }],
    ['lone surrogate', { ...enrollment.scope, businessClientCode: '\ud800' }],
    ['UTF-8 limit', { ...enrollment.scope, shopId: '😀'.repeat(65) }],
  ])('rejects invalid common identity or destination: %s', (_name, scope) => {
    expect(
      parseJumiaPreflightObservationTicket({ ...enrollment, scope })
    ).toBeNull();
  });

  it('preserves exact identifiers at the 256 UTF-8 byte boundary', () => {
    const scope = {
      ...enrollment.scope,
      shopId: '😀'.repeat(64),
      businessClientCode: 'é'.repeat(128),
    };
    expect(
      parseJumiaPreflightObservationTicket({ ...enrollment, scope })?.scope
    ).toStrictEqual(scope);
  });

  it.each([
    { batchId: 'not-a-uuid' },
    { epochId: `${acceptedProof.scope.epochId}\n` },
    { requestFingerprint: 'A3'.repeat(32) },
    { requestFingerprint: 'a'.repeat(63) },
    { sourceDigest: 'g'.repeat(64) },
    { sourceDigest: `${acceptedProof.scope.sourceDigest}\n` },
  ])('rejects invalid proof identity: %#', (patch) => {
    expect(
      parseJumiaPreflightObservationTicket({
        ...acceptedProof,
        scope: { ...acceptedProof.scope, ...patch },
      })
    ).toBeNull();
  });

  it.each([
    1,
    '0',
    '01',
    '+1',
    '-1',
    '1.0',
    '1e2',
    ' 1',
    '1\n',
    '9223372036854775808',
    '10000000000000000000',
  ])('rejects noncanonical or out-of-range grant revision: %j', (grantRevision) => {
    expect(
      parseJumiaPreflightObservationTicket({ ...enrollment, grantRevision })
    ).toBeNull();
  });

  it.each([
    ['2026-01-02T03:04:05+00:00', '2026-01-02T03:04:35+00:00'],
    ['2026-01-02T03:04:05.000001Z', '2026-01-02T03:04:35.000001+00:00'],
  ])('accepts an exact 30-second interval across UTC encodings: %s', (openedAt, expiresAt) => {
    expect(
      parseJumiaPreflightObservationTicket({
        ...enrollment,
        openedAt,
        expiresAt,
      })
    ).toMatchObject({ openedAt, expiresAt });
  });

  it.each([
    [
      'one microsecond long',
      '2026-01-02T03:04:05.000001Z',
      '2026-01-02T03:04:35.000002Z',
    ],
    [
      'one microsecond short',
      '2026-01-02T03:04:05.000002Z',
      '2026-01-02T03:04:35.000001Z',
    ],
    ['reversed', '2026-01-02T03:04:35Z', '2026-01-02T03:04:05Z'],
    [
      'non-UTC offset',
      '2026-01-02T04:04:05+01:00',
      '2026-01-02T04:04:35+01:00',
    ],
    [
      'negative zero offset',
      '2026-01-02T03:04:05-00:00',
      '2026-01-02T03:04:35-00:00',
    ],
    ['no offset', '2026-01-02T03:04:05', '2026-01-02T03:04:35'],
    [
      'space separator',
      '2026-01-02 03:04:05+00:00',
      '2026-01-02 03:04:35+00:00',
    ],
    [
      'sub-microsecond precision',
      '2026-01-02T03:04:05.0000001Z',
      '2026-01-02T03:04:35.0000001Z',
    ],
    ['impossible date', '2026-02-29T03:04:05Z', '2026-02-29T03:04:35Z'],
    [
      'end-of-day normalization',
      '2026-01-02T24:00:00Z',
      '2026-01-03T00:00:30Z',
    ],
    ['trailing newline', '2026-01-02T03:04:05Z\n', '2026-01-02T03:04:35Z'],
    ['year zero', '0000-01-02T03:04:05Z', '0000-01-02T03:04:35Z'],
  ])('rejects a malformed UTC fence: %s', (_name, openedAt, expiresAt) => {
    expect(
      parseJumiaPreflightObservationTicket({
        ...enrollment,
        openedAt,
        expiresAt,
      })
    ).toBeNull();
  });
});
