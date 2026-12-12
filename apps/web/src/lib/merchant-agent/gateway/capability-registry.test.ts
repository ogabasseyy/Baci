import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UserAccess } from '@/lib/api-auth';
import {
  exportCapabilityCatalog,
  getCapabilityDescriptor,
  listCapabilitiesForSurface,
} from './capability-registry';

const OWNER_ACCESS: UserAccess = {
  merchantId: 'm-1',
  role: 'owner',
  isOwner: true,
  isStaff: false,
  permissions: { full_access: { all: true } },
};

const ORDER_VIEWER_ACCESS: UserAccess = {
  merchantId: 'm-1',
  role: 'viewer',
  isOwner: false,
  isStaff: true,
  permissions: { orders: { view: true } },
};

describe('capability-registry', () => {
  it('exports unique capability IDs and resolves descriptors by ID', () => {
    const catalog = exportCapabilityCatalog();
    const ids = catalog.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(getCapabilityDescriptor('proposePaymentReminder')?.version).toBe(1);
    expect(getCapabilityDescriptor('nonExistent')).toBeUndefined();
  });

  it('exposes restricted capabilities on admin_interactive but never on admin_assistant or external_mcp', () => {
    const interactiveIds = listCapabilitiesForSurface(
      'admin_interactive',
      OWNER_ACCESS
    ).map((c) => c.id);
    const assistantIds = listCapabilitiesForSurface(
      'admin_assistant',
      OWNER_ACCESS
    ).map((c) => c.id);
    const mcpIds = listCapabilitiesForSurface('external_mcp', OWNER_ACCESS).map(
      (c) => c.id
    );

    expect(interactiveIds).toContain('changePayoutBank');
    expect(assistantIds).not.toContain('changePayoutBank');
    expect(assistantIds).not.toContain('approveRefund');
    expect(assistantIds).not.toContain('grantStaffPermissions');
    expect(mcpIds).not.toContain('changePayoutBank');
  });

  it('filters capabilities by staff RBAC permissions', () => {
    const viewerIds = listCapabilitiesForSurface(
      'admin_assistant',
      ORDER_VIEWER_ACCESS
    ).map((c) => c.id);

    expect(viewerIds).toContain('listOrders');
    expect(viewerIds).not.toContain('getDailyBriefing');
    expect(viewerIds).not.toContain('proposeOrderStatusUpdate');
    expect(viewerIds).not.toContain('searchProducts');
  });

  it('keeps SQL is_declared_merchant_agent_outbox_event allowlist in exact sync with TS registry emitsEvents', () => {
    const migrationPath = resolve(
      process.cwd(),
      '../../supabase/migrations/20261207100000_merchant_agent_gateway_outbox_and_spend.sql'
    );
    const sql = readFileSync(migrationPath, 'utf8');
    const fnMatch = sql.match(
      /FUNCTION private\.is_declared_merchant_agent_outbox_event[\s\S]*?\$\$;/
    );
    expect(fnMatch).not.toBeNull();
    const sqlPairs = Array.from(
      (fnMatch?.[0] ?? '').matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g),
      (m) => `${m[1]}:${m[2]}`
    ).sort();
    const tsPairs = exportCapabilityCatalog()
      .flatMap((cap) => cap.emitsEvents.map((evt) => `${cap.id}:${evt}`))
      .sort();
    expect(sqlPairs).toEqual(tsPairs);
  });
});
