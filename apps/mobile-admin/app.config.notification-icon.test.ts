import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { ConfigContext } from 'expo/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('tsx/cjs', () => ({}));

const TEST_CONFIG_CONTEXT = {
  config: {},
  packageJsonPath: '/tmp/package.json',
  projectRoot: '/tmp/mobile-admin',
  staticConfigPath: '/tmp/app.config.ts',
} satisfies ConfigContext;

type NotificationsPluginOptions = {
  icon: string;
  color: string;
  defaultChannel: string;
};

async function notificationsPluginOptions(): Promise<NotificationsPluginOptions> {
  const { default: buildConfig } = await import('./app.config');
  const config = buildConfig(TEST_CONFIG_CONTEXT);
  const plugin = (config.plugins ?? []).find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-notifications'
  );
  if (!Array.isArray(plugin)) {
    throw new Error('expo-notifications plugin is not configured');
  }
  return plugin[1] as NotificationsPluginOptions;
}

/** Reads the PNG header and the first row of pixels, without an image library. */
function readPng(file: string) {
  const bytes = readFileSync(file);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const colorType = bytes.readUInt8(25);
  const data: Buffer[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'IDAT') {
      data.push(bytes.subarray(offset + 8, offset + 8 + length));
    }
    offset += 12 + length;
  }
  const pixels = inflateSync(Buffer.concat(data));
  // Row 0: one filter byte, then four bytes for every pixel.
  const firstRow = pixels.subarray(1, 1 + width * 4);
  return { width, height, colorType, firstRow };
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe('mobile-admin Android notification icon', () => {
  it('uses a dedicated outline icon instead of the full-colour app icon', async () => {
    const options = await notificationsPluginOptions();

    expect(options.icon).toBe('./assets/images/notification-icon.png');
    expect(options.icon).not.toBe('./assets/images/icon.png');
    expect(options.color).toBe('#23255D');
    expect(options.defaultChannel).toBe('orders');
  });

  it('ships an icon with a transparent background, so Android does not draw a solid square', async () => {
    const options = await notificationsPluginOptions();
    const png = readPng(join(__dirname, options.icon));

    expect(png.width).toBe(96);
    expect(png.height).toBe(96);
    // Colour type 6 is RGB with transparency.
    expect(png.colorType).toBe(6);
    // The top edge is padding: every byte is zero only when it is fully
    // transparent. The app icon fails here, its top row is solid yellow.
    expect(png.firstRow.every((value) => value === 0)).toBe(true);
  });
});
