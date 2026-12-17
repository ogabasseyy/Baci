import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { z } from 'zod';
import { useRefetchOnRefocus } from '@/hooks/use-refetch-on-refocus';
import { supabase } from '@/lib/supabase';
import { styles } from './wallet.styles';
import type { WalletContentProps } from './wallet-content-props.types';

const amount = z.number().nonnegative();
const commissions = z.object({
  handle: z.string().nullable(),
  pending: amount,
  held: amount,
  available: amount,
  requested: amount,
  paid: amount,
});
const money = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  minimumFractionDigits: 0,
});
const labels = {
  pending: 'Pending',
  held: 'Held',
  available: 'Available',
  requested: 'Requested',
  paid: 'Paid',
};
async function account(merchantId: string, action: 'read' | 'request') {
  const { data, error } = await supabase.rpc('share_account', {
    p_merchant: merchantId,
    p_action: action,
    p_handle: null,
  });
  if (error) throw new Error('Commission request failed');
  return commissions.nullable().parse(data);
}

export function CommissionPayout({
  merchantId,
  colors,
}: {
  merchantId: string;
  colors: WalletContentProps['colors'];
}) {
  const [details, setDetails] = useState<z.infer<typeof commissions> | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const requestInFlight = useRef(false);
  const version = useRef(0);
  async function refresh() {
    if (requestInFlight.current) return;
    const current = ++version.current;
    try {
      const result = await account(merchantId, 'read');
      if (version.current === current) {
        setDetails(result);
        setMessage('');
      }
    } catch {
      if (version.current === current) {
        setDetails(null);
        setMessage('Could not load commissions.');
      }
    }
  }
  const loadOnMount = useEffectEvent(refresh);
  useEffect(() => {
    void loadOnMount();
    return () => {
      version.current += 1;
    };
  }, []);
  useRefetchOnRefocus(refresh);
  async function request() {
    if (requestInFlight.current || !details?.handle || details.available < 5000)
      return;
    requestInFlight.current = true;
    version.current += 1;
    setBusy(true);
    setMessage('');
    try {
      const next = await account(merchantId, 'request');
      if (!next?.handle) throw new Error('Missing account');
      setDetails(next);
      setMessage(
        'Payout requested. Our team will review your commissions before payment.'
      );
    } catch {
      setDetails(null);
      setMessage(
        'Could not confirm your request. Refresh commissions to check its status.'
      );
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }
  if (!details?.handle && !message) return null;
  const disabled = busy || !details || details.available < 5000;
  const text = { color: colors.text };
  return (
    <View
      style={[
        styles.redeemPanel,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.redeemPanelTitle, text]}>Share &amp; Earn</Text>
      {details?.handle && (
        <>
          <Text style={text}>@{details.handle}</Text>
          {(['pending', 'held', 'available', 'requested', 'paid'] as const).map(
            (key) => (
              <View
                key={key}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={text}>{labels[key]}</Text>
                <Text style={text}>{money.format(details[key])}</Text>
              </View>
            )
          )}
          <Text
            style={[
              styles.redeemPanelSubtitle,
              { color: colors.textSecondary },
            ]}
          >
            Commissions become eligible 14 days after delivery. Open returns
            pause payment. Minimum payout ₦5,000. No wallet deposit required.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Request payout"
            accessibilityState={{ disabled, busy }}
            disabled={disabled}
            onPress={request}
            style={[
              styles.confirmBtn,
              {
                backgroundColor: colors.primary,
                opacity: disabled ? 0.5 : 1,
                minHeight: 44,
                flex: 0,
                marginTop: 12,
              },
            ]}
          >
            <Text
              style={[
                styles.confirmBtnText,
                { color: colors.primaryForeground },
              ]}
            >
              {busy ? 'Requesting…' : 'Request payout'}
            </Text>
          </Pressable>
        </>
      )}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={text}>
          {message}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={refresh}
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text style={text}>Refresh commissions</Text>
      </Pressable>
    </View>
  );
}
