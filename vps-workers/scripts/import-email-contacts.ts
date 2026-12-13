import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createEmailWorkerClient } from '../../apps/web/src/lib/aws-ses/email-worker-client';
import {
  cleanZohoContactCsvs,
  type ParsedActiveContact,
  type ParsedSuppressedContact,
  type ZohoContactCsvSummary,
} from '../../apps/web/src/lib/aws-ses/zoho-contact-csv';


const DEFAULT_OGABASSEY_MERCHANT_ID = '3bc72679-c0f7-4db4-9054-6a4a4a95a498';
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHUNK_SIZE = 200;

export interface ImportEmailContactsOptions {
  files: string[];
  merchantId: string;
  apply: boolean;
}

export interface ImportEmailContactsReport {
  mode: 'dry-run' | 'apply';
  merchantId: string;
  files: string[];
  summary: Omit<ZohoContactCsvSummary, 'active' | 'suppressed'>;
  applied?: {
    suppressionsInserted: number;
    suppressionsUpdated: number;
    subscribersUpserted: number;
    skippedAlreadySuppressedInDb: number;
  };
}

export function parseImportEmailContactsArgs(
  argv: string[]
): ImportEmailContactsOptions {
  const files: string[] = [];
  let merchantId = DEFAULT_OGABASSEY_MERCHANT_ID;
  let apply = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--file') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value after --file');
      files.push(next);
      i += 1;
    } else if (arg === '--merchant-id') {
      const next = argv[i + 1];
      if (!next || !UUID_REGEX.test(next)) {
        throw new Error('Invalid --merchant-id UUID');
      }
      merchantId = next;
      i += 1;
    } else if (arg === '--apply') {
      apply = true;
    }
  }

  if (files.length === 0) {
    throw new Error('At least one --file <path.csv> argument is required');
  }

  return { files, merchantId, apply };
}

const PERMANENT_SUPPRESSION_REASONS = new Set([
  'hard_bounce',
  'spam_complaint',
  'manual',
]);

async function applySuppressions(
  supabase: SupabaseClient,
  merchantId: string,
  suppressed: ParsedSuppressedContact[]
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  const now = new Date().toISOString();

  for (let i = 0; i < suppressed.length; i += CHUNK_SIZE) {
    const chunk = suppressed.slice(i, i + CHUNK_SIZE);
    const emails = chunk.map((item) => item.email);

    const { data: existingRows, error: lookupError } = await supabase
      .from('email_suppressions')
      .select('id, email, reason')
      .eq('merchant_id', merchantId)
      .in('email', emails);

    if (lookupError) {
      throw new Error(
        `Failed to query existing email_suppressions: ${lookupError.message}`
      );
    }

    const existingByEmail = new Map<string, { id: string; reason: string }>();
    for (const row of existingRows ?? []) {
      existingByEmail.set(String(row.email).toLowerCase(), {
        id: String(row.id),
        reason: String(row.reason ?? ''),
      });
    }

    const toInsert: Array<Record<string, unknown>> = [];
    for (const item of chunk) {
      const existing = existingByEmail.get(item.email);
      if (existing) {
        const updatesPermanentReason = PERMANENT_SUPPRESSION_REASONS.has(item.reason);
        if (PERMANENT_SUPPRESSION_REASONS.has(existing.reason) && !updatesPermanentReason) {
          continue;
        }
        let update = supabase
          .from('email_suppressions')
          .update(
            { reason: item.reason, source: 'zoho_import', updated_at: now },
            { count: 'exact' }
          )
          .eq('id', existing.id);
        if (!updatesPermanentReason) {
          const protectedReasons = [...PERMANENT_SUPPRESSION_REASONS].join(',');
          update = update.not('reason', 'in', `(${protectedReasons})`);
        }
        const { count, error: updateError } = await update;
        if (updateError) {
          throw new Error(
            `Failed to update email suppression: ${updateError.message}`
          );
        }
        updated += count ?? 0;
      } else {
        toInsert.push({
          merchant_id: merchantId,
          email: item.email,
          reason: item.reason,
          source: 'zoho_import',
          updated_at: now,
        });
      }
    }

    if (toInsert.length > 0) {
      const { error: insertError } = await supabase
        .from('email_suppressions')
        .insert(toInsert);
      if (insertError) {
        throw new Error(
          `Failed to insert email_suppressions: ${insertError.message}`
        );
      }
      inserted += toInsert.length;
    }
  }

  return { inserted, updated };
}

