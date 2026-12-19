import assert from 'node:assert/strict';

export function createFixtureDb({
  data,
  writes,
  integrations,
  oauthStock,
  deny,
  getFixture,
}) {
  const db = {
    from(table) {
      if (table === 'marketplace_integrations')
        integrations[0].sync_config.stock = oauthStock();
      if (!Object.hasOwn(data, table)) deny(`database table ${table}`);
      const filters = [];
      let countRequested = false;
      let operation = 'select';
      let payload;
      const execute = (single = false) => {
        if (operation !== 'select')
          writes.push({ table, operation, payload, filters });
        const rows = data[table].filter((row) =>
          filters.every(({ match }) => match(row))
        );
        if (operation === 'update' && table === 'marketplace_integrations') {
          for (const row of rows) Object.assign(row, payload);
        }
        if (operation === 'insert' && table === 'orders') {
          return {
            data: { ...payload, id: `canonical-${payload.external_id}` },
            error: null,
          };
        }
        if (['jumia_orders', 'jumia_edge_expo_delivery'].includes(table)) {
          if (operation === 'update')
            for (const row of rows) Object.assign(row, payload);
          if (operation === 'upsert')
            for (const row of [payload].flat()) {
              const old = data[table].find(
                (item) =>
                  item.merchant_id === row.merchant_id &&
                  item.jumia_order_id === row.jumia_order_id
              );
              if (!old)
                data[table].push({
                  state: 'ready',
                  attempt_id: null,
                  tickets: null,
                  ...row,
                });
              else if (table === 'jumia_orders') Object.assign(old, row);
            }
        }
        const selected = single ? (rows[0] ?? null) : rows;
        return {
          data: structuredClone(selected),
          error: null,
          count: countRequested ? rows.length : null,
        };
      };
      const query = {
        limit: () => query,
        select(_columns, options) {
          countRequested = options?.count === 'exact';
          return query;
        },
        match(scope) {
          for (const [column, value] of Object.entries(scope))
            query.eq(column, value);
          return query;
        },
        is(column, value) {
          assert.equal(value, null);
          return query.eq(column, value);
        },
        eq(column, value) {
          filters.push({
            column,
            value,
            match: (row) =>
              (column === 'sync_config'
                ? JSON.stringify(row[column])
                : row[column]) === value,
          });
          return query;
        },
        neq(column, value) {
          filters.push({
            column,
            value,
            match: (row) => row[column] !== value,
          });
          return query;
        },
        in(column, value) {
          filters.push({
            column,
            value,
            match: (row) => value.includes(row[column]),
          });
          return query;
        },
        insert(value) {
          operation = 'insert';
          payload = value;
          return query;
        },
        update(value) {
          operation = 'update';
          payload = value;
          return query;
        },
        upsert(value) {
          operation = 'upsert';
          payload = value;
          return query;
        },
        returns: () => query,
        single: () => Promise.resolve(execute(true)),
        maybeSingle: () => Promise.resolve(execute(true)),
        // biome-ignore lint/suspicious/noThenProperty: Supabase's fluent query is intentionally thenable.
        then: (resolve) => resolve(execute()),
      };
      return query;
    },
    rpc(name, payload) {
      if (name === 'reserve_jumia_legacy_order_slot') {
        assert.equal(payload.p_worker, 'edge');
        getFixture().reservations.push(payload);
        return {
          retry(enabled) {
            assert.equal(enabled, false);
            return this;
          },
          abortSignal() {
            return Promise.resolve({
              data: getFixture().slots.shift() ?? getFixture().allowSlot,
              error: getFixture().slotError,
            });
          },
        };
      }
      if (name !== 'replace_order_items') deny(`database RPC ${name}`);
      writes.push({ table: name, operation: 'rpc', payload });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return db;
}
