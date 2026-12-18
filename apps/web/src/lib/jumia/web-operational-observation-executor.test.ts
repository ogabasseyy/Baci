import { expect, it } from 'vitest';
import { createJumiaWebOperationalObservationExecutor } from './web-operational-observation-executor';
import type { JumiaOperationalShopScope } from './web-operational-shops-transport';

const scope: JumiaOperationalShopScope = {
  environment: 'staging',
  merchantId: '00000000-0000-4000-8000-000000000001',
  integrationId: '00000000-0000-4000-8000-000000000002',
  shopId: '00000000-0000-4000-8000-000000000003',
  grantRevision: '7',
  connectionType: 'self_authorization',
  authorizationId: '00000000-0000-4000-8000-000000000004',
  countryCode: 'NG',
  marketplaceKey: "synthetic'; scope text",
};
const opened = {
  leaseId: '00000000-0000-4000-8000-000000000005',
  expiresAt: 1_800_000_015_000,
};
const evidence = {
  ...opened,
  scope,
  shopId: scope.shopId,
  orderCountries: ['NG'],
  stockMarketplace: { marketplaceKey: scope.marketplaceKey, countryCode: 'NG' },
  observedAt: 1_800_000_005_000,
};
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const fsync = 'SHOW fsync';
const open =
  'SELECT jumia_operational_private.open_observation($1::jsonb) AS result';
const record =
  'SELECT jumia_operational_private.record_observation($1::jsonb) AS result';
const unconfirmed = /^Jumia operational observation transaction unconfirmed$/;
const prelude = [[begin], [durability], [fsync]];
const opening = [open, [JSON.stringify(scope)]];
const recording = [record, [JSON.stringify(evidence)]];
type State = 'I' | 'T' | 'E' | null;
type Reply = { command: string; rows: unknown[]; state: State };
type Disposition = 'reuse' | 'discard';
type Step = Reply | (() => Promise<Reply>);
const commands: Step[] = [
  { command: 'BEGIN', rows: [], state: 'T' },
  { command: 'SET', rows: [], state: 'T' },
  { command: 'SHOW', rows: [{ fsync: 'on' }], state: 'T' },
];
const row = (...rows: unknown[]): Reply => ({
  command: 'SELECT',
  rows,
  state: 'T',
});
const selected = (value: unknown) => row({ result: value });
const committed: Reply = { command: 'COMMIT', rows: [], state: 'I' };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferReply() {
  const sent = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<Reply>();
  const step = () => {
    sent.resolve();
    return ack.promise;
  };
  return { sent: sent.promise, resolve: ack.resolve, step };
}

function setup(steps: Step[], initial: State = 'I') {
  let state = initial;
  const calls: unknown[][] = [];
  const dispositions: Disposition[] = [];
  const caller = new AbortController();
  const session = {
    async query(...args: [string, unknown[]?]) {
      const step = steps[calls.length];
      calls.push(args);
      if (!step) throw Error('synthetic unexpected statement');
      const reply = typeof step === 'function' ? await step() : step;
      state = reply.state;
      return { command: reply.command, rows: reply.rows };
    },
    getTransactionStatus: () => state,
    dispose(disposition: Disposition): boolean {
      dispositions.push(disposition);
      return true;
    },
  };
  const acquisitions: AbortSignal[] = [];
  const acquire = async (signal: AbortSignal) => {
    acquisitions.push(signal);
    return session;
  };
  const executor = createJumiaWebOperationalObservationExecutor(acquire);
  return {
    session,
    acquisitions,
    calls,
    dispositions,
    caller,
    open: (input: JumiaOperationalShopScope = scope) =>
      executor.open_observation(input, caller.signal),
    record: (input = evidence) =>
      executor.record_observation(input, caller.signal),
  };
}

