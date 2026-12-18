import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { fullInputMaxBytes } from '../config/brilstash-full';
import { rehearseCatalogue } from '../lib/brilstash/full/rehearse';

async function readJson(stream: AsyncIterable<Buffer>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > fullInputMaxBytes) throw Error('Input exceeds staging limit');
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  );
}

let phase =
  'usage: brilstash:stage-full <directory> <--initial|reviewed-digest>';
async function main() {
  const [directory, baseline, ...rest] = process.argv.slice(2);
  if (!directory || rest.length || !baseline)
    throw Error('Expected directory and baseline');
  let previous: unknown;
  if (baseline !== '--initial') {
    if (!/^[0-9a-f]{64}$/.test(baseline)) throw Error('Invalid digest');
    phase = 'baseline read';
    previous = await readJson(
      createReadStream(join(directory, `${baseline}.json`))
    );
    if (
      !previous ||
      typeof previous !== 'object' ||
      !('digest' in previous) ||
      previous.digest !== baseline
    )
      throw Error('Invalid baseline');
  }
  phase = 'source read';
  const input = await readJson(process.stdin);
  phase = 'catalogue validation, HTTP rehearsal or private file creation';
  const report = await rehearseCatalogue(input, directory, previous);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

main().catch(() => {
  process.stderr.write(
    `Full catalogue staging failed at ${phase}. No promotion attempted.\n`
  );
  process.exitCode = 1;
});
