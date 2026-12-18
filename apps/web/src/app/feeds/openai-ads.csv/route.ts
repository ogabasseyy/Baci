import type { NextRequest } from 'next/server';
import { createPublicOpenAIFeedResponse } from '@/app/feeds/openai-feed-response';
import { buildAgentPolicyUrls } from '@/lib/storefront-agent-urls';

export const maxDuration = 60;
const columns = [
  'item_id',
  'title',
  'description',
  'url',
  'brand',
  'image_url',
  'price',
  'availability',
  'seller_name',
  'seller_url',
  'return_policy',
  'target_countries',
  'store_country',
  'is_eligible_search',
  'is_eligible_checkout',
  'is_ads_eligible',
  'sale_price',
  'condition',
  'group_id',
  'listing_has_variations',
  'variant_dict',
] as const;

function cell(value: unknown) {
  const raw =
    typeof value === 'object' && value !== null
      ? JSON.stringify(value)
      : String(value ?? '');
  const text = raw.replace(/[\r\n]+/g, ' ').trim();
  const safe = /^[=+@-]/.test(text) ? `'${text}` : text;
  return /[",]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function csvLine(line: string) {
  const row: Record<string, unknown> = JSON.parse(line);
  const origin = new URL(String(row.url)).origin;
  const fields: Record<string, unknown> = {
    ...row,
    seller_url: origin,
    return_policy: buildAgentPolicyUrls(origin).return_policy_url,
    target_countries: row.store_country,
    is_eligible_checkout: false,
    is_ads_eligible: row.is_eligible_search === true,
  };
  return `${columns.map((k) => cell(fields[k])).join(',')}\r\n`;
}

// Reuse the host-bound Business Hub subscription, including market and inventory gates.
export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.has('preview'))
    return new Response(null, {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  const snapshot = await createPublicOpenAIFeedResponse(request, 'businessHub');
  if (!snapshot.ok || !snapshot.body) return snapshot;
  const headers = new Headers(snapshot.headers);
  headers.set('Content-Type', 'text/csv; charset=utf-8');
  headers.set('Content-Disposition', 'attachment; filename="openai-ads.csv"');
  headers.delete('Content-Length');
  let pending = '';
  const csv = new TransformStream<string, string>({
    start(controller) {
      controller.enqueue(`${columns.join(',')}\r\n`);
    },
    transform(chunk, controller) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) if (line) controller.enqueue(csvLine(line));
    },
    flush(controller) {
      if (pending) controller.enqueue(csvLine(pending));
    },
  });
  return new Response(
    snapshot.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(csv)
      .pipeThrough(new TextEncoderStream()),
    { headers }
  );
}
