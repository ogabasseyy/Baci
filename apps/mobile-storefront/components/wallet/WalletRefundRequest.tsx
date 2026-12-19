import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { WalletPanelActionButtons } from './WalletPanelActionButtons';
import { styles } from './wallet.styles';
import type { WalletContentProps } from './wallet-content-props.types';

export function WalletRefundRequest({
  merchantId,
  colors,
}: {
  merchantId: string;
  colors: WalletContentProps['colors'];
}) {
  const [open, setOpen] = useState(false);
  const [order, setOrder] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit() {
    if (busy) return;
    if (!order.trim()) {
      setMessage('Enter the paid order number.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.rpc('request_order_refund', {
        p_merchant: merchantId,
        p_order: order.trim(),
        p_reason: 'other',
      });
      if (error || data !== true) {
        setMessage('Check the paid order number or contact support.');
        return;
      }
      setOrder('');
      setOpen(false);
      setMessage(
        'Refund request submitted for review. No payment has been reversed yet.'
      );
    } catch {
      setMessage(
        'Unable to confirm your request. Check your connection and try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={[
        styles.redeemPanel,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      {open ? (
        <>
          <Text style={[styles.redeemPanelTitle, { color: colors.text }]}>
            Request refund
          </Text>
          <Text
            style={[
              styles.redeemPanelSubtitle,
              { color: colors.textSecondary },
            ]}
          >
            Enter a paid order number. Include any free accessory with your
            return. Contact support before sending anything back.
          </Text>
          <TextInput
            accessibilityLabel="Order number"
            placeholder="Order number"
            placeholderTextColor={colors.textSecondary}
            value={order}
            onChangeText={setOrder}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            maxLength={80}
            style={[
              styles.redeemInput,
              { color: colors.text, borderColor: colors.border },
            ]}
          />
          <WalletPanelActionButtons
            colors={colors}
            cancelAccessibilityLabel="Cancel refund request"
            confirmAccessibilityLabel="Submit refund request"
            confirmText="Submit request"
            isPending={busy}
            onCancel={() => {
              setOpen(false);
              setMessage('');
              setOrder('');
            }}
            onConfirm={submit}
          />
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Request refund"
          onPress={() => {
            setOpen(true);
            setMessage('');
          }}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <Text style={[styles.redeemPanelTitle, { color: colors.text }]}>
            Request refund
          </Text>
        </Pressable>
      )}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
