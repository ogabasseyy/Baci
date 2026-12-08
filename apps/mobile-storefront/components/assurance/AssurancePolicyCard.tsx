import {
  getAssuranceExpiringDaysRemaining,
  getInsurancePolicyStateLabel,
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
  resolveInsurancePolicyState,
} from '@baci/shared/insurance';
import Ionicons from '@react-native-vector-icons/ionicons';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import type { CustomerAssurancePolicy } from './assurance-api';

interface AssurancePolicyCardProps {
  policy: CustomerAssurancePolicy;
  onOpenInspection: (url: string) => void;
  onOpenClaim: (policy: CustomerAssurancePolicy) => void;
  onOpenCertificate: (url: string) => void;
}

function getDeviceTitle(items: unknown): string {
  if (items && typeof items === 'object' && !Array.isArray(items)) {
    const rec = items as Record<string, unknown>;
    if (typeof rec.product_name === 'string' && rec.product_name.trim()) {
      return rec.product_name.trim();
    }
  }
  if (Array.isArray(items) && items.length > 0) {
    const first = items[0] as Record<string, unknown>;
    if (typeof first?.description === 'string') return first.description;
  }
  return 'Insured Device';
}

export function AssurancePolicyCard({
  policy,
  onOpenInspection,
  onOpenClaim,
  onOpenCertificate,
}: AssurancePolicyCardProps) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const state = resolveInsurancePolicyState({
    hasPolicy: true,
    policyStatus: policy.status,
    policyExpiryDate: policy.expiryDate,
    inspectionStatus: policy.inspectionStatus,
    inspectionLink: policy.inspectionLink,
    claimStatus: policy.claimStatus,
    claimStage: policy.claimStage,
    claimProgress: policy.claimProgress,
    claimComment: policy.claimComment,
    claimLink: policy.claimLink,
    orderDelivered: policy.orderDelivered,
  });

  const inspectionUrl = normalizeInsuranceFlowUrl(policy.inspectionLink);
  const certUrl = normalizeInsuranceCertificateUrl(policy.certificateUrl);
  const expiringDaysRemaining =
    state.state !== 'expired'
      ? getAssuranceExpiringDaysRemaining(policy.expiryDate)
      : null;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.top}>
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: colors.text }]}>
            {getDeviceTitle(policy.itemsInsured)}
          </Text>
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {policy.policyNumber || 'Policy issuing…'} • {policy.provider}
          </Text>
        </View>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {getInsurancePolicyStateLabel(state.state)}
          </Text>
        </View>
      </View>

      <Text style={[styles.coverage, { color: colors.text }]}>
        Coverage: {formatNgnCurrency(policy.coverage)}
      </Text>

      {expiringDaysRemaining !== null && (
        <View style={styles.expiryBanner}>
          <Ionicons name="time-outline" size={14} color="#92400e" />
          <Text style={styles.expiryBannerText}>
            {expiringDaysRemaining === 0
              ? 'Protection expiring today'
              : `Protection expiring in ${expiringDaysRemaining} ${expiringDaysRemaining === 1 ? 'day' : 'days'}`}
          </Text>
        </View>
      )}

      {policy.activationFailureReason && (
        <Text style={styles.failure}>{policy.activationFailureReason}</Text>
      )}

      <View style={styles.actions}>
        {state.state === 'inspection_required' && inspectionUrl && (
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: BRAND.primary }]}
            onPress={() => onOpenInspection(inspectionUrl)}
          >
            <Ionicons name="shield-checkmark-outline" size={16} color="#fff" />
            <Text style={styles.primaryText}>Complete Inspection</Text>
          </TouchableOpacity>
        )}

        {(state.state === 'active_claimable' ||
          state.state === 'claim_in_progress') && (
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: BRAND.primary }]}
            onPress={() => onOpenClaim(policy)}
          >
            <Ionicons name="medkit-outline" size={16} color="#fff" />
            <Text style={styles.primaryText}>Report Damage / File a Claim</Text>
          </TouchableOpacity>
        )}

        {certUrl && (
          <TouchableOpacity
            style={[styles.outlineBtn, { borderColor: colors.border }]}
            onPress={() => onOpenCertificate(certUrl)}
          >
            <Text style={[styles.outlineText, { color: colors.text }]}>
              Certificate
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  titleBlock: { flex: 1 },
  title: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 2 },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#ecfdf5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  badgeText: { color: '#059669', fontSize: 11, fontWeight: '700' },
  coverage: { fontSize: 13, fontWeight: '600' },
  expiryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  expiryBannerText: { fontSize: 12, fontWeight: '600', color: '#92400e' },
  failure: { fontSize: 12, color: '#dc2626' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  primaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  outlineBtn: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  outlineText: { fontSize: 13, fontWeight: '600' },
});
