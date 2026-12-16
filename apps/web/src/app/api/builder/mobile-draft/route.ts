import { checkBuilderAiRateLimit } from '@/lib/builder-ai/builder-ai-rate-limit';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { requireExperienceOwner } from '@/lib/experience/authorization';
import { currentDraft } from '@/lib/experience/current-draft';
import { mobileCopy } from '@/lib/experience/mobile-copy';
import {
  applyDesign,
  readDesign,
  updateDesignCss,
} from '@/lib/experience/mobile-design';
import { getExperienceOwnerRuntime } from '@/lib/experience/owner-runtime';
import { patchSource } from '@/lib/experience/source-service';
import { getAuthenticatedUser } from '@/lib/supabase/mobile-auth';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { mobileDraftInput } from '@/schemas/mobile-draft';

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
export async function POST(request: Request) {
  const auth = await getAuthenticatedUser(request);
  if (auth?.authMode !== 'bearer')
    return reply({ error: 'Sign in again.' }, 401);
  const body = await readBoundedJsonBody(request, 4096);
  const parsed = body.ok ? mobileDraftInput.safeParse(body.body) : null;
  if (!parsed?.success) return reply({ error: 'Invalid draft request.' }, 400);
  const input = parsed.data;
  const { merchantId } = input;
  const runtime = getExperienceOwnerRuntime();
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
    const head = await currentDraft(ctx);
    if (!head)
      return input.action === 'inspect' ? reply({ draft: null }) : conflict();
    if (!runtime?.captureMobileDraft)
      return reply({ error: 'Private preview is offline.' }, 503);
    if (input.action !== 'inspect' && input.version !== head.version)
      return conflict();
    const row = await ctx.supabase
      .from('experience_artifacts')
      .select('manifest')
      .eq('merchant_id', merchantId)
      .eq('id', head.artifactId)
      .single();
    if (row.error) throw Error('UNAVAILABLE');
    const manifest = parseExperienceManifest(row.data.manifest);
    const entry = manifest.files.find((f) => f.path === manifest.entry);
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
        draft: { version: head.version, title: copy?.title ?? null, design },
      });
    if (input.title !== undefined) {
      if (!copy)
        return reply({ error: 'This heading needs the full editor.' }, 422);
      entry.content = copy.replace(input.title);
    }
    const changed = [entry];
    if (input.design !== undefined) {
      if (!sheet || design === undefined)
        return reply({ error: 'Change this layout in the full editor.' }, 422);
      entry.content = applyDesign(entry.content, input.design);
      sheet.content = updateDesignCss(sheet.content, design, input.design);
      changed.push(sheet);
    }
    if (input.action === 'save') {
      const saved = await patchSource(ctx, {
        files: changed,
        baseDigest: head.baseDigest,
        expectedVersion: head.version,
        idempotencyKey: input.requestId,
      });
      if (saved.conflict) return conflict();
      return reply({ version: saved.version });
    }
    if (!checkBuilderAiRateLimit(`mobile-preview:${ctx.actorUserId}`).allowed)
      return reply({ error: 'Try again in a minute.' }, 429);
    const png = await runtime.captureMobileDraft(ctx, manifest);
    if ((await currentDraft(ctx))?.version !== head.version) return conflict();
    return reply({ png, version: head.version });
  } catch {
    return reply({ error: 'Unable to load this private draft.' }, 503);
  }
}