const operations = ['open', 'record'] as const;
it.each(
  operations
)('withholds %s evidence until native commit and release, binding the entry snapshot', async (action) => {
  const isOpen = action === 'open';
  const provisionalValue = isOpen ? { ...opened } : true;
  const ack = deferReply();
  const job = setup([...commands, selected(provisionalValue), ack.step]);
  const input = { ...scope };
  const proof = { ...evidence, scope: input, orderCountries: ['NG'] };
  let resolved = false;
  const waiting = isOpen ? job.open(input) : job.record(proof);
  const result = waiting.then((value) => {
    resolved = true;
    expect(job.dispositions).toEqual(['reuse']);
    return value;
  });
  input.grantRevision = '8';
  proof.orderCountries[0] = 'ZA';
  await ack.sent;
  expect(resolved).toBe(false);
  expect(job.dispositions).toEqual([]);
  expect(job.acquisitions).toEqual([job.caller.signal]);
  expect(job.calls).toEqual([
    ...prelude,
    isOpen ? opening : recording,
    ['COMMIT'],
  ]);
  if (typeof provisionalValue === 'object') provisionalValue.expiresAt++;
  ack.resolve(committed);
  const value = isOpen ? opened : true;
  expect(await result).toEqual({ status: 'committed', value });
});

const denials = [null, false] as const;
it.each(
  denials
)('acknowledges exact SQL denial %s as a non-authorizing committed value', async (value) => {
  const job = setup([...commands, selected(value), committed]);
  const response = await (value === null ? job.open() : job.record());
  expect(response).toEqual({ status: 'committed', value });
  expect(job.calls).toHaveLength(5);
  expect(job.calls[4]).toEqual(['COMMIT']);
  expect(job.dispositions).toEqual(['reuse']);
});

const getterColumn = Object.defineProperty({}, 'result', { get: () => opened });
const inheritedLease = Object.create({ leaseId: opened.leaseId });
Object.assign(inheritedLease, { expiresAt: opened.expiresAt, notLeaseId: 1 });
const nil = '00000000-0000-0000-0000-000000000000';
const reserved = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
const invalidExpiry = (expiresAt: unknown) =>
  selected({ ...opened, expiresAt });
const badOpenReplies: [string, Reply][] = [
  ['wrong native tag', { ...selected(opened), command: 'SELECT 1' }],
  ['wrong transaction state', { ...selected(opened), state: 'I' }],
  ['no row', row()],
  ['two rows', row({ result: opened }, { result: opened })],
  ['extra column', row({ result: opened, extra: 1 })],
  ['inherited column', row(Object.create({ result: opened, extra: 1 }))],
  ['accessor column', row(getterColumn)],
  ['extra receipt key', selected({ ...opened, status: 'committed' })],
  ['inherited lease', selected(inheritedLease)],
  ['invalid UUID', selected({ ...opened, leaseId: 'synthetic' })],
  ['nil UUID', selected({ ...opened, leaseId: nil })],
  ['sentinel UUID', selected({ ...opened, leaseId: reserved })],
  ['noninteger expiry', invalidExpiry(1.5)],
  ['unsafe expiry', invalidExpiry(Number.MAX_SAFE_INTEGER + 1)],
  ['string expiry', invalidExpiry(String(opened.expiresAt))],
  ['zero expiry', invalidExpiry(0)],
  ['boolean for open', selected(false)],
];
it.each(
  badOpenReplies
)('discards an open response with %s without invoking another statement', async (_label, reply) => {
  const job = setup([...commands, reply]);
  await expect(job.open()).rejects.toThrow(unconfirmed);
  expect(job.calls).toHaveLength(4);
  expect(job.dispositions).toEqual(['discard']);
});
const wrongBooleans = [null, 'true', 1, { result: true }];
it.each(
  wrongBooleans
)('does not infer record success from %j', async (value) => {
  const job = setup([...commands, selected(value)]);
  await expect(job.record()).rejects.toThrow(unconfirmed);
  expect(job.calls).toHaveLength(4);
  expect(job.dispositions).toEqual(['discard']);
});
const preflightFailures: [Reply, number][] = [
  [{ command: 'BEGIN', rows: [], state: 'I' }, 1],
  [{ command: 'SET', rows: [{}], state: 'T' }, 2],
  [{ command: 'SELECT', rows: [{ fsync: 'on' }], state: 'T' }, 3],
  [{ command: 'SHOW', rows: [{ fsync: 'off' }], state: 'T' }, 3],
];
it.each(
  preflightFailures
)('does not send observation SQL after malformed preflight step %#', async (reply, at) => {
  const job = setup([...commands.slice(0, at - 1), reply]);
  await expect(job.open()).rejects.toThrow(unconfirmed);
  expect(job.calls).toEqual(prelude.slice(0, at));
  expect(job.dispositions).toEqual(['discard']);
});
it.each([
  { ...committed, command: 'ROLLBACK' },
  { ...committed, state: 'T' },
  { ...committed, rows: [{}] },
  async () => {
    throw Error('synthetic secret driver failure');
  },
] satisfies Step[])('does not use another statement or session when COMMIT is unconfirmed (%#)', async (reply) => {
  const job = setup([...commands, selected(true), reply]);
  await expect(job.record()).rejects.toThrow(unconfirmed);
  expect(job.calls).toEqual([...prelude, recording, ['COMMIT']]);
  expect(job.acquisitions).toHaveLength(1);
  expect(job.dispositions).toEqual(['discard']);
});

