// Uses only ephemeral local workerd storage and loopback HTTP. The two JWKS
// endpoints below are intercepted by Miniflare with an ephemeral public key.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Miniflare } from 'miniflare';
import { measureMixedBurst } from './mixed-read-admission-burst.mjs';

const proto = new URL('../', import.meta.url);
const compiled = await build({
  entryPoints: [fileURLToPath(new URL('src/index.ts', proto))],
  format: 'esm',
  target: 'es2022',
  bundle: true,
  platform: 'browser',
  external: ['cloudflare:workers', 'node:*'],
  write: false,
});
const wrangler = JSON.parse(
  await readFile(new URL('wrangler.jsonc', proto), 'utf8')
);
const durableObjects = Object.fromEntries(
  wrangler.durable_objects.bindings.map(({ name, class_name }) => [
    name,
    { className: class_name, useSQLite: true },
  ])
);
const secret = randomUUID();
const { privateKey, publicKey } = await generateKeyPair('RS256', {
  extractable: true,
});
const jwks = {
  keys: [
    { ...(await exportJWK(publicKey)), kid: 'local', alg: 'RS256', use: 'sig' },
  ],
};
const issuer = 'https://example.invalid';
const eventId = 'mixed-local';
const roomId = `${eventId}:room-0000`;
const merchantId = 'merchant-local';
const mf = new Miniflare({
  modules: true,
  host: '127.0.0.1',
  port: 0,
  compatibilityDate: '2026-07-01',
  compatibilityFlags: ['nodejs_compat'],
  script: compiled.outputFiles[0].text,
  durableObjects,
  cache: true,
  bindings: {
    QUIZ_TICKET_SECRET: secret,
    QUIZ_JWT_SECRET: secret,
    QUIZ_EDGE_ADMISSION_ENABLED: 'true',
    QUIZ_PUBLISHED_RANK_READS_ENABLED: 'true',
    QUIZ_APP_CHECK_PROJECT_NUMBER: '123',
    QUIZ_APP_CHECK_APP_IDS: 'local-app',
    SUPABASE_URL: issuer,
  },
  outboundService: (req) => {
    if (
      req.url === `${issuer}/auth/v1/.well-known/jwks.json` ||
      req.url === 'https://firebaseappcheck.googleapis.com/v1/jwks'
    )
      return Response.json(jwks);
    throw new Error('Unexpected outbound request in local rehearsal');
  },
});
const sign = (value) =>
  createHmac('sha256', secret).update(value).digest('base64url');
