import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EAS_UPDATE_URL } from '../../apps/mobile-admin/config/eas-update-config.js';

export function hashPublicExpoExtra(extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return;
  const canonical = JSON.stringify(extra, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}

function updateDirectiveError() {
  const error = new Error('Expo production returned an update directive.');
  error.code = 'EXPO_UPDATE_DIRECTIVE';
  return error;
}

async function decodeJsonPart(part) {
  return JSON.parse(typeof part === 'string' ? part : await part.text());
}

async function readManifest(response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/mixed;')) {
    const manifest = await response.json();
    const directive = manifest?.directive ?? (manifest?.type ? manifest : null);
    if (directive) {
      if (directive.type === 'noUpdateAvailable' && !manifest.id) return null;
      throw updateDirectiveError();
    }
    return manifest;
  }

  // EAS uses multipart/mixed with form-data dispositions for the manifest
  // and directives. Reuse the platform parser and reject rollback directives.
  const form = await new Response(response.body, {
    headers: {
      'content-type': contentType.replace(
        /^multipart\/mixed/i,
        'multipart/form-data',
      ),
    },
  }).formData();
  const manifest = form.get('manifest');
  const directive = form.get('directive');
  if (directive !== null) {
    if (manifest === null && (await decodeJsonPart(directive))?.type === 'noUpdateAvailable') {
      return null;
    }
    throw updateDirectiveError();
  }
  if (manifest === null) return null;
  return decodeJsonPart(manifest);
}

export async function getProductionManifest(platform, runtime) {
  const response = await fetch(EAS_UPDATE_URL, {
    headers: {
      accept: 'multipart/mixed, application/expo+json, application/json',
      'expo-channel-name': 'production',
      'expo-platform': platform,
      'expo-protocol-version': '1',
      'expo-runtime-version': runtime,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 204) return null;
  if (!response.ok)
    throw new Error('Expo production manifest could not be checked.');
  return readManifest(response);
}

if (import.meta.main) {
  const hash = hashPublicExpoExtra(JSON.parse(readFileSync(0, 'utf8')).extra);
  if (!hash) throw new Error('Exported public Expo config has no extra metadata.');
  process.stdout.write(`${hash}\n`);
}
