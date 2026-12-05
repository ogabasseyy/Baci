#!/usr/bin/env node
// Run against an isolated local workerd instance with synthetic provisioned actors.
// node mixed-read-admission-burst.mjs fixtures.json
// Fixture: {port,eventId,wavesPerSecond,maxInFlight,waves:[{readHeaders,start:{headers,body},checkIn:{headers,body}}]}
// Each wave uses its own pre-issued start ticket and an independent new check-in identity.
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export async function measureMixedBurst({
  port,
  eventId,
  wavesPerSecond,
  maxInFlight,
  waves,
}) {
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof eventId !== 'string' ||
    !eventId ||
    !Number.isFinite(wavesPerSecond) ||
    wavesPerSecond <= 0 ||
    !Number.isInteger(maxInFlight) ||
    maxInFlight < 4 ||
    !Array.isArray(waves) ||
    !waves.length
  )
    throw new Error('Invalid mixed burst fixture');
  const root = `http://127.0.0.1:${port}/api/quiz/`;
  const eventPath = `${root}events/${encodeURIComponent(eventId)}`;
  const metrics = new Map(
    ['status', 'live', 'start', 'checkIn'].map((name) => [
      name,
      {
        success: 0,
        httpFailures: 0,
        transportFailures: 0,
        harnessDrops: 0,
        latencies: [],
      },
    ])
  );
  const pending = new Set();
  const started = performance.now();
  async function dispatch(kind, url, init, due) {
    const metric = metrics.get(kind);
    try {
      const response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      await response.arrayBuffer();
      if (response.ok) metric.success++;
      else metric.httpFailures++;
    } catch {
      metric.transportFailures++;
    } finally {
      metric.latencies.push(performance.now() - due);
    }
  }
  for (const [i, wave] of waves.entries()) {
    const due = started + (i * 1000) / wavesPerSecond;
    if (due > performance.now()) await delay(due - performance.now());
    if (pending.size + 4 > maxInFlight || performance.now() - due > 250) {
      for (const metric of metrics.values()) metric.harnessDrops++;
      continue;
    }
    const post = ({ headers, body }) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const requests = [
      ['status', `${eventPath}/status`, {}],
      [
        'live',
        `${root}leaderboard/live?eventId=${encodeURIComponent(eventId)}`,
        { headers: wave.readHeaders },
      ],
      ['start', `${eventPath}/start`, post(wave.start)],
      ['checkIn', `${eventPath}/check-in`, post(wave.checkIn)],
    ];
    for (const [kind, url, init] of requests) {
      const p = dispatch(kind, url, init, due).finally(() => pending.delete(p));
      pending.add(p);
    }
  }
  await Promise.all(pending);
  const durationMs = Math.max(
    (waves.length * 1000) / wavesPerSecond,
    performance.now() - started
  );
  const routes = {};
  for (const [
    kind,
    { success, httpFailures, transportFailures, harnessDrops, latencies },
  ] of metrics) {
    latencies.sort((a, b) => a - b);
    const pct = (p) => latencies[Math.ceil(p * latencies.length) - 1] ?? null;
    routes[kind] = {
      scheduled: waves.length,
      success,
      httpFailures,
      transportFailures,
      harnessDrops,
      achievedRps: (success * 1000) / durationMs,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      p99Ms: pct(0.99),
    };
  }
  return {
    runtime: 'loopback-http',
    offeredRps: 4 * wavesPerSecond,
    durationMs,
    routes,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const report = await measureMixedBurst(
    JSON.parse(await readFile(process.argv[2], 'utf8'))
  );
  console.log(JSON.stringify(report, null, 2));
  if (
    Object.values(report.routes).some(
      (r) => r.httpFailures || r.transportFailures || r.harnessDrops
    )
  )
    process.exitCode = 1;
}
