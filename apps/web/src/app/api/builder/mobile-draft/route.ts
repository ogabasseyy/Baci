import { randomUUID } from 'node:crypto';

import { checkBuilderAiRateLimit } from '@/lib/builder-ai/builder-ai-rate-limit';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { loadOfflineAssets, storeAsset } from '@/lib/experience/asset-service';
import { requireExperienceOwner } from '@/lib/experience/authorization';
import { currentDraft } from '@/lib/experience/current-draft';
import { bannerImage, mobileBanner } from '@/lib/experience/mobile-banner';
import { mobileCopy } from '@/lib/experience/mobile-copy';
import {
  applyDesign,
  pruneMobileBanner,
  readDesign,
  updateDesignCss,
} from '@/lib/experience/mobile-design';
import {
  editPage,
  homePath,
  isolateHome,
  readPages,
} from '@/lib/experience/mobile-pages';
import { getExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';
import { patchSource } from '@/lib/experience/source-service';
import { getAuthenticatedUser } from '@/lib/supabase/mobile-auth';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { mobileDraftInput } from '@/schemas/mobile-draft';
import { getBuilderRequestContext } from '../builder-request-context';
import { confirmMobileSave } from './confirm-mobile-save';
import { relayMobileDraft } from './relay';
import { rewriteMobileHeadline } from './rewrite-mobile-headline';

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
export async function POST(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (auth?.authMode !== 'bearer')
    return reply({ error: 'Sign in again.' }, 401);
  const body = await readBoundedJsonBody(request, 2810000);
  const parsed = body.ok ? mobileDraftInput.safeParse(body.body) : null;
  if (!parsed?.success) return reply({ error: 'Invalid draft request.' }, 400);
  const input = parsed.data;
  const { merchantId } = input;
  const pilotRequest =
    process.env.BUILDER_PRIVATE_PILOT === '1' ||
    request.headers.get('x-baci-mobile-pilot') === '1';
  const enabled = process.env.BACI_MOBILE_PREVIEW_MERCHANT_ID === merchantId;
  if (
    pilotRequest &&
    (!enabled || input.action === 'upload' || input.action === 'rewrite')
  )
    return reply({ error: 'Unavailable.' }, 403);
  if (input.action === 'upload' && input.target === 'template') {
    try {
      const access = await getBuilderRequestContext(
        request,
        'edit',
        merchantId,
        auth
      );
      if (access.response) return access.response;
      if (access.context.merchantId !== merchantId)
        return reply({ error: 'Forbidden' }, 403);
      if (!checkBuilderAiRateLimit(`mobile-images:${auth.user.id}`).allowed)
        return reply({ error: 'Try again later.' }, 429);
      const image = await bannerImage(input.bytes);
      if (!image) return reply({ error: 'Choose a JPEG, WEBP or PNG.' }, 422);
      const file = `${randomUUID()}.webp`;
      const upload = await access.context.supabase.storage
        .from('media')
        .upload(
          `${merchantId}/builder/${file}`,
          await image.webp({ quality: 85 }).toBuffer(),
          { contentType: 'image/webp', upsert: false }
        );
      if (upload.error) throw Error('Upload failed');
      return reply({ url: `/images/builder/${merchantId}/${file}` });
    } catch {
      return reply({ error: 'Unable to upload template banner.' }, 503);
    }
  }
  const runtime = getExperienceOwnerRuntime();
  if (
    pilotRequest &&
    (!runtime?.assertPreviewScope || !runtime.captureMobileDraft)
  )
    return reply({ error: 'Private preview is offline.' }, 503);
  let ctx: Awaited<ReturnType<typeof requireExperienceOwner>>;
  try {
    ctx = await requireExperienceOwner({ merchantId, supabase: auth.supabase });
    await runtime?.assertPreviewScope?.(merchantId, ctx.actorUserId);
  } catch {
    return reply({ error: 'Only the store owner can edit this draft.' }, 403);
  }
  const conflict = () =>
    reply({ error: 'Your draft changed. Reopen Copilot to refresh.' }, 409);
  try {
    if (input.action === 'upload') {
      if (!checkBuilderAiRateLimit(`mobile-images:${ctx.actorUserId}`).allowed)
        return reply({ error: 'Try again later.' }, 429);
      const image = await bannerImage(input.bytes);
      if (!image) return reply({ error: 'Choose a JPEG, WEBP or PNG.' }, 422);
      const record = await storeAsset(
        ctx,
        {
          bytes: await mobileBanner(image),
          mime: 'image/png',
          alt: 'Store banner',
        },
        'design'
      );
      return reply({ assetId: record.assetId });
    }
    const head = await currentDraft(ctx);
    if (!head)
      return input.action === 'inspect' ? reply({ draft: null }) : conflict();
    if (enabled && !pilotRequest && !runtime && input.action !== 'rewrite') {
      return relayMobileDraft(request, input);
    }
    if (!runtime?.captureMobileDraft)
      return reply({ error: 'Private preview is offline.' }, 503);
    const replayBase =
      input.action === 'save' && input.version + 1 === head.version
        ? input.baseDigest
        : undefined;
    if (
      input.action === 'save' &&
      input.baseDigest &&
      !replayBase &&
      input.baseDigest !== head.baseDigest
    )
      return conflict();
    if (
      !replayBase &&
      input.action !== 'inspect' &&
      input.version !== head.version
    )
      return conflict();
    if (input.action === 'rewrite') {
      if (!checkBuilderAiRateLimit(`builder:${ctx.actorUserId}`).allowed)
        return reply({ error: 'Try again later.' }, 429);
      const config = await rewriteMobileHeadline(
        input.title,
        input.prompt,
        request.signal
      );
      return config
        ? reply({ config })
        : reply({ error: 'Try a shorter headline request.' }, 422);
    }
    const row = await ctx.supabase
      .from('experience_artifacts')
      .select('manifest')
      .eq('merchant_id', merchantId)
      .eq(replayBase ? 'source_digest' : 'id', replayBase ?? head.artifactId)
      .single();
    if (row.error) throw Error('UNAVAILABLE');
    const manifest = parseExperienceManifest(row.data.manifest);
    const state = readPages(manifest);
    let entry = manifest.files.find((f) => f.path === homePath(state));
    if (!entry) throw Error('NO_ENTRY');
    const copy = mobileCopy(entry.content);
    const sheets = manifest.files.filter((file) => file.path.endsWith('.css'));
    const sheet = sheets.length === 1 ? sheets[0] : undefined;
    let design: ReturnType<typeof readDesign> | undefined;
    try {
      design = sheet ? readDesign(entry.content) : undefined;
    } catch {
      design = undefined;
    }
    if (input.action === 'inspect')
      return reply({
        draft: {
          version: head.version,
          title: copy?.title ?? null,
          design,
          pages: state.pages,
          canCreateCollection:
            manifest.capabilities?.includes('navigation') ?? false,
          paths: manifest.routes?.map((r) => r.path),
        },
      });
    if (input.design?.image === 'upload') {
      const assetId = input.design.assetId;
      if (!assetId) return reply({ error: 'Missing upload.' }, 422);
      await loadOfflineAssets(ctx, [assetId]);
      if (!manifest.packages.some((p) => p.name === '@baci/experience-sdk'))
        manifest.packages.push({
          name: '@baci/experience-sdk',
          versionRef: 'platform-pinned',
        });
      if (!manifest.assets.some((a) => a.assetId === assetId))
        manifest.assets.push({ assetId, alt: 'Store banner' });
    }
    if (
      input.page === '/products/[handle]' &&
      (!manifest.routes.some((r) => r.path === input.page) ||
        state.pages[input.page]?.existing === false)
    )
      return reply(
        { error: 'Product pages are managed by the storefront.' },
        422
      );
    if (
      input.page === '/collections/[handle]' &&
      !manifest.capabilities?.includes('navigation') &&
      (!manifest.routes.some((r) => r.path === input.page) ||
        state.pages[input.page]?.existing === false)
    )
      return reply({ error: 'Collection pages need product navigation.' }, 422);
    const previousEntry = manifest.entry;
    const changed: typeof manifest.files = [];
    if (input.page && input.page !== '/') {
      if (
        input.title !== undefined ||
        input.design !== undefined ||
        !manifest.routes.some((r) => r.path === input.page)
      ) {
        const file = editPage(manifest, input.page, input.title, input.design);
        const previous = manifest.files.find((f) => f.path === file.path);
        if (previous) previous.content = file.content;
        else manifest.files.push(file);
        changed.push(file);
      }
    } else {
      if (input.title !== undefined || input.design !== undefined) {
        const isolated = isolateHome(manifest, state, entry);
        if (isolated) {
          entry = isolated.home;
          changed.push(isolated.file);
        }
      }
      if (input.title !== undefined) {
        if (!copy)
          return reply({ error: 'This heading needs the full editor.' }, 422);
        entry.content = copy.replace(input.title);
      }
      changed.push(entry);
      if (input.design !== undefined) {
        if (!sheet || design === undefined)
          return reply(
            { error: 'Change this layout in the full editor.' },
            422
          );
        entry.content = applyDesign(entry.content, input.design);
        sheet.content = updateDesignCss(sheet.content, design, input.design);
        changed.push(sheet);
      }
    }
    if (input.design !== undefined) {
      const previous =
        input.page && input.page !== '/'
          ? state.pages[input.page]?.design
          : design;
      if (previous?.image === 'upload')
        manifest.assets = pruneMobileBanner(
          manifest.assets,
          previous.assetId,
          manifest.files
        );
    }
    if (input.action === 'save') {
      if (replayBase)
        return (await confirmMobileSave(
          ctx,
          head,
          parseExperienceManifest(manifest),
          replayBase,
          input.requestId
        ))
          ? reply({ version: head.version })
          : conflict();
      const saved = await patchSource(
        ctx,
        {
          files: changed,
          baseDigest: head.baseDigest,
          expectedVersion: head.version,
          idempotencyKey: input.requestId,
        },
        (input.page && input.page !== '/') ||
          manifest.entry !== previousEntry ||
          input.design !== undefined
          ? {
              entry: manifest.entry,
              routes: manifest.routes,
              assets: manifest.assets,
              packages: manifest.packages,
            }
          : undefined
      );
      if (saved.conflict) return conflict();
      return reply({ version: saved.version });
    }
    if (!checkBuilderAiRateLimit(`mobile-preview:${ctx.actorUserId}`).allowed)
      return reply({ error: 'Try again in a minute.' }, 429);
    const png = await runtime.captureMobileDraft(
      ctx,
      parseExperienceManifest(manifest),
      input.page
    );
    if ((await currentDraft(ctx))?.version !== head.version) return conflict();
    return reply({ png, version: head.version, baseDigest: head.baseDigest });
  } catch {
    return reply({ error: 'Unable to load this private draft.' }, 503);
  }
}
