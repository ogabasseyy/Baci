import { useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { z } from 'zod';
import { createStorefrontCustomerApiClient } from '@/lib/storefront-customer-api-client';
import { BankRefunds } from './BankRefunds';
import { styles } from './wallet.styles';
import type { WalletContentProps } from './wallet-content-props.types';

const path = '/api/storefront/customer/wallet/refund-account';
const statusSchema = z.object({
  state: z.string(),
  tail: z.string().optional(),
  payoutReady: z.boolean().optional(),
  banks: z.array(z.object({ name: z.string(), code: z.string() })).optional(),
});
const empty = { first: '', last: '', bank: '', account: '', bvn: '' };
async function readStatus(userId: string) {
  const data = await createStorefrontCustomerApiClient().fetchJson({
    path,
    expectedUserId: userId,
  });
  return statusSchema.parse(data);
}

export function RefundAccount({
  userId,
  colors,
}: {
  userId: string;
  colors: WalletContentProps['colors'];
}) {
  const navigation = useNavigation();
  const [status, setStatus] = useState<z.infer<typeof statusSchema>>({
    state: 'disabled',
  });
  const [open, setOpen] = useState(false);
  const [payoutError, setPayoutError] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState(empty);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    readStatus(userId)
      .then((data) => {
        if (active) setStatus(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);
  useEffect(() => {
    if (status.state !== 'pending') return;
    let revision = 0;
    const unsubscribe = navigation.addListener('focus', () => {
      const request = ++revision;
      readStatus(userId)
        .then((next) => {
          if (request === revision) setStatus(next);
        })
        .catch(() => undefined);
    });
    return () => {
      revision++;
      unsubscribe();
    };
  }, [navigation, status.state, userId]);
  if (status.state === 'disabled') return null;
  const ready =
    agreed &&
    form.first.trim() &&
    form.last.trim() &&
    form.bank &&
    /^\d{10}$/.test(form.account) &&
    /^\d{11}$/.test(form.bvn) &&
    !busy;
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setForm(empty);
    setAgreed(false);
    setSearch('');
    try {
      const value = await createStorefrontCustomerApiClient().fetchJson({
        path,
        method: 'POST',
        expectedUserId: userId,
        includeCsrf: true,
        body: { ...form, consent: true },
      });
      setStatus(statusSchema.parse(value));
    } catch {
      setStatus({ state: 'unconfirmed' });
    } finally {
      setBusy(false);
    }
  }
  const text = { color: colors.text };
  const input = [styles.redeemInput, { ...text, borderColor: colors.border }];
  return (
    <View
      style={[
        styles.redeemPanel,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      {status.state !== 'available' ? (
        <Text style={text} accessibilityLiveRegion="polite">
          {status.state === 'verified'
            ? `Refund account ending in ${status.tail} verified.`
            : status.state === 'pending'
              ? 'Verification pending. Reopen Wallet to check your refund account.'
              : 'We could not confirm your refund account. Contact support before trying again.'}
        </Text>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            disabled={busy}
            style={{ minHeight: 44, justifyContent: 'center' }}
            onPress={() => {
              setForm(empty);
              setSearch('');
              setAgreed(false);
              setOpen(!open);
            }}
          >
            <Text style={[styles.redeemPanelTitle, text]}>
              Verify refund account
            </Text>
          </Pressable>
          {open && (
            <>
              <Text style={text}>
                Optional for refunds to another account in your name. Use your
                wallet setup BVN and the names on it.
              </Text>
              <TextInput
                style={input}
                accessibilityLabel="Bank"
                placeholder="Search banks"
                placeholderTextColor={colors.textSecondary}
                value={search}
                onChangeText={(value) => {
                  setSearch(value);
                  setForm({ ...form, bank: '' });
                }}
              />
              {!form.bank &&
                search.trim().length > 0 &&
                status.banks
                  ?.filter((bank) =>
                    bank.name.toLowerCase().includes(search.toLowerCase())
                  )
                  .slice(0, 6)
                  .map((bank) => (
                    <Pressable
                      key={bank.code}
                      accessibilityRole="button"
                      style={{ minHeight: 44, justifyContent: 'center' }}
                      onPress={() => {
                        setForm({ ...form, bank: bank.code });
                        setSearch(bank.name);
                      }}
                    >
                      <Text style={text}>{bank.name}</Text>
                    </Pressable>
                  ))}
              {(
                [
                  ['First name', 'first', 0],
                  ['Last name', 'last', 0],
                  ['Account number', 'account', 10],
                  ['BVN', 'bvn', 11],
                ] as const
              ).map(([label, key, length]) => (
                <TextInput
                  style={input}
                  key={key}
                  accessibilityLabel={label}
                  placeholder={label}
                  placeholderTextColor={colors.textSecondary}
                  value={form[key]}
                  editable={!busy}
                  autoComplete="off"
                  autoCorrect={false}
                  secureTextEntry={key === 'bvn'}
                  keyboardType={length ? 'number-pad' : 'default'}
                  maxLength={length || 80}
                  onChangeText={(value) => setForm({ ...form, [key]: value })}
                />
              ))}
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: agreed }}
                onPress={() => setAgreed(!agreed)}
              >
                <Text style={text}>
                  {agreed ? '☑' : '☐'} I consent to sharing my name, email, BVN
                  and bank details with Paystack to verify account ownership.
                  This does not move money.
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!ready}
                accessibilityState={{ disabled: !ready, busy }}
                onPress={submit}
                style={{ paddingVertical: 14, opacity: ready ? 1 : 0.5 }}
              >
                <Text style={[styles.redeemPanelTitle, text]}>
                  Verify account
                </Text>
              </Pressable>
            </>
          )}
        </>
      )}
      {status.payoutReady === true && (
        <Text style={text}>Ready for commission payouts.</Text>
      )}
      {status.payoutReady === false && (
        <>
          <Text style={text}>
            To receive Share &amp; Earn commissions, confirm this account once.
            We’ll save the number encrypted and use it for payouts through
            PiggyVest.
          </Text>
          <TextInput
            secureTextEntry
            autoComplete="off"
            keyboardType="number-pad"
            maxLength={10}
            style={input}
            accessibilityLabel="Confirm payout account number"
            placeholder="Confirm payout account number"
            value={form.account}
            onChangeText={(account) => setForm({ ...empty, account })}
          />
          {payoutError && (
            <Text style={text}>
              Could not confirm. Check your verified account number.
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={busy || !/^\d{10}$/.test(form.account)}
            style={{ paddingVertical: 14 }}
            onPress={async () => {
              setBusy(true);
              setPayoutError(false);
              setForm(empty);
              try {
                const result =
                  await createStorefrontCustomerApiClient().fetchJson({
                    path,
                    includeCsrf: true,
                    expectedUserId: userId,
                    method: 'POST',
                    body: { action: 'payout', account: form.account },
                  });
                const next = statusSchema.parse(result);
                if (next.payoutReady) setStatus(next);
                else setPayoutError(true);
              } catch {
                setPayoutError(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Text style={[styles.redeemPanelTitle, text]}>Use for payouts</Text>
          </Pressable>
        </>
      )}
      {status.state === 'verified' && (
        <BankRefunds key={userId} userId={userId} colors={colors} />
      )}
    </View>
  );
}
