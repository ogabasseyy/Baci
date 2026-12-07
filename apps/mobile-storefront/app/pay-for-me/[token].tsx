import { isValidPayForMeToken } from '@baci/shared/lib';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { PayForMePayerView } from '@/components/pay-for-me/PayForMePayerView';
import {
  fetchMobilePayForMeRequest,
  type MobilePayForMeRequest,
} from '@/components/pay-for-me/pay-for-me-api';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { supabase } from '@/lib/supabase';

function readSingleParam(value?: string | string[]): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
  return trimmed.length > 0 ? trimmed : undefined;
}

export default function PayForMeScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const { token, slug, merchant_slug, reference, trxref } =
    useLocalSearchParams<{
      token?: string | string[];
      slug?: string | string[];
      merchant_slug?: string | string[];
      reference?: string | string[];
      trxref?: string | string[];
    }>();
  const resolvedToken = readSingleParam(token);
  const resolvedMerchantSlug =
    readSingleParam(merchant_slug) || readSingleParam(slug);
  const resolvedReference =
    readSingleParam(reference) || readSingleParam(trxref) || null;
  const [data, setData] = useState<MobilePayForMeRequest | null>(null);
  const hasDataRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (reloadNonce < 0) return;
      if (!isValidPayForMeToken(resolvedToken)) {
        hasDataRef.current = false;
        setData(null);
        setError('This payment request link is invalid.');
        setLoading(false);
        return;
      }
      // Keep PayForMePayerView mounted during background refreshes so active
      // Credit Direct / verification polling state is preserved.
      if (!hasDataRef.current) {
        setLoading(true);
      }
      setError(null);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const result = await fetchMobilePayForMeRequest(resolvedToken, {
          merchantSlug: resolvedMerchantSlug,
          accessToken: session?.access_token ?? null,
        });
        if (!active) return;
        hasDataRef.current = Boolean(result);
        setData(result);
        if (!result) setError('Payment request not found.');
      } catch (err) {
        if (!active) return;
        if (!hasDataRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load payment request.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [resolvedToken, resolvedMerchantSlug, reloadNonce]);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Pay for Me' }} />
      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={BRAND.primary} />
        </View>
      ) : error || !data ? (
        <View style={styles.center}>
          <Text style={[styles.errorTitle, { color: colors.text }]}>
            {error || 'Payment request not found.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/')}
            style={[styles.homeButton, { backgroundColor: BRAND.primary }]}
          >
            <Text style={styles.homeButtonText}>Back to Store</Text>
          </Pressable>
        </View>
      ) : (
        <PayForMePayerView
          colors={colors}
          data={data}
          initialReference={resolvedReference}
          onRefresh={() => setReloadNonce((n) => n + 1)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 16,
  },
  errorTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  homeButton: { borderRadius: 12, paddingHorizontal: 20, paddingVertical: 12 },
  homeButtonText: {
    color: Colors.light.white,
    fontSize: 14,
    fontWeight: '700',
  },
});
