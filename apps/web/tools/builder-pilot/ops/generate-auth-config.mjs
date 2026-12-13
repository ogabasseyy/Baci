import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import {
  chmodSync,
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
import { parseProductionAuthConfig } from '../production-config.ts';

const operatorDir = '/etc/baci-builder-pilot';
const priorDir = '/var/lib/baci-builder-auth';
const base = '/var/lib/baci-builder-pilot/config';

function readRootFile(directory, name) {
  const path = join(directory, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o077) !== 0) {
    throw Error('UNTRUSTED_PILOT_INPUT');
  }
  return readFileSync(path);
}

function readJSON(directory, name) {
  return JSON.parse(readRootFile(directory, name).toString('utf8'));
}

function generate() {
  if (process.getuid() !== 0) throw Error('PILOT_OPERATOR_ROOT_REQUIRED');
  const credentials = lstatSync(base);
  if (
    !credentials.isDirectory() ||
    credentials.uid === 0 ||
    (credentials.mode & 0o077) !== 0
  ) {
    throw Error('UNTRUSTED_PILOT_CONFIG_DIRECTORY');
  }
  const {
    actorUserId,
    merchantId,
    callback,
    publishableKey,
    connectionTtlSeconds,
    onboarding,
  } = readJSON(operatorDir, 'auth-input.json');
  const { databaseUrl } = readJSON(priorDir, 'broker-db-registration.json');
  const { issuer, clientId, clientSecret } = readJSON(
    priorDir,
    'upstream-registration.json'
  );
  const ca = readRootFile(priorDir, 'supabase-root-ca.crt');
  const signingKey = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  }).privateKey.export({ format: 'jwk' });
  const auth = {
    databaseUrl,
    pilot: { actorUserId, merchantId },
    ...(onboarding === undefined ? {} : { onboarding }),
    clientId: 'baci-chatgpt-builder-v1',
    callback,
    cookieKeys: [randomBytes(32).toString('base64url')],
    signingKeys: [{ ...signingKey, alg: 'ES256', kid: randomUUID() }],
    vault: {
      activeKeyId: 'pilot-v1',
      keys: { 'pilot-v1': randomBytes(32).toString('base64url') },
    },
    upstream: { issuer, clientId, clientSecret },
    supabase: { url: new URL(issuer).origin, anonKey: publishableKey },
    connectionTtlSeconds,
  };
  parseProductionAuthConfig(auth);
  const staging = mkdtempSync(
    join('/var/lib/baci-builder-pilot', '.auth-config-')
  );
  const envStaging = mkdtempSync(join(operatorDir, '.web-env-'));
  const installed = [];
  try {
    chmodSync(staging, 0o700);
    const publicEnv = join(envStaging, 'web.env');
    const installedEnv = join(operatorDir, 'web.env');
    writeFileSync(
      publicEnv,
      `NEXT_PUBLIC_SUPABASE_URL=${auth.supabase.url}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${publishableKey}\n`,
      { mode: 0o600, flag: 'wx' }
    );
    linkSync(publicEnv, installedEnv);
    installed.push(installedEnv);
    for (const [name, content] of [
      ['ca.crt', ca],
      ['auth.json', `${JSON.stringify(auth, null, 2)}\n`],
    ]) {
      const source = join(staging, name);
      const destination = join(base, name);
      writeFileSync(source, content, { mode: 0o600, flag: 'wx' });
      chownSync(source, credentials.uid, credentials.gid);
      linkSync(source, destination);
      installed.push(destination);
    }
  } catch (error) {
    for (const path of installed) unlinkSync(path);
    throw error;
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(envStaging, { recursive: true, force: true });
  }
}

try {
  generate();
  process.stdout.write('Installed pilot auth configuration and CA.\n');
} catch {
  process.stderr.write(
    'Pilot auth configuration could not be installed. Check operator inputs and whether files are already present.\n'
  );
  process.exitCode = 1;
}
