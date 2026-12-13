import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('keeps request-level telemetry disabled for ticket URLs', () => {
  const config = JSON.parse(
    readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8')
  );
  assert.equal(config.logpush, false);
  assert.equal(config.observability.enabled, false);
  assert.equal(config.observability.logs.enabled, false);
  assert.equal(config.observability.logs.invocation_logs, false);
  assert.equal(config.observability.traces.enabled, false);
  assert.equal(config.tail_consumers?.length ?? 0, 0);
});
