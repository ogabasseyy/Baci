import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { vi } from 'vitest';

export const operator = '/etc/baci-builder-pilot';
export const prior = '/var/lib/baci-builder-auth';
export const state = '/var/lib/baci-builder-pilot';
export const config = join(state, 'config');
export const runnerConfigDirectory = join(state, 'runner-config');
export const verifierConfigDirectory = join(state, 'verifier-config');
export const pin = '/opt/baci-experience-builder-pilot/pin.json';

export const actorUserId = '11111111-1111-4111-8111-111111111111';
export const merchantId = '22222222-2222-4222-8222-222222222222';
export const brokerDb =
  'postgresql://baci_builder_auth_login.synthetic:broker-password@db.example.test:5432/postgres';
export const verifierDb =
  'postgresql://baci_experience_verifier_login.synthetic:verifier-password@db.example.test:5432/postgres';
export const upstream = {
  issuer: 'https://project.example.test/auth/v1',
  clientId: 'synthetic-upstream',
  clientSecret: 'synthetic-upstream-secret',
};
export const authInput = {
  actorUserId,
  merchantId,
  callback: 'https://chatgpt.com/connector_platform_oauth_redirect',
  publishableKey: 'sb_publishable_synthetic',
  connectionTtlSeconds: 86400,
};
export const syntheticCa = 'synthetic-ca-content\n';

export function createProvisioningFixture() {
  const root = fs.mkdtempSync(join(tmpdir(), 'baci-pilot-provisioning-'));
  const ownerByPath = new Map();
  const physicalPath = (logical) => {
    if (logical.split('/').includes('..')) {
      throw Error('Unexpected path outside the provisioning fixture');
    }
    if (logical === root || logical.startsWith(`${root}/`)) return logical;
    if (
      ![operator, prior, state, dirname(pin)].some(
        (base) => logical === base || logical.startsWith(`${base}/`)
      )
    ) {
      throw Error('Unexpected path outside the provisioning fixture');
    }
    return join(root, logical);
  };
  const owner = (logical) => ownerByPath.get(physicalPath(logical)) ?? [0, 0];
  const mkdir = (logical, uid = 0, gid = 0) => {
    fs.mkdirSync(physicalPath(logical), { recursive: true, mode: 0o700 });
    ownerByPath.set(physicalPath(logical), [uid, gid]);
  };
  const write = (logical, value, mode = 0o600, uid = 0, gid = 0) => {
    const data = typeof value === 'string' ? value : JSON.stringify(value);
    fs.writeFileSync(physicalPath(logical), data, { mode });
    fs.chmodSync(physicalPath(logical), mode);
    ownerByPath.set(physicalPath(logical), [uid, gid]);
  };
  const read = (logical) => fs.readFileSync(physicalPath(logical), 'utf8');
  const stat = (logical) => {
    const value = fs.lstatSync(physicalPath(logical));
    const [uid, gid] = owner(logical);
    return Object.assign(value, { uid, gid });
  };
  const list = (logical) => fs.readdirSync(physicalPath(logical));
  const run = async (load, uid = 0) => {
    const previousExitCode = process.exitCode;
    const caller = vi.spyOn(process, 'getuid').mockReturnValue(uid);
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.resetModules();
    vi.doMock('node:fs', () => ({
      chmodSync: (path, mode) => fs.chmodSync(physicalPath(path), mode),
      chownSync: (path, uid, gid) => {
        ownerByPath.set(physicalPath(path), [uid, gid]);
      },
      linkSync: (source, destination) => {
        fs.linkSync(physicalPath(source), physicalPath(destination));
        ownerByPath.set(physicalPath(destination), owner(source));
      },
      lstatSync: stat,
      mkdtempSync: (prefix) => fs.mkdtempSync(physicalPath(prefix)),
      readFileSync: (path) => fs.readFileSync(physicalPath(path)),
      rmSync: (path, options) => fs.rmSync(physicalPath(path), options),
      unlinkSync: (path) => fs.unlinkSync(physicalPath(path)),
      writeFileSync: (path, data, options) =>
        fs.writeFileSync(physicalPath(path), data, options),
    }));
    try {
      process.exitCode = undefined;
      await load();
      return {
        code: process.exitCode ?? 0,
        stdout: stdout.mock.calls.map(([text]) => text).join(''),
        stderr: stderr.mock.calls.map(([text]) => text).join(''),
      };
    } finally {
      vi.doUnmock('node:fs');
      caller.mockRestore();
      stdout.mockRestore();
      stderr.mockRestore();
      process.exitCode = previousExitCode;
    }
  };
  return {
    close: () => fs.rmSync(root, { recursive: true, force: true }),
    list,
    mkdir,
    read,
    run,
    stat,
    write,
  };
}
