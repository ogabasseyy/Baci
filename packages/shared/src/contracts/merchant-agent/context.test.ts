import { describe, expect, it } from 'vitest';
import {
  agentNavigateParamsSchema,
  agentScreenContextSchema,
  resolveAgentNavigateHref,
} from './context';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('merchant-agent context contracts', () => {
  it('validates screen context bounds and rejects oversized entityLabel', () => {
    expect(
      agentScreenContextSchema.safeParse({
        surface: 'mobile-admin',
        screen: 'orders',
        entityId: VALID_UUID,
        entityLabel: 'Order #ORD-100',
        timezoneOffsetMinutes: -60,
      }).success
    ).toBe(true);

    expect(
      agentScreenContextSchema.safeParse({
        surface: 'mobile-admin',
        screen: 'orders',
        entityLabel: 'x'.repeat(161),
      }).success
    ).toBe(false);
  });

  it('enforces navigation route allowlisting and required entityId on parameterized routes', () => {
    expect(resolveAgentNavigateHref({ route: '/(admin)/(tabs)/orders' })).toBe(
      '/(admin)/(tabs)/orders'
    );
    expect(
      resolveAgentNavigateHref({
        route: '/(admin)/order/[id]',
        entityId: VALID_UUID,
      })
    ).toBe(`/(admin)/order/${VALID_UUID}`);
    expect(
      agentNavigateParamsSchema.safeParse({ route: '/(admin)/order/[id]' })
        .success
    ).toBe(false);
    expect(
      resolveAgentNavigateHref({ route: 'https://evil.example' })
    ).toBeNull();
  });
});
