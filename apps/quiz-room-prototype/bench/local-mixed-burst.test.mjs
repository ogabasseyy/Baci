import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function run(scenario) {
  const support = new URL(
    './local-mixed-burst.test-support.mjs',
    import.meta.url
  );
  const script = fileURLToPath(
    new URL('./local-mixed-burst.mjs', import.meta.url)
  );
  const result = spawnSync(
    process.execPath,
    ['--import', support.href, script, '1', '2'],
    {
      encoding: 'utf8',
      env: { ...process.env, QUIZ_LOCAL_BURST_TEST_CASE: scenario },
      timeout: 10_000,
    }
  );
  assert.ifError(result.error);
  const logs = result.stderr
    .split('\n')
    .filter((line) => line.startsWith('{"operation":'))
    .map((line) => JSON.parse(line));
  return {
    ...result,
    logs,
    operations: logs.map(({ operation }) => operation),
  };
}

test('provisions loopback fixtures, waits for projection and reports a single synthetic wave', () => {
  const result = run('success');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.operations, [
    'runtime',
    'seed',
    'seed',
    'admit',
    'seed',
    'projection',
    'measure',
    'dispose',
  ]);
  const [runtime, control, room, , rank, projection, measured] = result.logs;
  assert.deepEqual(runtime.details, { host: '127.0.0.1', rankOptIn: 'true' });
  assert.equal(control.details.binding, 'EVENT_COORDINATOR');
  assert.equal(room.details.binding, 'QUIZ_ROOM');
  assert.equal(rank.details.binding, 'LIVE_RANK_INDEX');
  assert.equal(rank.details.body.submissions.length, 101);
  assert.deepEqual(JSON.parse(projection.details.id), [
    'rank-manifest',
    'mixed-local',
    15,
  ]);
  assert.equal(measured.details.waves.length, 1);
  assert.equal(
    measured.details.waves[0].readHeaders['X-Baci-Quiz-Ticket'],
    'fixture-ticket'
  );
  assert.equal(measured.details.port, 12345);
  assert.equal(measured.details.wavesPerSecond, 2);
  const report = JSON.parse(result.stdout);
  assert.equal(report.runtime, 'isolated-local-workerd');
  assert.equal(report.rankReadPath, 'published-rank-replicas');
  assert.equal(report.rankedParticipants, 101);
});

test('failed measured routes set a failing exit status and still dispose the runtime', () => {
  const result = run('http-failure');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).routes.live.httpFailures, 1);
  assert.equal(result.operations.at(-1), 'dispose');
});

for (const [scenario, diagnostic] of [
  ['seed-failure', /Seed EVENT_COORDINATOR failed 500/],
  ['projection-timeout', /Local rank projection did not publish/],
]) {
  test(`${scenario} skips measurement and disposes the runtime`, () => {
    const result = run(scenario);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.equal(result.operations.includes('measure'), false);
    assert.equal(result.operations.at(-1), 'dispose');
    assert.equal(result.stdout, '');
  });
}
