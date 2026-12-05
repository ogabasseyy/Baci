import { expect } from 'vitest';

type Staged = {
  eventId: string;
  key: string;
  version: number;
  payload: string;
};

export function localProjectionReplicas(eventId: string) {
  const parts = new Map<string, string>();
  const latest = new Map<string, string>();
  const writes: Staged[] = [];
  const paths: URL[] = [];
  let missingRange = false;
  function stage(id: string, staged: Staged) {
    expect(staged.eventId).toBe(eventId);
    writes.push(staged);
    if (staged.key === 'manifest') latest.set(id, staged.payload);
    else
      parts.set(
        JSON.stringify([id, staged.key, staged.version]),
        staged.payload
      );
    return Response.json({ ok: true });
  }
  function respond(id: string, input: string, init?: RequestInit) {
    const url = new URL(input);
    if (url.pathname === '/internal/stage')
      return stage(id, JSON.parse(String(init?.body)) as Staged);
    paths.push(url);
    expect(url.searchParams.get('eventId')).toBe(eventId);
    if (url.pathname === '/internal/latest') {
      const payload = latest.get(id);
      return payload
        ? new Response(payload)
        : new Response(null, { status: 404 });
    }
    expect(url.pathname).toBe('/internal/part');
    const key = url.searchParams.get('key');
    const version = Number(url.searchParams.get('version'));
    if (missingRange && key?.startsWith('range:'))
      return new Response(null, { status: 404 });
    const payload = parts.get(JSON.stringify([id, key, version]));
    return payload
      ? new Response(payload)
      : new Response(null, { status: 404 });
  }
  const namespace = {
    idFromName: (id: string) => id,
    get: (id: string) => ({
      fetch: (input: string, init?: RequestInit) =>
        Promise.resolve(respond(id, input, init)),
    }),
  };
  return {
    namespace,
    writes,
    paths,
    dropRange: () => {
      missingRange = true;
    },
    partReads: () =>
      paths.filter((path) => path.pathname === '/internal/part').length,
  };
}
