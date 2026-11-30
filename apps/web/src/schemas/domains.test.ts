import { describe, expect, it } from 'vitest';
import { createDomainSchema, domainActionSchema } from './domains';

describe('createDomainSchema', () => {
  it('accepts valid hostnames with omitted or explicit isPrimary', () => {
    expect(createDomainSchema.parse({ domain: 'shop.example.com' })).toEqual({
      domain: 'shop.example.com',
    });
    expect(
      createDomainSchema.parse({
        domain: 'a-1.sub.example.co.uk',
        isPrimary: true,
      })
    ).toEqual({
      domain: 'a-1.sub.example.co.uk',
      isPrimary: true,
    });
    expect(
      createDomainSchema.parse({ domain: 'example.com', isPrimary: false })
    ).toEqual({
      domain: 'example.com',
      isPrimary: false,
    });
  });

  it('enforces label-length (63) and total-length (253) hostname boundaries', () => {
    const label63 = 'a'.repeat(63);
    const label64 = 'a'.repeat(64);
    expect(
      createDomainSchema.safeParse({ domain: `${label63}.com` }).success
    ).toBe(true);
    expect(
      createDomainSchema.safeParse({ domain: `${label64}.com` }).success
    ).toBe(false);

    // 61 + 1 + 61 + 1 + 61 + 1 + 63 + 1 + 3 = 253 chars
    const maxValid = `${'a'.repeat(61)}.${'b'.repeat(61)}.${'c'.repeat(61)}.${'d'.repeat(63)}.com`;
    expect(maxValid.length).toBe(253);
    expect(createDomainSchema.safeParse({ domain: maxValid }).success).toBe(
      true
    );

    const tooLong = `${'a'.repeat(62)}.${'b'.repeat(61)}.${'c'.repeat(61)}.${'d'.repeat(63)}.com`;
    expect(tooLong.length).toBe(254);
    expect(createDomainSchema.safeParse({ domain: tooLong }).success).toBe(
      false
    );
  });

  it('rejects malformed hostnames and non-boolean isPrimary values', () => {
    for (const bad of [
      '',
      'localhost',
      '-bad.example.com',
      'bad-.example.com',
      'https://example.com',
      'bad..example.com',
      'example.1',
    ]) {
      expect(createDomainSchema.safeParse({ domain: bad }).success).toBe(false);
    }

    expect(
      createDomainSchema.safeParse({ domain: 'example.com', isPrimary: 'yes' })
        .success
    ).toBe(false);
  });
});

describe('domainActionSchema', () => {
  it('accepts valid update_nameservers and update_lock payloads', () => {
    expect(
      domainActionSchema.parse({
        action: 'update_nameservers',
        data: {
          nameserver1: 'ns1.example.com',
          nameserver2: 'ns2.example.com',
          nameserver3: 'ns3.example.com',
        },
      })
    ).toEqual({
      action: 'update_nameservers',
      data: {
        nameserver1: 'ns1.example.com',
        nameserver2: 'ns2.example.com',
        nameserver3: 'ns3.example.com',
      },
    });

    expect(
      domainActionSchema.parse({
        action: 'update_lock',
        data: { lock: true },
      })
    ).toEqual({
      action: 'update_lock',
      data: { lock: true },
    });
  });

  it('rejects unknown actions and malformed action payloads', () => {
    expect(
      domainActionSchema.safeParse({ action: 'delete_all', data: {} }).success
    ).toBe(false);
    expect(
      domainActionSchema.safeParse({
        action: 'update_nameservers',
        data: { nameserver1: 'ns1.example.com' },
      }).success
    ).toBe(false);
    expect(
      domainActionSchema.safeParse({
        action: 'update_lock',
        data: { lock: 'true' },
      }).success
    ).toBe(false);
  });
});
