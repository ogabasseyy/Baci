import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const migrations = resolve(directory, '..');
const root = mkdtempSync(resolve(tmpdir(), 'baci-merchant-agent-pg-'));
chmodSync(root, 0o700);
const port = '55489';

const PILOT_MERCHANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';

function resolvePgBin(name) {
  const override = process.env.PG_BIN_DIR?.trim();
  if (override) {
    return resolve(override, name);
  }
  const homebrewBin = resolve('/opt/homebrew/bin', name);
  if (existsSync(homebrewBin)) {
    return homebrewBin;
  }
  return name;
}

function run(name, args, input) {
  const bin = resolvePgBin(name);
  const result = spawnSync(bin, args, {
    input,
    encoding: 'utf8',
    timeout: 60000,
  });
  if (result.error) {
    throw new Error(`${bin} failed to launch: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${bin} failed:\n${result.stderr}\n${result.stdout}`);
  }
  return result.stdout;
}

function sql(input) {
  return run(
    'psql',
    ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', root, '-p', port, '-U', 'postgres', '-d', 'postgres'],
    input
  );
}

function createSession(name, sessions) {
  const child = spawn(resolvePgBin('psql'), [
    '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', root, '-p', port, '-U', 'postgres', '-d', 'postgres',
  ]);
  const state = { child, output: '', error: '', closed: false };
  state.done = new Promise((resolvePromise, rejectPromise) => {
    child.stdout.on('data', (chunk) => {
      state.output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      state.error += chunk;
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      state.closed = true;
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${name} exited ${code}: ${state.error}`));
    });
  });
  state.done.catch(() => {});
  child.stdin.write(`SET application_name = '${name}'; SET statement_timeout = '8s';\n`);
  sessions.push(state);
  return state;
}

async function until(predicate, description) {
  const deadline = Date.now() + 6000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting: ${description}`);
    await delay(25);
  }
}

function sqlLastLine(input) {
  return sql(input).trim().split('\n').pop().trim();
}

function waitForLock(waiter, holderApp, waiterApp, expectedLockType = 'any') {
  const lockPredicate =
    expectedLockType === 'advisory'
      ? `
          AND EXISTS (
            SELECT 1
            FROM pg_catalog.pg_locks AS wl
            JOIN pg_catalog.pg_locks AS hl
              ON hl.locktype = 'advisory'
             AND wl.locktype = 'advisory'
             AND hl.database = wl.database
             AND hl.classid = wl.classid
             AND hl.objid = wl.objid
             AND hl.objsubid = wl.objsubid
             AND hl.granted IS TRUE
             AND wl.granted IS FALSE
            JOIN pg_catalog.pg_stat_activity AS h
              ON h.pid = hl.pid
             AND h.application_name = '${holderApp}'
            WHERE wl.pid = w.pid
          )`
      : `
          AND EXISTS (
            SELECT 1 FROM pg_catalog.pg_stat_activity AS h
            WHERE h.application_name = '${holderApp}'
              AND h.pid = ANY(pg_catalog.pg_blocking_pids(w.pid))
          )`;

  return until(
    () => {
      if (waiter.closed) {
        throw new Error(`${waiterApp} closed prematurely: ${waiter.error}\n${waiter.output}`);
      }
      return sql(`
        SELECT 'BLOCKED'
        FROM pg_catalog.pg_stat_activity AS w
        WHERE w.application_name = '${waiterApp}'
          AND w.wait_event_type = 'Lock'
          ${lockPredicate};
      `).includes('BLOCKED');
    },
    `${waiterApp} blocked by ${holderApp} (${expectedLockType})`
  );
}

async function runConcurrencyRaces() {
  const sessions = [];
  const authPrefix = `SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"${OWNER_ID}"}', false); SET ROLE authenticated;\n`;

  try {
    // ------------------------------------------------------------------------
    // RACE 1: Normal self_fulfill_order_with_wallet_release vs Agent selfFulfillOrder
    // ------------------------------------------------------------------------
    const fulfillApprovalId = sqlLastLine(`
      ${authPrefix}
      WITH ord AS (SELECT * FROM public.orders WHERE id = '10000006-1111-4111-8111-111111111111'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('orderId', ord.id::text, 'carrierName', 'Agent Rider') AS v FROM ord),
      expected AS (
        SELECT jsonb_build_object(
          'shipping_status', ord.shipping_status, 'payment_status', ord.payment_status,
          'is_cancelled', false, 'updated_at', ord.updated_at
        ) AS v FROM ord
      )
      SELECT (public.create_merchant_agent_approval(
        '${PILOT_MERCHANT}', 'selfFulfillOrder', args.v, expected.v, '{}'::jsonb, exp.ts,
        public.test_sign_merchant_agent_proof(
          'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object(
            'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
            'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'tool_name', 'selfFulfillOrder'
          )
        )
      )->>'approval_id')
      FROM args, expected, exp;
    `).trim();

    const s1a = createSession('race1_normal_fulfill', sessions);
    s1a.child.stdin.write(`
      ${authPrefix}
      BEGIN;
      SELECT public.self_fulfill_order_with_wallet_release(
        '10000006-1111-4111-8111-111111111111', '{"carrierName":"Normal Rider"}'::jsonb, 'Normal Rider', 'NORM-1'
      );
      SELECT 'NORMAL_FULFILL_READY';
    `);
    await until(() => s1a.output.includes('NORMAL_FULFILL_READY'), 'race1 normal fulfill ready');

    const s1b = createSession('race1_agent_fulfill', sessions);
    s1b.child.stdin.end(`
      ${authPrefix}
      SELECT public.execute_merchant_agent_db_approval(
        '${fulfillApprovalId}', '${PILOT_MERCHANT}', 'race1-key',
        public.test_sign_merchant_agent_proof(
          'execute_db_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${fulfillApprovalId}', 'idempotency_key', 'race1-key', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s1b, 'race1_normal_fulfill', 'race1_agent_fulfill', 'advisory');
    s1a.child.stdin.end('COMMIT;\n');
    await Promise.all([s1a.done, s1b.done]);
    if (!s1b.output.includes('"outcome": "stale"')) {
      throw new Error(`Race 1 expected stale outcome, got: ${s1b.output}`);
    }
    process.stdout.write('PASS RACE 1: self_fulfill_order_with_wallet_release vs agent selfFulfillOrder (0 deadlocks, stale observed)\n');

    // ------------------------------------------------------------------------
    // RACE 2: Normal cancel_order_as_merchant vs Agent updateOrderStatus
    // ------------------------------------------------------------------------
    const cancelApprovalId = sqlLastLine(`
      ${authPrefix}
      WITH ord AS (SELECT * FROM public.orders WHERE id = '10000005-1111-4111-8111-111111111111'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('orderId', ord.id::text, 'targetStatus', 'processing') AS v FROM ord),
      expected AS (
        SELECT jsonb_build_object(
          'shipping_status', ord.shipping_status, 'payment_status', ord.payment_status,
          'is_cancelled', false, 'updated_at', ord.updated_at
        ) AS v FROM ord
      )
      SELECT (public.create_merchant_agent_approval(
        '${PILOT_MERCHANT}', 'updateOrderStatus', args.v, expected.v, '{}'::jsonb, exp.ts,
        public.test_sign_merchant_agent_proof(
          'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object(
            'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
            'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'tool_name', 'updateOrderStatus'
          )
        )
      )->>'approval_id')
      FROM args, expected, exp;
    `).trim();

    const s2a = createSession('race2_normal_cancel', sessions);
    s2a.child.stdin.write(`
      ${authPrefix}
      BEGIN;
      SELECT public.cancel_order_as_merchant('10000005-1111-4111-8111-111111111111', 'Customer cancelled', 'automatic');
      SELECT 'NORMAL_CANCEL_READY';
    `);
    await until(() => s2a.output.includes('NORMAL_CANCEL_READY'), 'race2 normal cancel ready');

    const s2b = createSession('race2_agent_status', sessions);
    s2b.child.stdin.end(`
      ${authPrefix}
      SELECT public.execute_merchant_agent_db_approval(
        '${cancelApprovalId}', '${PILOT_MERCHANT}', 'race2-key',
        public.test_sign_merchant_agent_proof(
          'execute_db_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${cancelApprovalId}', 'idempotency_key', 'race2-key', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s2b, 'race2_normal_cancel', 'race2_agent_status', 'advisory');
    s2a.child.stdin.end('COMMIT;\n');
    await Promise.all([s2a.done, s2b.done]);
    if (!s2b.output.includes('"outcome": "stale"')) {
      throw new Error(`Race 2 expected stale outcome, got: ${s2b.output}`);
    }
    process.stdout.write('PASS RACE 2: cancel_order_as_merchant vs agent updateOrderStatus (0 deadlocks, stale observed)\n');

    // ------------------------------------------------------------------------
    // RACE 3: Normal record_manual_order_payment vs mark_merchant_agent_reminder_dispatched
    // ------------------------------------------------------------------------
    const [remApprovalId, remAttemptId] = sqlLastLine(`
      ${authPrefix}
      WITH ord AS (SELECT * FROM public.orders WHERE id = '10000007-1111-4111-8111-111111111111'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('orderId', ord.id::text) AS v FROM ord),
      expected AS (
        SELECT jsonb_build_object(
          'payment_status', ord.payment_status, 'shipping_status', ord.shipping_status,
          'is_cancelled', false, 'customer_email', ord.customer_email, 'updated_at', ord.updated_at
        ) AS v FROM ord
      ),
      created AS (
        SELECT (public.create_merchant_agent_approval(
          '${PILOT_MERCHANT}', 'sendPaymentReminder', args.v, expected.v, '{}'::jsonb, exp.ts,
          public.test_sign_merchant_agent_proof(
            'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
            jsonb_build_object(
              'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
              'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
              'tool_name', 'sendPaymentReminder'
            )
          )
        )->>'approval_id')::uuid AS id
        FROM args, expected, exp
      ),
      begun AS (
        SELECT created.id AS approval_id,
          public.begin_merchant_agent_reminder_dispatch(
            created.id, '${PILOT_MERCHANT}', 'race3-key', 'https://pilot.test/pay/7', NULL,
            public.test_sign_merchant_agent_proof(
              'begin_reminder', '${PILOT_MERCHANT}', '${OWNER_ID}',
              jsonb_build_object(
                'approval_id', created.id::text, 'dva_summary', NULL,
                'idempotency_key', 'race3-key', 'merchant_id', '${PILOT_MERCHANT}',
                'payment_link', 'https://pilot.test/pay/7'
              )
            )
          ) AS res
        FROM created
      )
      SELECT approval_id::text || '|' || (res->>'attempt_id') FROM begun;
    `).trim().split('|');

    const s3a = createSession('race3_manual_payment', sessions);
    s3a.child.stdin.write(`
      ${authPrefix}
      BEGIN;
      SELECT public.record_manual_order_payment(
        '${PILOT_MERCHANT}', '10000007-1111-4111-8111-111111111111',
        60000, 'NGN', 'REF-RACE-3', 'Paid in store', '{"payment_method":"cash"}'::jsonb, 'pay-race-3'
      );
      SELECT 'PAYMENT_READY';
    `);
    await until(() => s3a.output.includes('PAYMENT_READY'), 'race3 manual payment ready');

    const s3b = createSession('race3_reminder_admit', sessions);
    s3b.child.stdin.end(`
      ${authPrefix}
      SELECT public.mark_merchant_agent_reminder_dispatched(
        '${remApprovalId}', '${PILOT_MERCHANT}', '${remAttemptId}',
        public.test_sign_merchant_agent_proof(
          'mark_reminder_dispatched', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${remApprovalId}', 'attempt_id', '${remAttemptId}', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s3b, 'race3_manual_payment', 'race3_reminder_admit', 'advisory');
    s3a.child.stdin.end('COMMIT;\n');
    await Promise.all([s3a.done, s3b.done]);
    if (!s3b.output.includes('"admitted": false') || !s3b.output.includes('"reason": "stale_state"')) {
      throw new Error(`Race 3 expected admitted:false stale_state, got: ${s3b.output}`);
    }
    process.stdout.write('PASS RACE 3: record_manual_order_payment vs mark_merchant_agent_reminder_dispatched (0 deadlocks, stale blocked)\n');

    // ------------------------------------------------------------------------
    // RACE 4: Actual save_mobile_admin_product_with_variants vs Agent adjustProductStockOrPrice
    // ------------------------------------------------------------------------
    const prodApprovalId = sqlLastLine(`
      ${authPrefix}
      WITH prod AS (SELECT * FROM public.products WHERE id = 'f1111111-1111-4111-8111-111111111111'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('productId', prod.id::text, 'newStock', 30) AS v FROM prod),
      expected AS (
        SELECT jsonb_build_object(
          'price', prod.price, 'stock_quantity', prod.stock_quantity,
          'manage_stock', prod.manage_stock, 'inventory_tracking_policy', prod.inventory_tracking_policy,
          'updated_at', prod.updated_at
        ) AS v FROM prod
      )
      SELECT (public.create_merchant_agent_approval(
        '${PILOT_MERCHANT}', 'adjustProductStockOrPrice', args.v, expected.v, '{}'::jsonb, exp.ts,
        public.test_sign_merchant_agent_proof(
          'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object(
            'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
            'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'tool_name', 'adjustProductStockOrPrice'
          )
        )
      )->>'approval_id')
      FROM args, expected, exp;
    `).trim();

    const s4a = createSession('race4_mobile_save', sessions);
    s4a.child.stdin.write(`
      ${authPrefix}
      BEGIN;
      SELECT public.save_mobile_admin_product_with_variants(
        '${PILOT_MERCHANT}', 'f1111111-1111-4111-8111-111111111111',
        '{"price":28000,"stock_quantity":14}'::jsonb, '[]'::jsonb, 'legacy'
      );
      SELECT 'MOBILE_SAVE_READY';
    `);
    await until(() => s4a.output.includes('MOBILE_SAVE_READY'), 'race4 mobile product save ready');

    const s4b = createSession('race4_agent_adjust', sessions);
    s4b.child.stdin.end(`
      ${authPrefix}
      SELECT public.execute_merchant_agent_db_approval(
        '${prodApprovalId}', '${PILOT_MERCHANT}', 'race4-key',
        public.test_sign_merchant_agent_proof(
          'execute_db_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${prodApprovalId}', 'idempotency_key', 'race4-key', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s4b, 'race4_mobile_save', 'race4_agent_adjust');
    s4a.child.stdin.end('COMMIT;\n');
    await Promise.all([s4a.done, s4b.done]);
    if (!s4b.output.includes('"outcome": "stale"')) {
      throw new Error(`Race 4 expected stale outcome, got: ${s4b.output}`);
    }
    process.stdout.write('PASS RACE 4: save_mobile_admin_product_with_variants vs agent adjustProductStockOrPrice (0 deadlocks, stale observed)\n');

    // ------------------------------------------------------------------------
    // RACE 5: Actual restock_variant_inventory_units vs Agent price-only on hidden-anchor serialized product
    // ------------------------------------------------------------------------
    const serPriceApprovalId = sqlLastLine(`
      ${authPrefix}
      WITH prod AS (SELECT * FROM public.products WHERE id = 'f3333333-3333-4333-8333-333333333333'),
      anchor AS (SELECT * FROM public.product_variants WHERE id = 'a3333333-3333-4333-8333-333333333333'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('productId', prod.id::text, 'newPrice', 475000) AS v FROM prod),
      expected AS (
        SELECT jsonb_build_object(
          'price', prod.price, 'stock_quantity', prod.stock_quantity,
          'manage_stock', prod.manage_stock, 'inventory_tracking_policy', prod.inventory_tracking_policy,
          'updated_at', prod.updated_at,
          'anchor_variant_id', anchor.id::text, 'anchor_policy', anchor.inventory_tracking_policy,
          'anchor_updated_at', anchor.updated_at
        ) AS v FROM prod, anchor
      )
      SELECT (public.create_merchant_agent_approval(
        '${PILOT_MERCHANT}', 'adjustProductStockOrPrice', args.v, expected.v, '{}'::jsonb, exp.ts,
        public.test_sign_merchant_agent_proof(
          'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object(
            'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
            'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'tool_name', 'adjustProductStockOrPrice'
          )
        )
      )->>'approval_id')
      FROM args, expected, exp;
    `).trim();

    const s5a = createSession('race5_restock_units', sessions);
    s5a.child.stdin.write(`
      ${authPrefix}
      BEGIN;
      SELECT public.restock_variant_inventory_units(
        '${PILOT_MERCHANT}', 'f3333333-3333-4333-8333-333333333333',
        '[{"imei":"444444444444444"}]'::jsonb, NULL, NULL, 'd1111111-1111-4111-8111-111111111111'
      );
      SELECT 'RESTOCK_READY';
    `);
    await until(() => s5a.output.includes('RESTOCK_READY'), 'race5 restock ready');

    const s5b = createSession('race5_agent_price', sessions);
    s5b.child.stdin.end(`
      ${authPrefix}
      SELECT public.execute_merchant_agent_db_approval(
        '${serPriceApprovalId}', '${PILOT_MERCHANT}', 'race5-key',
        public.test_sign_merchant_agent_proof(
          'execute_db_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${serPriceApprovalId}', 'idempotency_key', 'race5-key', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s5b, 'race5_restock_units', 'race5_agent_price');
    s5a.child.stdin.end('COMMIT;\n');
    await Promise.all([s5a.done, s5b.done]);
    if (!s5b.output.includes('"outcome": "executed"')) {
      throw new Error(`Race 5 expected clean serialized execution, got: ${s5b.output}`);
    }
    process.stdout.write('PASS RACE 5: restock_variant_inventory_units vs agent price-only update (0 deadlocks, clean serialization)\n');

    // ------------------------------------------------------------------------
    // RACE 6: Web UPDATE public.products vs Agent adjustProductStockOrPrice
    // ------------------------------------------------------------------------
    const webApprovalId = sqlLastLine(`
      ${authPrefix}
      WITH prod AS (SELECT * FROM public.products WHERE id = 'f1111111-1111-4111-8111-111111111111'),
      exp AS (SELECT now() + interval '5 minutes' AS ts),
      args AS (SELECT jsonb_build_object('productId', prod.id::text, 'newPrice', 29000) AS v FROM prod),
      expected AS (
        SELECT jsonb_build_object(
          'price', prod.price, 'stock_quantity', prod.stock_quantity,
          'manage_stock', prod.manage_stock, 'inventory_tracking_policy', prod.inventory_tracking_policy,
          'updated_at', prod.updated_at
        ) AS v FROM prod
      )
      SELECT (public.create_merchant_agent_approval(
        '${PILOT_MERCHANT}', 'adjustProductStockOrPrice', args.v, expected.v, '{}'::jsonb, exp.ts,
        public.test_sign_merchant_agent_proof(
          'create_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object(
            'args_json', args.v, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', expected.v,
            'expires_at', to_char(exp.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'tool_name', 'adjustProductStockOrPrice'
          )
        )
      )->>'approval_id')
      FROM args, expected, exp;
    `).trim();

    const s6a = createSession('race6_web_update', sessions);
    s6a.child.stdin.write(`
      BEGIN;
      UPDATE public.products SET price = 31000, updated_at = now() + interval '2 seconds'
      WHERE id = 'f1111111-1111-4111-8111-111111111111';
      SELECT 'WEB_UPDATE_READY';
    `);
    await until(() => s6a.output.includes('WEB_UPDATE_READY'), 'race6 web update ready');

    const s6b = createSession('race6_agent_price', sessions);
    s6b.child.stdin.end(`
      ${authPrefix}
      SELECT public.execute_merchant_agent_db_approval(
        '${webApprovalId}', '${PILOT_MERCHANT}', 'race6-key',
        public.test_sign_merchant_agent_proof(
          'execute_db_approval', '${PILOT_MERCHANT}', '${OWNER_ID}',
          jsonb_build_object('approval_id', '${webApprovalId}', 'idempotency_key', 'race6-key', 'merchant_id', '${PILOT_MERCHANT}')
        )
      );
    `);
    await waitForLock(s6b, 'race6_web_update', 'race6_agent_price');
    s6a.child.stdin.end('COMMIT;\n');
    await Promise.all([s6a.done, s6b.done]);
    if (!s6b.output.includes('"outcome": "stale"')) {
      throw new Error(`Race 6 expected stale outcome, got: ${s6b.output}`);
    }
    process.stdout.write('PASS RACE 6: Web UPDATE public.products vs agent adjustProductStockOrPrice (0 deadlocks, stale observed)\n');
  } finally {
    for (const s of sessions) {
      if (!s.closed) s.child.kill('SIGTERM');
    }
    await Promise.allSettled(sessions.map((s) => s.done));
  }
}

let running = false;
try {
  run('initdb', ['-D', resolve(root, 'data'), '-U', 'postgres', '--auth=trust', '--no-locale']);
  run('pg_ctl', [
    '-D', resolve(root, 'data'),
    '-l', resolve(root, 'postgres.log'),
    '-o', `-k ${root} -p ${port} -c listen_addresses='' -c max_connections=20 -c shared_buffers=32MB`,
    '-w', 'start',
  ]);
  running = true;

  // 1. Load minimal fixture schema + seed data
  sql(readFileSync(resolve(directory, 'merchant-agent-native-fixture.sql'), 'utf8'));

  // 2. Load REAL upstream origin/main RPCs verbatim
  const canonicalSrc = readFileSync(resolve(migrations, '20260828040000_bind_transaction_discount_proof_payload.sql'), 'utf8');
  sql(canonicalSrc.slice(0, canonicalSrc.indexOf('CREATE OR REPLACE FUNCTION private.sanitize_')));

  sql(readFileSync(resolve(migrations, '20260705143000_align_staff_permission_all_grants.sql'), 'utf8'));

  const serSrc = readFileSync(resolve(migrations, '20260615181534_serialized_variant_inventory.sql'), 'utf8');
  const effStart = serSrc.indexOf('CREATE OR REPLACE FUNCTION public.get_effective_inventory_tracking_policy(');
  const effEnd = serSrc.indexOf('$$;', effStart) + 3;
  sql(serSrc.slice(effStart, effEnd));

  const restockStart = serSrc.indexOf('CREATE OR REPLACE FUNCTION private.restock_variant_inventory_units(');
  const restockEnd = serSrc.indexOf('CREATE OR REPLACE FUNCTION private.list_variant_inventory_units(', restockStart);
  sql(serSrc.slice(restockStart, restockEnd));
  // Load the exact production EXECUTE grants from 20260615181534_serialized_variant_inventory.sql
  sql('REVOKE ALL ON FUNCTION public.restock_variant_inventory_units(uuid, uuid, jsonb, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;');
  sql('GRANT EXECUTE ON FUNCTION public.restock_variant_inventory_units(uuid, uuid, jsonb, uuid, text, uuid) TO authenticated, service_role;');
  sql('REVOKE ALL ON FUNCTION private.restock_variant_inventory_units(uuid, uuid, jsonb, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;');
  sql('GRANT EXECUTE ON FUNCTION private.restock_variant_inventory_units(uuid, uuid, jsonb, uuid, text, uuid) TO authenticated, service_role;');

  sql(readFileSync(resolve(migrations, '20260727185139_preserve_exact_product_identifier_case.sql'), 'utf8'));
  const cacheRevSrc = readFileSync(resolve(migrations, '20260911100000_add_storefront_comparison_revisions.sql'), 'utf8');
  const cacheStart = cacheRevSrc.indexOf('CREATE OR REPLACE FUNCTION public.enqueue_storefront_cache_targets(');
  const cacheEnd = cacheRevSrc.indexOf('$$;', cacheStart) + 3;
  sql(cacheRevSrc.slice(cacheStart, cacheEnd));

  sql(readFileSync(resolve(migrations, '20261127090300_platform_funded_gigl_shipping_self_fulfill.sql'), 'utf8'));

  const cancelSrc = readFileSync(resolve(migrations, '20261121190140_paid_order_amendment_cancellation.sql'), 'utf8');
  const cancelStart = cancelSrc.indexOf('CREATE OR REPLACE FUNCTION public.cancel_order_as_merchant(');
  const cancelEnd = cancelSrc.indexOf('CREATE FUNCTION private.reverse_paid_order_amendment(', cancelStart);
  sql(cancelSrc.slice(cancelStart, cancelEnd));
  sql('GRANT EXECUTE ON FUNCTION public.cancel_order_as_merchant(uuid, text, text) TO authenticated;');

  sql(readFileSync(resolve(migrations, '20260710213000_harden_manual_payment_idempotency.sql'), 'utf8'));
  sql(readFileSync(resolve(migrations, '20260702063638_restore_mobile_admin_product_rpc_contract.sql'), 'utf8'));

  // 3. Load NEW Phase 1 Merchant Agent migration
  sql(
    readFileSync(
      resolve(
        migrations,
        '20261130070500_merchant_agent_approvals_and_idempotent_writes.sql'
      ),
      'utf8'
    )
  );

  // 4. Execute SQL security & atomicity suite
  const secResult = spawnSync(
    resolvePgBin('psql'),
    ['-X', '-v', 'ON_ERROR_STOP=1', '-h', root, '-p', port, '-U', 'postgres', '-d', 'postgres', '-f', resolve(directory, 'merchant_agent_security_and_atomicity.sql')],
    { encoding: 'utf8', timeout: 60000 }
  );
  if (secResult.error) {
    throw new Error(`psql failed to launch: ${secResult.error.message}`);
  }
  if (secResult.status !== 0) {
    throw new Error(`Security/atomicity SQL tests failed:\n${secResult.stderr}\n${secResult.stdout}`);
  }
  process.stdout.write(secResult.stderr);

  // 5. Execute two-session concurrency races
  await runConcurrencyRaces();

  process.stdout.write('\nALL MERCHANT AGENT POSTGRES SECURITY, ATOMICITY & CONCURRENCY TESTS PASSED!\n');
} finally {
  if (running) run('pg_ctl', ['-D', resolve(root, 'data'), '-m', 'fast', '-w', 'stop']);
  rmSync(root, { recursive: true, force: true });
}
