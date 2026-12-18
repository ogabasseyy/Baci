import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { detectPrivacyRegion } from './geo-privacy';

let incoming: Headers;
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(incoming) }));
const visitor = '192.0.2.18';
function request(changes: Record<string, string> = {}) {
  incoming = new Headers({
    'x-real-ip': '172.64.1.1',
    'x-vercel-ip-country': 'US',
    'x-vercel-ip-country-region': 'VA',
    'x-vercel-ip-city': 'Ashburn',
    'cf-ray': 'test-LOS',
    'cf-connecting-ip': visitor,
    'cf-ipcountry': 'NG',
    ...changes,
  });
  return new NextRequest('https://store.example/api/orders', {
    headers: incoming,
  });
}
beforeEach(() => {
  vi.stubEnv('VERCEL', '1');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it.each([
  '172.64.1.1',
  '2606:4700::1',
])('uses visitor country without borrowing region or city from proxy %s', async (peer) => {
  const geo = await detectPrivacyRegion(
    visitor,
    request({ 'x-real-ip': peer })
  );
  expect(geo.country).toBe('NG');
  expect(geo.region).toBeUndefined();
  expect(geo.city).toBeUndefined();
  expect(geo.shouldApplyLDU).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});
it('keeps EU privacy protections despite a different proxy location', async () => {
  expect(
    await detectPrivacyRegion(
      visitor,
      request({ 'cf-ipcountry': 'FR', 'x-vercel-ip-country': 'NG' })
    )
  ).toMatchObject({ country: 'FR', isEUUser: true, shouldApplyLDU: true });
});
it('ignores Cloudflare claims on direct Vercel traffic', async () => {
  expect(
    await detectPrivacyRegion(visitor, request({ 'x-real-ip': visitor }))
  ).toMatchObject({ country: 'US', region: 'VA', shouldApplyLDU: true });
});
const unresolved: Record<string, string>[] = [
  { 'cf-ipcountry': 'XX' },
  { 'cf-ipcountry': 'T1' },
  { 'cf-ipcountry': 'US' },
  { 'cf-ipcountry': 'NG,FR' },
  { 'cf-connecting-ip': '' },
  { 'cf-ray': '' },
  { 'cf-worker': 'other.example' },
  { 'cf-ipcountry': '' },
];
it.each(unresolved)('limits unresolved proxy locations %j', async (changes) => {
  const geo = await detectPrivacyRegion(
    visitor,
    request({ ...changes, 'x-vercel-ip-country': 'GB' })
  );
  expect(geo.shouldApplyLDU).toBe(true);
  expect(geo.country).not.toBe('GB');
  expect(fetch).not.toHaveBeenCalled();
});
