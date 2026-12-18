import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('only requests live receipts, rotating missing IDs without changing delivery status', async (t) => {
  const filters = [];
  const writes = [];
  const query = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    lt(...pair) {
      filters.push(pair);
      return this;
    },
    gte(...pair) {
      filters.push(pair);
      return this;
    },
    order(...pair) {
      filters.push(pair);
      return this;
    },
    limit() {
      return {
        data: [
          { id: 'missing', ticket_id: 'a' },
          ...Array.from({ length: 999 }, (_, i) => ({
            id: String(i),
            ticket_id: String(i),
          })),
        ],
      };
    },
    update(data) {
      return {
        in(column, ids) {
          writes.push({ data, column, ids });
          return { error: null };
        },
      };
    },
  };
  const client = {
    from(table) {
      assert.equal(table, 'push_notification_tickets');
      return query;
    },
    rpc() {
      return { error: null };
    },
  };
  const modules = new Map([
    ['dotenv', 'export function config(){}'],
    [
      '@supabase/supabase-js',
      'export const createClient=()=>globalThis.receiptClient',
    ],
    [
      'expo-server-sdk',
      "export class Expo {chunkPushNotificationReceiptIds(ids){return [ids]} getPushNotificationReceiptsAsync(ids){return Object.fromEntries(ids.slice(1).map(id=>[id,{status:'ok'}]))}}",
    ],
  ]);
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (!modules.has(name)) return next(name, ctx);
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(modules.get(name))}`,
      };
    },
  });
  globalThis.receiptClient = client;
  t.after(() => {
    hooks.deregister();
    delete globalThis.receiptClient;
  });
  const env = process.env;
  process.env = {
    ...env,
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
  };
  try {
    await import('./push-receipts.mjs');
  } finally {
    process.env = env;
  }
  assert.ok(
    filters.some(
      ([key, value]) =>
        key === 'created_at' &&
        Math.abs(Date.now() - Date.parse(value) - 86400000) < 5000
    )
  );
  assert.ok(
    filters.some(([key, value]) => key === 'checked_at' && value.nullsFirst)
  );
  assert.deepEqual(writes[0].ids, ['missing']);
  assert.equal(writes[0].data.status, undefined);
  assert.ok(writes[0].data.checked_at);
  assert.ok(
    writes
      .slice(1)
      .every((w) => w.ids.length <= 100 && w.data.status === 'delivered')
  );
  assert.equal(new Set(writes.slice(1).flatMap((w) => w.ids)).size, 999);
});
