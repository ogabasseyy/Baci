import {
  type BankRefundItem,
  bankRefundInfo,
  bankRefundItems,
  bankRefundPath,
  bankRefundStatus,
  bankRefundView,
} from '@baci/shared/schemas';
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { styles } from './wallet.styles';
import type { WalletContentProps } from './wallet-content-props.types';

type Props = { userId: string; colors: WalletContentProps['colors'] };
export function BankRefunds({ userId, colors }: Props) {
  const [items, setItems] = useState<BankRefundItem[]>([]);
  useEffect(() => {
    let active = true;
    createStorefrontCustomerApiClient()
      .fetchJson({ path: bankRefundPath, expectedUserId: userId })
      .then((data) => {
        if (active) setItems(bankRefundItems.parse(data).items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);
  if (!items.length) return null;
  return (
    <View style={{ gap: 12 }}>
      <Text style={{ color: colors.text }}>{bankRefundInfo}</Text>
      {items.map((item) => (
        <Deposit key={item.id} item={item} userId={userId} colors={colors} />
      ))}
    </View>
  );
}
function Deposit({ item, userId, colors }: Props & { item: BankRefundItem }) {
  const [state, setState] = useState(item.state);
  const [account, setAccount] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { body, ready, title, message, label } = bankRefundView(
    { ...item, state },
    account,
    pin
  );
  async function submit() {
    if (busy || !ready) return;
    setBusy(true);
    setAccount('');
    setPin('');
    setError('');
    try {
      const result = await createStorefrontCustomerApiClient().fetchJson({
        path: bankRefundPath,
        expectedUserId: userId,
        method: 'POST',
        includeCsrf: true,
        body,
      });
      const next = bankRefundStatus.parse(result).state;
      if (next === 'blocked')
        setError('Check your account, PIN and available balance.');
      else setState(next);
    } catch {
      setError('Unable to confirm. Reopen Wallet to check your request.');
    } finally {
      setBusy(false);
    }
  }
  const text = { color: colors.text };
  const field = [styles.redeemInput, { ...text, borderColor: colors.border }];
  return (
    <View
      style={{
        gap: 8,
        borderTopWidth: 1,
        borderColor: colors.border,
        paddingTop: 12,
      }}
    >
      <Text style={[styles.redeemPanelTitle, text]}>{title}</Text>
      {message ? (
        <Text accessibilityLiveRegion="polite" style={text}>
          {message}
        </Text>
      ) : null}
      {state === 'approved' && (
        <>
          <TextInput
            style={field}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={10}
            autoComplete="off"
            accessibilityLabel="Verified account number"
            placeholder="Verified account number"
            value={account}
            onChangeText={setAccount}
          />
          <TextInput
            style={field}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            autoComplete="off"
            accessibilityLabel="Wallet PIN"
            placeholder="Wallet PIN"
            value={pin}
            onChangeText={setPin}
          />
        </>
      )}
      {error ? (
        <Text accessibilityRole="alert" style={text}>
          {error}
        </Text>
      ) : null}
      {label && (
        <Pressable
          style={{ paddingVertical: 14, opacity: busy || !ready ? 0.5 : 1 }}
          accessibilityRole="button"
          disabled={busy || !ready}
          onPress={submit}
        >
          <Text style={[styles.redeemPanelTitle, text]}>
            {busy ? 'Checking…' : label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
