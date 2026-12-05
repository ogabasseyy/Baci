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

async function readManifest(response) {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/mixed;')) {
    const manifest = await response.json();
    if (manifest?.type || manifest?.directive) {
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
  if (form.has('directive')) throw updateDirectiveError();
  if (manifest === null) return null;
  return JSON.parse(typeof manifest === 'string' ? manifest : await manifest.text());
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
