import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { handleSaasDomainDeletion } from '@/app/api/domains/[domain]/saas-deletion-handler';
import { checkCsrfProtection } from '@/lib/csrf';
import { createClient } from '@/lib/supabase/server';

/**
 * Handle account deletion request.
 * Requirement: Apple App Review Guideline 5.1.1(v)
 */
export async function POST(request: NextRequest) {
  const { valid, response } = await checkCsrfProtection(request);
  if (!valid) {
    return (
      response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

  // 1. Verify user authentication
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 2. Ensure any SaaS-bound custom domains are removed through the lifecycle
    // cleanup workflow first so cascading deletion cannot leave orphaned
    // Cloudflare/Vercel bindings or trip the parent-domain guard trigger.
    const { data: ownedMerchant, error: merchantLookupError } = await supabase
      .from('merchants')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (merchantLookupError) {
      throw merchantLookupError;
    }

    if (ownedMerchant) {
      const { data: activeBindings, error: bindingLookupError } = await supabase
        .from('domain_provider_bindings')
        .select('domain_id, hostname')
        .eq('merchant_id', ownedMerchant.id);

      if (bindingLookupError) {
        throw bindingLookupError;
      }

      if (activeBindings && activeBindings.length > 0) {
        let hasPendingCleanup = false;
        for (const binding of activeBindings) {
          const cleanupResponse = await handleSaasDomainDeletion({
            domainId: binding.domain_id,
            merchantId: ownedMerchant.id,
            normalizedDomain: binding.hostname.trim().toLowerCase(),
            supabase,
          });
          if (!cleanupResponse) continue;
          if (cleanupResponse.status === 202) {
            hasPendingCleanup = true;
            continue;
          }
          if (!cleanupResponse.ok) {
            return cleanupResponse;
          }
        }

        if (hasPendingCleanup) {
          // Return a non-2xx status (409) so web and mobile callers do not
          // treat response.ok as completed account deletion while background
          // custom-domain cleanup is still finishing.
          return NextResponse.json(
            {
              code: 'CUSTOM_DOMAIN_CLEANUP_IN_PROGRESS',
              error:
                'We started removing your connected custom domains. Please retry deleting your account in a moment once cleanup completes.',
            },
            { status: 409 }
          );
        }
      }
    }

    // 3. Delete the user from auth.users via secure RPC
    // DB Cascades (updated via migration) will handle related data.
    const { error: deleteError } = await supabase.rpc('delete_current_user');

    if (deleteError) {
      throw deleteError;
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Account deletion error:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Failed to delete account',
      },
      { status: 500 }
    );
  }
}
