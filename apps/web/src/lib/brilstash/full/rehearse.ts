import { randomBytes, randomUUID } from 'node:crypto';
import { link, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { resolveImages } from './resolve-images';
import { createFullFeed } from './serve';
import { stageFullCatalogue } from './stage';
import { verifyFullFeed } from './verify';

// Bind only for the duration of this dry run. Neither the key nor a URL
// reaches the operator report, disk or partner infrastructure.
export async function rehearseCatalogue(
  input: unknown,
  directory: string,
  previous?: unknown
) {
  const stage = stageFullCatalogue(await resolveImages(input), previous);
  const token = randomBytes(32).toString('base64url');
  const serve = createFullFeed(stage, token);
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' || !req.url?.startsWith('/')) {
        res.writeHead(405).end();
        return;
      }
      const response = serve(
        new Request(`http://127.0.0.1${req.url}`, {
          headers: {
            authorization: req.headers.authorization ?? '',
            ...(typeof req.headers['x-catalogue-digest'] === 'string'
              ? { 'X-Catalogue-Digest': req.headers['x-catalogue-digest'] }
              : {}),
          },
        })
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.destroy();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw Error('No local listener');
    const receipt = await verifyFullFeed(
      stage,
      token,
      (req) => fetch(req),
      `http://127.0.0.1:${address.port}`
    );
    const output = join(directory, `${stage.digest}.json`);
    const temporary = join(directory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(stage), {
        mode: 0o600,
        flag: 'wx',
      });
      await link(temporary, output);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
    const exclusions: Record<string, number> = {};
    for (const row of stage.rejected)
      exclusions[row.code] = (exclusions[row.code] ?? 0) + 1;
    return {
      ...receipt,
      digest: stage.digest,
      sourceTime: stage.sourceTime,
      belowFloor: stage.belowFloor,
      exclusions,
    };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
