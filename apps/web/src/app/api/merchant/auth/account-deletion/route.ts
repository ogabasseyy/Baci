import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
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
        .select('hostname')
        .eq('merchant_id', ownedMerchant.id)
        .limit(1);

      if (bindingLookupError) {
        throw bindingLookupError;
      }

      if (activeBindings && activeBindings.length > 0) {
        return NextResponse.json(
          {
            code: 'CUSTOM_DOMAINS_ACTIVE',
            error:
              'Please remove your connected custom domains before deleting your account so external DNS and SSL bindings can be cleaned up.',
          },
          { status: 409 }
        );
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
