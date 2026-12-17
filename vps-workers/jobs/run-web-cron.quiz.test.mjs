import assert from 'node:assert/strict';
import { it, mock } from 'node:test';
import { buildWebCronUrl, runWebCron } from './run-web-cron.mjs';

it('rejects the retired quiz schedule before any Web request', async () => {
  const baseUrl = 'https://usebaci.com';
  const path = '/api/quiz/finalize';
  const fetchFn = mock.fn(async () => Response.json({}));
  assert.throws(
    () => buildWebCronUrl({ baseUrl, path }),
    /Unsupported web cron path/
  );
  await assert.rejects(
    runWebCron({
      env: { BACI_WEB_BASE_URL: baseUrl, CRON_SECRET: 'test' },
      path,
      fetchFn,
    }),
    /Unsupported web cron path/
  );
  assert.equal(fetchFn.mock.callCount(), 0);
});