async function applyActiveSubscribers(
  supabase: SupabaseClient,
  merchantId: string,
  active: ParsedActiveContact[]
): Promise<{ upserted: number; skippedSuppressed: number }> {
  let upserted = 0;
  let skippedSuppressed = 0;
  const now = new Date().toISOString();

  for (let i = 0; i < active.length; i += CHUNK_SIZE) {
    const chunk = active.slice(i, i + CHUNK_SIZE);
    const emails = chunk.map((item) => item.email);

    const [local, global] = await Promise.all([
      supabase
        .from('email_suppressions')
        .select('email')
        .eq('merchant_id', merchantId)
        .in('email', emails),
      supabase.rpc('email_worker_global_suppressions', { p_emails: emails }),
    ]);
    const checkError = local.error ?? global.error;
    if (checkError) {
      throw new Error(
        `Failed to check existing suppressions: ${checkError.message}`
      );
    }

    const suppressedSet = new Set(
      [...(local.data ?? []), ...(global.data ?? [])].map((row) =>
        String(row.email).toLowerCase()
      )
    );
    const eligible = chunk.filter((item) => !suppressedSet.has(item.email));
    skippedSuppressed += chunk.length - eligible.length;

    if (eligible.length === 0) continue;

    const { count, error: upsertError } = await supabase
      .from('newsletter_subscribers')
      .upsert(
        eligible.map((item) => ({
          email: item.email,
          merchant_id: merchantId,
          status: 'subscribed',
          source: 'import',
          updated_at: now,
        })),
        { onConflict: 'email,merchant_id', ignoreDuplicates: true, count: 'exact' }
      );

    if (upsertError) {
      throw new Error(
        `Failed to upsert newsletter_subscribers: ${upsertError.message}`
      );
    }
    upserted += count ?? 0;
  }

  return { upserted, skippedSuppressed };
}

export async function runImportEmailContacts({
  argv = process.argv.slice(2),
  supabase,
}: {
  argv?: string[];
  supabase?: SupabaseClient;
} = {}): Promise<ImportEmailContactsReport> {
  const options = parseImportEmailContactsArgs(argv);
  const csvContents = await Promise.all(
    options.files.map((filePath) => readFile(filePath, 'utf8'))
  );
  const cleaned = cleanZohoContactCsvs(csvContents);
  const { active, suppressed, ...summary } = cleaned;

  if (!options.apply) {
    return {
      mode: 'dry-run',
      merchantId: options.merchantId,
      files: options.files,
      summary,
    };
  }

  const worker = supabase ? null : createEmailWorkerClient();
  if (worker && worker.merchantId !== options.merchantId) {
    throw new Error('The email worker credential does not match --merchant-id');
  }
  const db = supabase ?? worker?.supabase;
  if (!db) throw new Error('Missing email worker database client');
  const suppressionStats = await applySuppressions(
    db,
    options.merchantId,
    suppressed
  );
  const subscriberStats = await applyActiveSubscribers(
    db,
    options.merchantId,
    active
  );

  return {
    mode: 'apply',
    merchantId: options.merchantId,
    files: options.files,
    summary,
    applied: {
      suppressionsInserted: suppressionStats.inserted,
      suppressionsUpdated: suppressionStats.updated,
      subscribersUpserted: subscriberStats.upserted,
      skippedAlreadySuppressedInDb: subscriberStats.skippedSuppressed,
    },
  };
}

const currentFile = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;

if (import.meta.url === currentFile) {
  runImportEmailContacts()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.stack || error.message : error);
      process.exitCode = 1;
    });
}
