import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

export async function startPreviewPostgres(
  docker,
  db,
  network,
  delay = setTimeout
) {
  docker(
    'run',
    '--rm',
    '-d',
    '--name',
    db,
    '--network',
    network,
    '--tmpfs',
    '/var/lib/postgresql/data:rw,size=256m',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    'mirror.gcr.io/library/postgres:17-alpine@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24'
  );
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      docker('exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
      ready = true;
      break;
    } catch {
      if (i < 39) await delay(250);
    }
  }
  assert(ready, 'Disposable database did not become ready');
}