function envelope(prefix, payload) {
  const input = `${prefix}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${input}.${sign(input)}`;
}
const now = Date.now();
async function actor() {
  const userId = randomUUID();
  const customerId = randomUUID();
  const deviceHash = createHash('sha256').update(userId).digest('hex');
  const pass = {
    eventId,
    merchantId,
    userId,
    customerId,
    deviceHash,
    emailHash: deviceHash,
    deviceBinding: sign(`fingerprint:${deviceHash}`),
    roomId,
    roomIndex: 0,
    leaderboardUsername: 'Synthetic',
    mode: 'live',
    issuedAtMs: now,
    expiresAtMs: now + 300_000,
  };
  const jwt = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'local' })
      .setIssuedAt()
      .setExpirationTime('5m');
  const access = await jwt({ role: 'authenticated' })
    .setSubject(userId)
    .setAudience('authenticated')
    .setIssuer(`${issuer}/auth/v1`)
    .sign(privateKey);
  const appCheck = await jwt({})
    .setSubject('local-app')
    .setAudience('projects/123')
    .setIssuer('https://firebaseappcheck.googleapis.com/123')
    .setJti(randomUUID())
    .sign(privateKey);
  return {
    rankIdentity: { userId, customerId },
    headers: {
      Authorization: `Bearer ${access}`,
      'X-Baci-Quiz-Contract': '2',
      'X-Firebase-AppCheck': appCheck,
      'X-Baci-Quiz-Player-Pass': envelope('bqp1', pass),
      'X-Baci-Quiz-Device-Fingerprint': deviceHash,
    },
    body: {
      acceptedRulesVersion: 'local-v1',
      termsAccepted: true,
      appVersion: '1.0.0',
      platform: 'android',
      checkInRequestId: randomUUID(),
    },
  };
}
async function seed(binding, id, path, body) {
  const ns = await mf.getDurableObjectNamespace(binding);
  const res = await ns
    .get(ns.idFromName(id))
    .fetch(`https://local.internal/internal/${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  if (!res.ok)
    throw Error(`Seed ${binding} failed ${res.status}: ${await res.text()}`);
}
try {
  const url = await mf.ready;
  const slotId = randomUUID();
  await seed('EVENT_COORDINATOR', eventId, 'control-state', {
    eventId,
    snapshot: {
      version: 1,
      updatedAtMs: now,
      sourceConfirmedAtMs: now,
      cancelledEvents: {},
      publishedEvents: {},
      blockedAttemptIds: [],
      blockedCustomerKeys: [],
      revokedTesterKeys: [],
      disqualifiedAttemptIds: [],
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
    },
  });
  await seed('QUIZ_ROOM', roomId, 'init', {
    eventId,
    merchantId,
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'local-v1',
    questionCount: 1,
    timePerQuestionSeconds: 30,
    maxAttempts: 1,
    maxEntrants: null,
    deviceCap: 1,
    admissionSettlementVersion: 'v2_edge_manifest',
    expectedRoomIds: [roomId],
    startsAtMs: now - 1000,
    endsAtMs: now + 300_000,
    status: 'active',
    slots: [
      {
        id: slotId,
        slotIndex: 1,
        active: true,
        variants: [
          {
            id: randomUUID(),
            slotId,
            prompt: 'Synthetic?',
            options: [
              { id: 'a', label: 'A' },
              { id: 'b', label: 'B' },
            ],
            answerKeyHash: createHash('sha256').update('a').digest('hex'),
            active: true,
          },
        ],
      },
    ],
  });
  const waves = [];
  const rankedReaders = [];
  const waveCount = Number(process.argv[2] ?? 8);
  const wavesPerSecond = Number(process.argv[3] ?? 20);
  if (
    !Number.isSafeInteger(waveCount) ||
    waveCount <= 0 ||
    !Number.isFinite(wavesPerSecond) ||
    wavesPerSecond <= 0
  )
    throw Error('Invalid wave count or rate');
  for (let i = 0; i < waveCount; i++) {
    const pre = await actor();
    rankedReaders.push(pre.rankIdentity);
    const res = await fetch(
      new URL(`/api/quiz/events/${eventId}/check-in`, url),
      { method: 'POST', headers: pre.headers, body: JSON.stringify(pre.body) }
    );
    if (!res.ok)
      throw Error(`Pre-admission ${res.status}: ${await res.text()}`);
    const { ticket } = await res.json();
    const readHeaders = { 'X-Baci-Quiz-Ticket': ticket };
    waves.push({
      readHeaders,
      start: {
        headers: readHeaders,
        body: {
          startRequestId: randomUUID(),
          integrityTier: 'device',
          termsAccepted: true,
          acceptedRulesVersion: 'local-v1',
          platform: 'android',
          appVersion: '1.0.0',
        },
      },
      checkIn: await actor(),
    });
  }
  const otherReaders = Array.from({ length: 100 }, () => ({
    userId: randomUUID(),
    customerId: randomUUID(),
  }));
  await seed('LIVE_RANK_INDEX', eventId, 'submit-batch', {
    submissions: [...rankedReaders, ...otherReaders].map((identity, i) => ({
      ...identity,
      eventId,
      merchantId,
      attemptId: randomUUID(),
      score: i,
      elapsedMs: 100,
      submittedAtMs: now,
      attemptStatus: 'submitted',
      leaderboardUsername: `Player ${i}`,
    })),
  });
  // Wait on private pointers directly so the measured Worker caches are cold.
  const replicas = await mf.getDurableObjectNamespace(
    'QUIZ_PUBLISHED_RANK_REPLICA'
  );
  const lastLane = replicas.get(
    replicas.idFromName(JSON.stringify(['rank-manifest', eventId, 15]))
  );
  const deadline = Date.now() + 15_000;
  for (;;) {
    const pointer = await lastLane.fetch(
      `https://projection.internal/internal/latest?eventId=${encodeURIComponent(eventId)}`
    );
    if (pointer.ok) break;
    if (Date.now() >= deadline)
      throw new Error('Local rank projection did not publish');
    await delay(100);
  }
  const report = await measureMixedBurst({
    port: Number(url.port),
    eventId,
    wavesPerSecond,
    maxInFlight: 16,
    waves,
  });
  console.log(
    JSON.stringify(
      {
        ...report,
        runtime: 'isolated-local-workerd',
        rankReadPath: 'published-rank-replicas',
        rankedParticipants: rankedReaders.length + otherReaders.length,
        waves: waveCount,
      },
      null,
      2
    )
  );
  if (
    Object.values(report.routes).some(
      (r) => r.httpFailures || r.transportFailures || r.harnessDrops
    )
  )
    process.exitCode = 1;
} finally {
  await mf.dispose();
}
