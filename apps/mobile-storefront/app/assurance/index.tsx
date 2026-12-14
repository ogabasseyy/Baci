import { normalizeInsuranceFlowUrl } from '@baci/shared/insurance';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AssuranceActivationModal } from '@/components/assurance/AssuranceActivationModal';
import { AssuranceFlowWebViewModal } from '@/components/assurance/AssuranceFlowWebViewModal';
import { AssurancePolicyCard } from '@/components/assurance/AssurancePolicyCard';
import {
  type ActivatableAssuranceItem,
  buildSdkClaimBridgeUrl,
  type CustomerAssurancePolicy,
  fetchCustomerAssurancePolicies,
} from '@/components/assurance/assurance-api';
import { openExternalInsuranceCertificateUrl } from '@/components/orders/insurance-flow-actions';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';

export default function AssuranceHubScreen() {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [policies, setPolicies] = useState<CustomerAssurancePolicy[]>([]);
  const [activatableItems, setActivatableItems] = useState<
    ActivatableAssuranceItem[]
  >([]);
  const [activatingItem, setActivatingItem] =
    useState<ActivatableAssuranceItem | null>(null);
  const [openingClaimId, setOpeningClaimId] = useState<string | null>(null);
  const [webFlow, setWebFlow] = useState<{ url: string; title: string } | null>(
    null
  );

  const loadData = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchCustomerAssurancePolicies();
      setPolicies(res.policies);
      setActivatableItems(res.activatableItems);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load Ogabassey Assurance.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function run() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchCustomerAssurancePolicies();
        if (!ignore) {
          setPolicies(res.policies);
          setActivatableItems(res.activatableItems);
        }
      } catch (err) {
        if (!ignore) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load Ogabassey Assurance.'
          );
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    void run();
    return () => {
      ignore = true;
    };
  }, []);

  const handleOpenClaim = async (policy: CustomerAssurancePolicy) => {
    const safeUrl = normalizeInsuranceFlowUrl(policy.claimLink);
    if (safeUrl) {
      setWebFlow({ url: safeUrl, title: 'Report Damage / File a Claim' });
      return;
    }
    if (openingClaimId) {
      return;
    }

    setOpeningClaimId(policy.id);
    setError(null);
    try {
      const refreshed = await fetchCustomerAssurancePolicies();
      setPolicies(refreshed.policies);
      setActivatableItems(refreshed.activatableItems);

      const freshPolicy = refreshed.policies.find(
        (candidate) => candidate.id === policy.id
      );
      const freshSafeUrl = normalizeInsuranceFlowUrl(freshPolicy?.claimLink);
      if (freshSafeUrl) {
        setWebFlow({
          url: freshSafeUrl,
          title: 'Report Damage / File a Claim',
        });
        return;
      }

      const bridgeUrl = buildSdkClaimBridgeUrl(freshPolicy?.sdkClaimToken);
      if (!bridgeUrl) {
        setError(
          'Claim window is temporarily unavailable. Please pull to refresh.'
        );
        return;
      }
      setWebFlow({ url: bridgeUrl, title: 'File a Claim' });
    } catch {
      setError(
        'Claim window is temporarily unavailable. Please pull to refresh.'
      );
    } finally {
      setOpeningClaimId(null);
    }
  };

  return (
    <SafeAreaView style={[s.wrap, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: 'Ogabassey Assurance' }} />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadData(true)}
          />
        }
      >
        <Text style={[s.subtitle, { color: colors.textSecondary }]}>
          Activate protection after delivery, complete your quick device check,
          or report accidental damage directly in the app.
        </Text>

        {loading ? (
          <ActivityIndicator
            size="large"
            color={BRAND.primary}
            style={{ marginTop: 40 }}
          />
        ) : error ? (
          <View style={s.center}>
            <Text style={{ color: '#dc2626', textAlign: 'center' }}>
              {error}
            </Text>
            <TouchableOpacity
              onPress={() => void loadData()}
              style={[s.retryBtn, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                Try Again
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {activatableItems.length > 0 && (
              <View style={s.section}>
                <Text style={[s.sectionTitle, { color: colors.text }]}>
                  Ready to Activate
                </Text>
                {activatableItems.map((item) => (
                  <View
                    key={item.orderItemId}
                    style={[
                      s.activateCard,
                      { backgroundColor: colors.card, borderColor: '#059669' },
                    ]}
                  >
                    <Text style={[s.itemTitle, { color: colors.text }]}>
                      {item.name}
                    </Text>
                    <Text style={[s.meta, { color: colors.textSecondary }]}>
                      Order #{item.orderNumber || item.orderId.slice(0, 8)} •{' '}
                      {formatNgnCurrency(item.price)}
                    </Text>
                    <TouchableOpacity
                      style={[s.primaryBtn, { backgroundColor: BRAND.primary }]}
                      onPress={() => setActivatingItem(item)}
                    >
                      <Ionicons
                        name="shield-checkmark-outline"
                        size={16}
                        color="#fff"
                      />
                      <Text style={s.primaryText}>Activate Protection</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            <View style={s.section}>
              <Text style={[s.sectionTitle, { color: colors.text }]}>
                Your Policies
              </Text>
              {policies.length === 0 ? (
                <Text style={[s.meta, { color: colors.textSecondary }]}>
                  No protection policies yet. Enable Ogabassey Assurance at
                  checkout to protect your devices.
                </Text>
              ) : (
                policies.map((policy) => (
                  <AssurancePolicyCard
                    key={policy.id}
                    policy={policy}
                    onOpenInspection={(url) =>
                      setWebFlow({ url, title: 'Complete Inspection' })
                    }
                    onOpenClaim={(selected) => void handleOpenClaim(selected)}
                    onOpenCertificate={(url) =>
                      void openExternalInsuranceCertificateUrl(url)
                    }
                  />
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>

      {activatingItem && (
        <AssuranceActivationModal
          key={activatingItem.orderItemId}
          item={activatingItem}
          visible={Boolean(activatingItem)}
          onClose={() => setActivatingItem(null)}
          onActivated={(inspectionUrl) => {
            void loadData(true);
            if (inspectionUrl) {
              setWebFlow({ url: inspectionUrl, title: 'Complete Inspection' });
            }
          }}
        />
      )}

      <AssuranceFlowWebViewModal
        visible={Boolean(webFlow)}
        url={webFlow?.url ?? null}
        title={webFlow?.title}
        onClose={() => setWebFlow(null)}
        onCompleted={() => void loadData(true)}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1 },
  content: { padding: 16, gap: 18 },
  subtitle: { fontSize: 13, lineHeight: 19 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  activateCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 6 },
  itemTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 13 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 6,
  },
  primaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  center: { alignItems: 'center', gap: 12, marginTop: 32 },
  retryBtn: {
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
});
