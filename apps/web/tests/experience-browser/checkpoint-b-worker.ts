import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import {
  type Browser,
  chromium,
  firefox,
  selectors,
  webkit,
} from 'playwright-core';
import { digestBytes } from '../../src/lib/experience/manifest-digest';
import { createPreviewVault } from '../../src/lib/experience/preview-service';
import { productionOrigin } from '../../src/lib/experience/production-origins';
import { browserProcessPolicy } from '../../tools/experience-runner/browser-process-policy';
import type { OfflineAsset } from '../../tools/experience-runner/materialize-assets';
import { startPreviewGateway } from '../../tools/experience-runner/preview-gateway';
import {
  collectSemanticNodes,
  semanticEngine,
} from '../../tools/experience-runner/semantic-snapshot';
import { startCheckpointHost } from './checkpoint-b-host-server';
import { routeOfflineHttps } from './route-offline-https';
import { verifyCheckpointRoutes } from './verify-checkpoint-routes';
export async function runCheckpointB(input: {
  engine: 'chromium' | 'firefox' | 'webkit';
  width: number;
  bundle: { javascript: string; css: string; digest: string };
  manifest: ExperienceManifest;
  bootstrap: PublicBootstrap;
  verificationOnly?: boolean;
  pairWidths?: boolean;
  semanticCapture?: boolean;
  reducedMotion?: boolean;
  locale?: string;
  hostOrigin?: string;
  assets?: OfflineAsset[];
}) {
  if (input.semanticCapture)
    await selectors.register('baciSemantic', semanticEngine, {
      contentScript: true,
    });
  const phase = (name: string) =>
    process.stderr.write(`QUALIFICATION_PHASE ${name}\n`);
  phase('start');
  let active = true;
  const origin = new URL(input.hostOrigin ?? 'http://127.0.0.1:4100').origin;
  const virtualHttps = new URL(origin).protocol === 'https:';
  if (virtualHttps) productionOrigin(origin);
  const hostPort = virtualHttps ? 4100 : Number(new URL(origin).port);
  const executionOrigin = virtualHttps
    ? 'https://artifacts.baci-offline.invalid'
    : 'http://127.0.0.1:4101';
  assert.ok(hostPort >= 1024 && hostPort <= 65535 && hostPort !== 4101);
  assert.ok(
    virtualHttps ||
      ['localhost', '127.0.0.1'].includes(new URL(origin).hostname)
  );
  const vault = createPreviewVault({
    now: Date.now,
    isActive: async () => active,
    origin: executionOrigin,
  });
  const files = [
    {
      path: 'app.js',
      mime: 'text/javascript',
      bytes: Buffer.from(input.bundle.javascript),
      digest: digestBytes(input.bundle.javascript),
    },
    {
      path: 'app.css',
      mime: 'text/css',
      bytes: Buffer.from(input.bundle.css),
      digest: digestBytes(input.bundle.css),
    },
  ];
  for (const a of input.assets ?? [])
    files.push({
      path: `assets/${a.assetId}`,
      mime: a.mime,
      bytes: Buffer.from(a.bytesBase64, 'base64'),
      digest: a.digest,
    });
  const ref = vault.create({
    ownerId: 'synthetic-owner',
    bindingId: 'synthetic-binding',
    buildDigest: input.bundle.digest,
    files,
  });
  assert.throws(() => vault.consume('other-owner', ref));
  const resources = vault.consume('synthetic-owner', ref);
  assert.throws(() => vault.consume('synthetic-owner', ref));
  const launch = {
    ...resources,
    instanceId: randomUUID(),
    nonce: randomUUID(),
    bootstrap: {
      ...input.bootstrap,
      assets: Object.fromEntries(
        resources.resources
          .filter((f) => f.path.startsWith('assets/'))
          .map((f) => [f.path.slice(7), f.url])
      ),
    },
    routes: input.manifest.routes,
    canonicalBase: `${origin}/qa1`,
  };
  const gateway = await startPreviewGateway(
    vault,
    4101,
    origin,
    virtualHttps ? executionOrigin : undefined
  );
  const host = await startCheckpointHost({
    executionOrigin,
    hostPort,
    launch,
    isActive: () => active,
    gateway,
  });
  let browser: Browser | undefined;
  try {
    phase('browser-launch');
    browser = await { chromium, firefox, webkit }[input.engine].launch({
      ...browserProcessPolicy(input.engine, process.env),
      headless: true,
      ...(input.engine === 'chromium' ? { chromiumSandbox: true } : {}),
    });
    phase('browser-launched');
    const capture = async (instance: Browser, width: number) => {
      const context = await instance.newContext({
        viewport: { width, height: 900 },
        reducedMotion: input.reducedMotion ? 'reduce' : 'no-preference',
        locale: input.locale ?? 'en-NG',
      });
      try {
        if (virtualHttps) {
          await routeOfflineHttps(context, origin, executionOrigin, hostPort);
        }
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        phase('page-goto');
        // Share one cold-start budget between offline navigation and the first
        // visible heading. Later actions keep their normal six-second deadline.
        const startup =
          virtualHttps && input.verificationOnly ? 15_000 : undefined;
        const started = performance.now();
        await page.goto(origin, startup ? { timeout: startup } : undefined);
        phase('page-loaded');
        const frame = page.frameLocator('iframe');
        const heading = frame.getByRole('heading', { level: 1 }).first();
        const remaining =
          startup && Math.ceil(startup - (performance.now() - started));
        if (remaining !== undefined && remaining <= 0)
          throw Error('Offline startup timed out');
        await heading.waitFor(remaining ? { timeout: remaining } : undefined);
        phase('frame-ready');
        if (input.verificationOnly) {
          await frame.locator('html').evaluate(async () => {
            await document.fonts.ready;
            if ([...document.fonts].some((f) => f.status === 'error'))
              throw Error('Offline font decode failed');
          });
          if (input.semanticCapture) {
            const child = page
              .frames()
              .find((f) => f.url().startsWith(`${executionOrigin}/`));
            assert.ok(child);
            for (const img of await frame.locator('img').all())
              await img.evaluate((e: HTMLImageElement) => e.decode());
            const box = await frame
              .getByRole('heading', { level: 1 })
              .first()
              .boundingBox();
            assert.ok(box && box.width > 0 && box.height > 0);
            for (const canvas of await frame.locator('canvas').all())
              assert.ok(
                (await canvas.getAttribute('aria-label')) ||
                  (await canvas.locator('..').locator('figcaption').count()),
                'Canvas requires semantic alternative'
              );
            assert.deepEqual(errors, []);
            phase('extract');
            const semanticNodes = await collectSemanticNodes(child);
            phase('extracted');
            return {
              status: 'passed',
              buildDigest: input.bundle.digest,
              semanticNodes,
              screenshot: (await page.screenshot({ type: 'png' })).toString(
                'base64'
              ),
            };
          }
          await verifyCheckpointRoutes(page, frame, errors);
          return {
            status: 'passed',
            buildDigest: input.bundle.digest,
            screenshot: (await page.screenshot({ type: 'png' })).toString(
              'base64'
            ),
          };
        }

        assert.equal(
          await page.locator('iframe').getAttribute('sandbox'),
          'allow-scripts'
        );
        if (
          await frame.getByRole('button', { name: 'Explore details' }).count()
        )
          await frame.getByRole('button', { name: 'Explore details' }).click();
        phase('cart-add');
        await frame.getByRole('button', { name: 'Add synthetic item' }).click();
        await frame
          .getByRole('status')
          .filter({ hasText: 'Mock bag: 1' })
          .waitFor();
        for (let i = 0; i < 4; i++) {
          phase(`route-${i + 1}-click`);
          await frame
            .getByRole('navigation')
            .getByRole('button')
            .nth(i)
            .click();
          await frame
            .locator('main > p')
            .filter({
              hasText: new RegExp(
                `\\b${['home', 'collection', 'product', 'editorial'][i]}\\b`
              ),
            })
            .first()
            .waitFor();
          await frame
            .getByRole('status')
            .filter({ hasText: 'Mock bag: 1' })
            .waitFor();
        }
        phase('canonical-link-request');
        await frame
          .getByRole('link', { name: 'Request trusted product link' })
          .click();
        const link = page.getByRole('link', { name: 'Open in new tab' });
        await link.waitFor();
        assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
        phase('new-tab-open');
        const opened = context.waitForEvent('page');
        await link.click();
        const child = await opened;
        await child.waitForLoadState();
        assert.equal(await child.evaluate(() => window.opener), null);
        await child.close();
        await page.getByRole('button', { name: 'Cancel' }).click();
        assert.deepEqual(errors, []);
        const shot = await page.screenshot({ type: 'png' });
        active = false;
        await page.getByRole('alert').waitFor();
        return {
          status: 'passed',
          engine: input.engine,
          width: input.width,
          routes: 4,
          source: 'production SDK + ExperienceFrame + private gateway',
          screenshot: shot.toString('base64'),
          revocation: true,
        };
      } finally {
        if (input.pairWidths) await context.close();
      }
    };
    if (!input.pairWidths) return await capture(browser, input.width);
    assert.ok(
      input.verificationOnly && !input.semanticCapture && input.width === 390
    );
    const captures = [];
    for (const width of [390, 1440]) {
      captures.push({
        ...(await capture(browser, width)),
        engine: input.engine,
        width,
      });
    }
    return { captures };
  } finally {
    phase('browser-close');
    await browser?.close();
    phase('browser-closed');
    host.closeAllConnections();
    await new Promise<void>((resolve) => host.close(() => resolve()));
    phase('host-closed');
    await gateway.close();
    phase('gateway-closed');
    const resources = JSON.stringify(process.getActiveResourcesInfo());
    process.stderr.write(`QUALIFICATION_RESOURCES ${resources}\n`);
  }
}
