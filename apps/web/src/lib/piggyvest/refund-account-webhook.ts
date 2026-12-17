import 'server-only';
import { createPrimaryWalletExecutor } from './primary-wallet-executor';
import { readPrimaryWalletRuntimeDrain } from './primary-wallet-runtime';
import { PRIMARY_WALLET_STATEMENTS } from './primary-wallet-statements';
import { parseIdentification } from './refund-account';

// Called only after the payments route verified the legacy Paystack signature.
export async function recordRefundIdentification(body: unknown) {
  const mode = process.env.REFUND_ACCOUNT_VERIFICATION;
  if (!mode || !['test', 'live', 'drain'].includes(mode))
    return new Response(null, { status: 200 });
  try {
    const runtime = readPrimaryWalletRuntimeDrain();
    if (!runtime) return new Response(null, { status: 503 });
    const { environment, integrationId, fingerprintKey } = runtime.onboarding;
    if (
      mode !== 'drain' &&
      mode !== (environment === 'production' ? 'live' : 'test')
    )
      return new Response(null, { status: 503 });
    const prefix = environment === 'production' ? 'sk_live_' : 'sk_test_';
    if (!process.env.PAYSTACK_SECRET_KEY?.startsWith(prefix))
      return new Response(null, { status: 503 });
    const event = parseIdentification(body, fingerprintKey);
    if (event)
      await createPrimaryWalletExecutor(runtime)(
        PRIMARY_WALLET_STATEMENTS.refundEvent,
        [JSON.stringify({ ...event, environment, integrationId })]
      );
    return new Response(null, { status: 200 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
