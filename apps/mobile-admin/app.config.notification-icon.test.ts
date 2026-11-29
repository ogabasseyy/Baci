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
  const options: unknown = plugin[1];
  if (!isNotificationsPluginOptions(options)) {
    throw new Error('expo-notifications plugin options are malformed');
  }
  return options;
}

function isNotificationsPluginOptions(
  value: unknown
): value is NotificationsPluginOptions {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'icon' in value &&
    typeof value.icon === 'string' &&
    'color' in value &&
    typeof value.color === 'string' &&
    'defaultChannel' in value &&
    typeof value.defaultChannel === 'string'
  );
}

const BYTES_PER_PIXEL = 4;

/**
 * Undoes the PNG row filter for the first row of an RGBA image. With no row
 * above it, "Up" adds nothing and "Paeth" predicts the pixel to the left.
 */
function decodeFirstRow(filter: number, row: Buffer): Buffer {
  const decoded = Buffer.from(row);
  if (filter === 0 || filter === 2) return decoded;
  if (filter !== 1 && filter !== 3 && filter !== 4) {
    throw new Error(`unknown PNG row filter ${filter}`);
  }
  for (let index = BYTES_PER_PIXEL; index < decoded.length; index += 1) {
    const left = decoded[index - BYTES_PER_PIXEL] ?? 0;
    const predicted = filter === 3 ? Math.floor(left / 2) : left;
    decoded[index] = ((decoded[index] ?? 0) + predicted) % 256;
  }
  return decoded;
}

/** Reads the PNG header and the top row's transparency, without an image library. */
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
  // Row 0: one filter byte, then four bytes (red, green, blue, alpha) a pixel.
  const firstRow = decodeFirstRow(
    pixels.readUInt8(0),
    pixels.subarray(1, 1 + width * BYTES_PER_PIXEL)
  );
  const topRowAlpha = Array.from(
    { length: width },
    (_, pixel) => firstRow[pixel * BYTES_PER_PIXEL + 3]
  );
  return { width, height, colorType, topRowAlpha };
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
    // The top edge is padding, so every pixel there is fully transparent.
    expect(png.topRowAlpha.every((alpha) => alpha === 0)).toBe(true);
  });

  it('would reject the full-colour app icon, whose top edge is solid', () => {
    const appIcon = readPng(join(__dirname, './assets/images/icon.png'));

    expect(appIcon.colorType).toBe(6);
    expect(appIcon.topRowAlpha.every((alpha) => alpha === 255)).toBe(true);
  });
});
