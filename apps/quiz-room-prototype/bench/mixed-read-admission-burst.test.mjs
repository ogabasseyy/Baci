import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { measureMixedBurst } from './mixed-read-admission-burst.mjs';

test('dispatches all four routes in the same wave and records errors separately', async () => {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push([req.method, req.url]);
    res.writeHead(req.url.endsWith('check-in') ? 403 : 200);
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const report = await measureMixedBurst({
      port: server.address().port,
      eventId: 'sample',
      wavesPerSecond: 1,
      maxInFlight: 4,
      waves: [{ readHeaders: {}, start: { body: {} }, checkIn: { body: {} } }],
    });
    assert.equal(report.routes.status.success, 1);
    assert.equal(report.routes.live.success, 1);
    assert.equal(report.routes.start.success, 1);
    assert.equal(report.routes.checkIn.httpFailures, 1);
    assert.equal(report.routes.checkIn.transportFailures, 0);
    assert.equal(report.routes.checkIn.harnessDrops, 0);
    assert.deepEqual(
      paths.sort(),
      [
        ['GET', '/api/quiz/events/sample/status'],
        ['GET', '/api/quiz/leaderboard/live?eventId=sample'],
        ['POST', '/api/quiz/events/sample/check-in'],
        ['POST', '/api/quiz/events/sample/start'],
      ].sort()
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
