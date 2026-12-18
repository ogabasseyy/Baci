import { randomBytes } from 'node:crypto';
import {
  chownSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pilotRunnerDaemonConfig } from '../../../src/schemas/pilot-runner-daemon-config.ts';
import { pilotRunnerPin } from '../../../src/schemas/pilot-runner-pin.ts';
import { pilotVerifierDaemonConfig } from '../../../src/schemas/pilot-verifier-daemon-config.ts';
import { parseProductionAuthConfig } from '../production-config.ts';

const state = '/var/lib/baci-builder-pilot';
const operator = '/etc/baci-builder-pilot';
const pinFile = '/opt/baci-experience-builder-pilot/pin.json';
const runnerEndpoint = 'https://builder-runner.baci.internal:18795/v1/execute';
const verifierPort = 18796;

function read(path, uid, modeMask = 0o077) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== uid || (stat.mode & modeMask) !== 0) {
    throw Error('UNTRUSTED_PILOT_INPUT');
  }
  return readFileSync(path);
}

function privateOwner(directory) {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || !stat.uid || (stat.mode & 0o077) !== 0) {
    throw Error('UNTRUSTED_PILOT_OUTPUT');
  }
  return stat;
}

function randomKey() {
  return randomBytes(32).toString('base64url');
}

function generate() {
  if (process.getuid() !== 0) throw Error('PILOT_OPERATOR_ROOT_REQUIRED');
  const config = join(state, 'config');
  const owner = privateOwner(config);
  const auth = parseProductionAuthConfig(
    JSON.parse(read(join(config, 'auth.json'), owner.uid))
  );
  const { databaseUrl } = JSON.parse(
    read(join(operator, 'verifier-registration.json'), 0)
  );
  const brokerDb = new URL(auth.databaseUrl);
  const verifierDb = new URL(databaseUrl);
  const verifierRole = decodeURIComponent(brokerDb.username).replace(
    /^baci_builder_auth_login/,
    'baci_experience_verifier_login'
  );
  if (
    verifierDb.protocol !== 'postgresql:' ||
    verifierDb.host !== brokerDb.host ||
    decodeURIComponent(verifierDb.username) !== verifierRole ||
    verifierDb.pathname !== '/postgres' ||
    !verifierDb.password ||
    verifierDb.search ||
    verifierDb.hash
  )
    throw Error('INVALID_VERIFIER_LOGIN');
  const { toolchainDigest } = pilotRunnerPin.parse(
    JSON.parse(read(pinFile, 0, 0o022))
  );
  const runner = {
    endpoint: runnerEndpoint,
    key: randomKey(),
    toolchainDigest,
  };
  const runtime = {
    runner,
    buildKey: randomKey(),
    verifierKey: randomKey(),
    verifierPort,
  };
  const runnerConfig = {
    port: 18794,
    key: runner.key,
    toolchainDigest,
    pinFile,
  };
  const verifierConfig = {
    port: verifierPort,
    key: runtime.verifierKey,
    databaseUrl,
    ownerId: auth.pilot.actorUserId,
    merchantId: auth.pilot.merchantId,
    ...(auth.onboarding?.selfService === true ? { selfService: true } : {}),
    ...(auth.onboarding ? { enrollmentId: auth.onboarding.enrollmentId } : {}),
    supabase: auth.supabase,
    runner,
    rootDomain: 'mybaci.store',
    previewOrigin: 'https://builder-mcp.usebaci.com',
    executionOrigin: 'https://baci-builder-output.ogabassey-ai.workers.dev',
  };
  pilotRunnerDaemonConfig.parse(runnerConfig);
  pilotVerifierDaemonConfig.parse(verifierConfig);
  const outputs = [
    [config, 'runtime.json', runtime],
    [join(state, 'runner-config'), 'runner.json', runnerConfig],
    [join(state, 'verifier-config'), 'verifier.json', verifierConfig],
    [
      join(state, 'verifier-config'),
      'ca.crt',
      read(join(config, 'ca.crt'), owner.uid),
    ],
  ];
  const scratch = mkdtempSync(join(state, '.runtime-config-'));
  const installed = [];
  try {
    for (const [index, [directory, name, value]] of outputs.entries()) {
      const { uid, gid } = privateOwner(directory);
      const source = join(scratch, String(index));
      const destination = join(directory, name);
      const content = Buffer.isBuffer(value)
        ? value
        : `${JSON.stringify(value, null, 2)}\n`;
      writeFileSync(source, content, { mode: 0o600, flag: 'wx' });
      chownSync(source, uid, gid);
      linkSync(source, destination);
      installed.push(destination);
    }
  } catch (error) {
    for (const path of installed) unlinkSync(path);
    throw error;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  generate();
  process.stdout.write('Installed app, runner and verifier configuration.\n');
} catch {
  process.stderr.write(
    'Runtime configuration could not be installed. Check the verified runner pin, operator input, and existing files.\n'
  );
  process.exitCode = 1;
}
