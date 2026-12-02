import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { verifyCompiledWorkerRelease } from '../../src/lib/experience/verify-worker-release';
import type {
  WorkerReleaseArtifacts,
  WorkerReleaseBinding,
} from '../../src/lib/experience/worker-release-artifacts';
import { workerHexDigestSchema } from '../../src/schemas/experience-worker-release';

const FORMAT = 'baci.durable-worker-release/v1';
const MAX_RECORD_FILE_BYTES = 33554432;
// Worst-case 6x JSON \u00XX expansion of 16 MiB decoded workerCode + clientCode + cssCode + envelope.
const MAX_DECOMPRESSED_PAYLOAD_BYTES = 104 * 1024 * 1024;

/** Owned local storage for verified zero-binding Worker releases. */
export function createDurableWorkerReleaseArtifacts(
  directory: string,
  limits: { maxEntries?: number; maxBytes?: number } = {}
): WorkerReleaseArtifacts {
  const root = resolve(directory);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = lstatSync(root);
  if (
    !dir.isDirectory() ||
    dir.isSymbolicLink() ||
    (dir.mode & 0o077) !== 0 ||
    (process.getuid && dir.uid !== process.getuid())
  ) {
    throw new Error('BUILD_FAILED');
  }
  const maxEntries = limits.maxEntries ?? 256;
  const maxBytes = limits.maxBytes ?? 536870912;
  if (
    !Number.isInteger(maxEntries) ||
    maxEntries < 1 ||
    maxEntries > 256 ||
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 536870912
  ) {
    throw new Error('INVALID_REQUEST');
  }
  const readBounded = (name: string, max: number) => {
    let fd: number | undefined;
    try {
      fd = openSync(
        join(root, name),
        constants.O_RDONLY | constants.O_NOFOLLOW
      );
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.size > max ||
        (stat.mode & 0o077) !== 0 ||
        (process.getuid && stat.uid !== process.getuid())
      ) {
        throw new Error('BUILD_FAILED');
      }
      return readFileSync(fd);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  };
  const immutableWrite = (name: string, bytes: Buffer) => {
    const temp = join(root, `.tmp-${randomUUID()}`);
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      linkSync(temp, join(root, name));
      const directoryFd = openSync(root, constants.O_RDONLY);
      try {
        fsyncSync(directoryFd);
      } finally {
        closeSync(directoryFd);
      }
    } finally {
      unlinkSync(temp);
    }
  };
  if (!existsSync(join(root, 'integrity.key'))) {
    try {
      immutableWrite('integrity.key', randomBytes(32));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const key = readBounded('integrity.key', 32);
  if (key.length !== 32) throw new Error('BUILD_FAILED');
  const identifier = (v: WorkerReleaseBinding) =>
    `${createHash('sha256')
      .update(
        JSON.stringify([v.merchantId, v.buildId, v.buildDigest, v.sourceDigest])
      )
      .digest('hex')}.json`;
  const sign = (payload: string) =>
    createHmac('sha256', key).update(payload).digest('hex');
  const listRecords = () => {
    const records: Array<{ file: string; size: number; mtimeMs: number }> = [];
    for (const file of readdirSync(root)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      let stat: ReturnType<typeof lstatSync>;
      try {
        stat = lstatSync(join(root, file));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error('BUILD_FAILED');
      }
      records.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
    }
    return records;
  };
  const usage = () => {
    const records = listRecords();
    return {
      entries: records.length,
      bytes: records.reduce((sum, r) => sum + r.size, 0),
    };
  };
  const reclaimSpace = (incomingBytes: number) => {
    if (incomingBytes > maxBytes) throw new Error('QUOTA_EXCEEDED');
    const records = listRecords().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let entries = records.length;
    let bytes = records.reduce((sum, r) => sum + r.size, 0);
    for (const rec of records) {
      if (entries < maxEntries && bytes + incomingBytes <= maxBytes) break;
      try {
        unlinkSync(join(root, rec.file));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      entries--;
      bytes -= rec.size;
    }
    if (entries >= maxEntries || bytes + incomingBytes > maxBytes) {
      throw new Error('QUOTA_EXCEEDED');
    }
  };
  const load = (binding: WorkerReleaseBinding) => {
    try {
      const record = JSON.parse(
        readBounded(identifier(binding), MAX_RECORD_FILE_BYTES).toString('utf8')
      ) as {
        payload?: unknown;
        payloadGzip?: unknown;
        signature?: unknown;
      };
      const signedField =
        typeof record.payloadGzip === 'string'
          ? record.payloadGzip
          : typeof record.payload === 'string'
            ? record.payload
            : null;
      if (
        signedField === null ||
        typeof record.signature !== 'string' ||
        !/^[a-f0-9]{64}$/.test(record.signature) ||
        !timingSafeEqual(
          Buffer.from(record.signature, 'hex'),
          Buffer.from(sign(signedField), 'hex')
        )
      ) {
        throw new Error('BUILD_FAILED');
      }
      const decodedPayload =
        typeof record.payloadGzip === 'string'
          ? gunzipSync(Buffer.from(record.payloadGzip, 'base64'), {
              maxOutputLength: MAX_DECOMPRESSED_PAYLOAD_BYTES,
            }).toString('utf8')
          : (record.payload as string);
      const value = JSON.parse(decodedPayload) as {
        format?: unknown;
        binding?: WorkerReleaseBinding;
        release?: unknown;
      };
      if (
        value.format !== FORMAT ||
        !value.binding ||
        (
          ['merchantId', 'buildId', 'buildDigest', 'sourceDigest'] as const
        ).some((k) => value.binding?.[k] !== binding[k])
      ) {
        throw new Error('BUILD_FAILED');
      }
      return verifyCompiledWorkerRelease(value.release);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error('OUTPUT_NOT_RETAINED');
      }
      throw new Error('BUILD_FAILED');
    }
  };
  return {
    read: load,
    retain(input) {
      const release = verifyCompiledWorkerRelease(input.release);
      if (
        !workerHexDigestSchema.safeParse(input.buildDigest).success ||
        !workerHexDigestSchema.safeParse(input.sourceDigest).success
      ) {
        throw new Error('BUILD_FAILED');
      }
      const binding: WorkerReleaseBinding = {
        merchantId: input.merchantId,
        buildId: input.buildId,
        buildDigest: input.buildDigest,
        sourceDigest: input.sourceDigest,
      };
      const name = identifier(binding);
      if (existsSync(join(root, name))) {
        const current = load(binding);
        if (JSON.stringify(current) !== JSON.stringify(release)) {
          throw new Error('BUILD_FAILED');
        }
        return;
      }
      const payload = JSON.stringify({ format: FORMAT, binding, release });
      const payloadGzip = gzipSync(Buffer.from(payload, 'utf8')).toString(
        'base64'
      );
      const bytes = Buffer.from(
        JSON.stringify({ payloadGzip, signature: sign(payloadGzip) })
      );
      reclaimSpace(bytes.length);
      try {
        immutableWrite(name, bytes);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (JSON.stringify(load(binding)) !== JSON.stringify(release)) {
          throw new Error('BUILD_FAILED');
        }
        return;
      }
      const after = usage();
      if (after.entries > maxEntries || after.bytes > maxBytes) {
        unlinkSync(join(root, name));
        throw new Error('QUOTA_EXCEEDED');
      }
    },
  };
}