it('does not acquire on prior cancellation and discards a session arriving after cancellation', async () => {
  const job = setup([]);
  const late = Promise.withResolvers<typeof job.session>();
  const acquired: AbortSignal[] = [];
  const acquire = (signal: AbortSignal) => {
    acquired.push(signal);
    return late.promise;
  };
  const { open_observation: invoke } =
    createJumiaWebOperationalObservationExecutor(acquire);
  await expect(invoke(scope, AbortSignal.abort())).rejects.toThrow(unconfirmed);
  expect(acquired).toEqual([]);
  const waiting = invoke(scope, job.caller.signal);
  job.caller.abort();
  await expect(waiting).rejects.toThrow(unconfirmed);
  expect(job.dispositions).toEqual([]);
  late.resolve(job.session);
  await tick();
  expect(acquired).toEqual([job.caller.signal]);
  expect(job.calls).toEqual([]);
  expect(job.dispositions).toEqual(['discard']);
});
it('discards a non-idle acquisition before sending any statement', async () => {
  const job = setup([], 'T');
  await expect(job.open()).rejects.toThrow(unconfirmed);
  expect(job.calls).toEqual([]);
  expect(job.dispositions).toEqual(['discard']);
});

it('cancels pending COMMIT without waiting for its idle acknowledgement', async () => {
  const pending = deferReply();
  const job = setup([...commands, selected(true), pending.step]);
  const waiting = job.record();
  await pending.sent;
  job.caller.abort();
  await expect(waiting).rejects.toThrow(unconfirmed);
  expect(job.dispositions).toEqual(['discard']);
  pending.resolve(committed);
  await tick();
  expect(job.dispositions).toEqual(['discard']);
  expect(job.calls).toHaveLength(5);
});

const badDispositions =
  'false,void,truthy,throw,late true,late rejection,abort';
it.each(
  badDispositions.split(',')
)('withholds proof on %s disposition', async (mode) => {
  const job = setup([...commands, selected(opened), committed]);
  const late = Promise.withResolvers<boolean>();
  const executor = createJumiaWebOperationalObservationExecutor(async () => ({
    ...job.session,
    dispose(disposition): boolean {
      // Keep the real return outside any spy that might handle its rejection.
      job.dispositions.push(disposition);
      if (mode === 'throw') throw Error('synthetic release failure');
      if (mode === 'abort') {
        job.caller.abort();
        return true;
      }
      if (mode === 'late true' || mode === 'late rejection')
        return late.promise as unknown as boolean;
      if (mode === 'void') return undefined as unknown as boolean;
      if (mode === 'truthy') return 1 as unknown as boolean;
      return false;
    },
  }));
  await expect(
    executor.open_observation(scope, job.caller.signal)
  ).rejects.toThrow(unconfirmed);
  if (mode === 'late true') late.resolve(true);
  if (mode === 'late rejection')
    late.reject(Error('synthetic unmasked late release rejection'));
  await tick();
  expect(job.calls).toHaveLength(5);
  expect(job.dispositions).toEqual(['reuse']);
});
