import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { readForm } from './read-form.ts';

test('reads split URL-encoded form data and rejects bodies above the byte limit', async () => {
  const body = (...chunks: string[]) =>
    Readable.from(chunks) as unknown as IncomingMessage;
  const accepted = await readForm(
    body('csrf=code&decision=ap', 'prove&name=My+Store')
  );
  assert.deepEqual(
    [...accepted],
    [
      ['csrf', 'code'],
      ['decision', 'approve'],
      ['name', 'My Store'],
    ]
  );
  assert.equal((await readForm(body('x'.repeat(8192)))).size, 1);
  await assert.rejects(
    readForm(body('x'.repeat(8192), 'x')),
    /Request too large/
  );
});
