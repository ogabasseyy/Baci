import { isValidPayForMeToken } from '@baci/shared/lib';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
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

export default function PayForMeScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const { token, slug, merchant_slug } = useLocalSearchParams<{
    token?: string;
    slug?: string;
    merchant_slug?: string;
  }>();
  const resolvedMerchantSlug =
    (typeof merchant_slug === 'string' && merchant_slug.trim()) ||
    (typeof slug === 'string' && slug.trim()) ||
    undefined;
  const [data, setData] = useState<MobilePayForMeRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (reloadNonce < 0) return;
      if (!isValidPayForMeToken(token)) {
        setData(null);
        setError('This payment request link is invalid.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const result = await fetchMobilePayForMeRequest(token.trim(), {
          merchantSlug: resolvedMerchantSlug,
          accessToken: session?.access_token ?? null,
        });
        if (!active) return;
        setData(result);
        if (!result) setError('Payment request not found.');
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Unable to load payment request.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [token, resolvedMerchantSlug, reloadNonce]);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Pay for Me' }} />
      {loading ? (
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
