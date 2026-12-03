import { createServer, type IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { isPrivatePort } from './verifier-wire';

async function requestText(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) throw Error('BODY_BUDGET');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Buffer.concat(chunks)
  );
}

export async function startPilotLoopback(settings: {
  port: number;
  paths: readonly string[];
  maxConcurrent: number;
  inputLimit?: number;
  handle(request: Request, raw: string): Promise<Response>;
}) {
  if (!isPrivatePort(settings.port)) throw Error('INVALID_PILOT_PORT');
  const controllers = new Set<AbortController>();
  const work = new Set<Promise<void>>();
  let closing = false;
  const server = createServer((incoming, outgoing) => {
    if (
      incoming.method !== 'POST' ||
      !settings.paths.includes(incoming.url ?? '')
    ) {
      incoming.resume();
      outgoing.writeHead(404).end();
      return;
    }
    if (closing || controllers.size >= settings.maxConcurrent) {
      incoming.resume();
      outgoing.writeHead(429).end();
      return;
    }
    const controller = new AbortController();
    controllers.add(controller);
    const deadline = setTimeout(() => {
      controller.abort();
      outgoing.destroy();
    }, 290000);
    outgoing.once('close', () => {
      if (!outgoing.writableEnded) controller.abort();
    });
    const run = async () => {
      try {
        const raw = settings.inputLimit
          ? await requestText(incoming, settings.inputLimit)
          : '';
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers))
          if (typeof value === 'string') headers.set(name, value);
        const body = settings.inputLimit ? raw : Readable.toWeb(incoming);
        const init = {
          method: 'POST',
          headers,
          body,
          duplex: 'half' as const,
          signal: controller.signal,
        };
        const request = new Request(
          `https://pilot.internal.invalid${incoming.url}`,
          init as RequestInit
        );
        const result = await settings.handle(request, raw);
        controller.signal.throwIfAborted();
        outgoing.writeHead(result.status, {
          ...Object.fromEntries(result.headers.entries()),
          'cache-control': 'no-store',
        });
        outgoing.end(
          result.body ? Buffer.from(await result.arrayBuffer()) : undefined
        );
      } catch {
        if (!outgoing.destroyed && !outgoing.headersSent)
          outgoing.writeHead(403, { 'cache-control': 'no-store' }).end();
        else outgoing.destroy();
      } finally {
        clearTimeout(deadline);
        controllers.delete(controller);
      }
    };
    const pending = run();
    work.add(pending);
    void pending.finally(() => work.delete(pending));
  });
  server.maxConnections = 32;
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(settings.port, '127.0.0.1', resolve);
  });
  return {
    async close() {
      if (closing) return;
      closing = true;
      for (const controller of controllers) controller.abort();
      const closed = new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      server.closeAllConnections();
      await Promise.all([closed, ...work]);
    },
  };
}
