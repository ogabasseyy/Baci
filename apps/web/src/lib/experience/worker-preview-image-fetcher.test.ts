// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  createPublicPinnedLookup,
  fetchSafePublicCatalogImage,
  isAllowedPublicCatalogImageUrl,
  isPublicGlobalIp,
} from './worker-preview-image-fetcher';

describe('worker-preview-image-fetcher security and socket teardown', () => {
  it('validates public HTTPS URLs, global IPs, and Node 24 lookup({ all }) signatures', async () => {
    expect(isPublicGlobalIp('8.8.8.8')).toBe(true);
    expect(isPublicGlobalIp('192.0.0.9')).toBe(true);
    expect(isPublicGlobalIp('192.0.0.10')).toBe(true);
    expect(isPublicGlobalIp('::ffff:1.1.1.1')).toBe(true);
    expect(isPublicGlobalIp('2606:4700:4700::1111')).toBe(true);
    expect(isPublicGlobalIp('2001:4860:4860::8888')).toBe(true);
    expect(isPublicGlobalIp('127.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('169.254.169.254')).toBe(false);
    expect(isPublicGlobalIp('10.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('192.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('192.0.0.170')).toBe(false);
    expect(isPublicGlobalIp('192.0.2.1')).toBe(false);
    expect(isPublicGlobalIp('192.88.99.1')).toBe(false);
    expect(isPublicGlobalIp('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('::ffff:10.0.0.1')).toBe(false);
    expect(isPublicGlobalIp('::ffff:192.0.0.170')).toBe(false);
    expect(isPublicGlobalIp('::ffff:192.88.99.1')).toBe(false);
    expect(isPublicGlobalIp('fec0::1')).toBe(false);
    expect(isPublicGlobalIp('fec0:0:0:ffff::1')).toBe(false);
    expect(isPublicGlobalIp('fe80::1')).toBe(false);
    expect(isPublicGlobalIp('fc00::1')).toBe(false);
    expect(isPublicGlobalIp('fd12:3456::1')).toBe(false);
    expect(isPublicGlobalIp('ff02::1')).toBe(false);
    expect(isPublicGlobalIp('64:ff9b::1')).toBe(false);
    expect(isPublicGlobalIp('100::1')).toBe(false);
    expect(isPublicGlobalIp('2001:db8::1')).toBe(false);
    expect(isPublicGlobalIp('2001::1')).toBe(false);
    expect(isPublicGlobalIp('2001:2::1')).toBe(false);
    expect(isPublicGlobalIp('2002:c000:0201::1')).toBe(false);
    expect(isPublicGlobalIp('2620:4f:8000::1')).toBe(false);
    expect(isPublicGlobalIp('3fff::1')).toBe(false);
    expect(
      isAllowedPublicCatalogImageUrl('http://cdn.usebaci.com/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://localhost/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://127.0.0.1/a.png')
    ).toBeNull();
    expect(
      isAllowedPublicCatalogImageUrl('https://cdn.usebaci.com/products/p1.webp')
    ).not.toBeNull();

    const pinnedLookup = createPublicPinnedLookup((_host, cb) =>
      cb(null, [{ address: '93.184.216.34', family: 4 }])
    );
    await new Promise<void>((resolve, reject) => {
      pinnedLookup('cdn.usebaci.com', { all: true }, (err, res) => {
        try {
          expect(err).toBeNull();
          expect(res).toEqual([{ address: '93.184.216.34', family: 4 }]);
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      pinnedLookup('cdn.usebaci.com', { all: false }, (err, addr, fam) => {
        try {
          expect(err).toBeNull();
          expect(addr).toBe('93.184.216.34');
          expect(fam).toBe(4);
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
  });

  it('enforces a hard wall-clock deadline on trickling 200 responses and destroys sockets immediately on rejected responses', async () => {
    let trickleReqDestroyed = false;
    let trickleResDestroyed = false;
    const trickleStart = Date.now();
    const trickleResult = await fetchSafePublicCatalogImage(
      'https://cdn.usebaci.com/slow-trickle.webp',
      80,
      {
        requestFn: ((_opts: unknown, onRes: (r: unknown) => void) => {
          const reqEmitter = Object.assign(new EventEmitter(), {
            end() {
              const resEmitter = Object.assign(new EventEmitter(), {
                statusCode: 200,
                headers: { 'content-type': 'image/webp' },
                resume: () => {
                  throw new Error('must not resume');
                },
                destroy() {
                  trickleResDestroyed = true;
                  clearInterval(interval);
                },
              });
              const interval = setInterval(() => {
                resEmitter.emit('data', Buffer.from('a'));
              }, 20);
              onRes(resEmitter);
            },
            destroy() {
              trickleReqDestroyed = true;
            },
          });
          return reqEmitter;
        }) as never,
      }
    );
    expect(trickleResult).toBeNull();
    expect(Date.now() - trickleStart).toBeLessThan(1000);
    expect(trickleReqDestroyed).toBe(true);
    expect(trickleResDestroyed).toBe(true);

    // Streaming 404 / non-image response must destroy res and req immediately without draining
    let rejectedReqDestroyed = false;
    let rejectedResDestroyed = false;
    let rejectedResResumed = false;
    const rejectedResult = await fetchSafePublicCatalogImage(
      'https://cdn.usebaci.com/not-found-stream.webp',
      2000,
      {
        requestFn: ((_opts: unknown, onRes: (r: unknown) => void) => {
          const reqEmitter = Object.assign(new EventEmitter(), {
            end() {
              const resEmitter = Object.assign(new EventEmitter(), {
                statusCode: 404,
                headers: { 'content-type': 'text/html' },
                resume() {
                  rejectedResResumed = true;
                },
                destroy() {
                  rejectedResDestroyed = true;
                },
              });
              onRes(resEmitter);
            },
            destroy() {
              rejectedReqDestroyed = true;
            },
          });
          return reqEmitter;
        }) as never,
      }
    );
    expect(rejectedResult).toBeNull();
    expect(rejectedResResumed).toBe(false);
    expect(rejectedResDestroyed).toBe(true);
    expect(rejectedReqDestroyed).toBe(true);
  });
});
