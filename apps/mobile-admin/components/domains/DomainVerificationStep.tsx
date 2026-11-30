import Ionicons from '@react-native-vector-icons/ionicons';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { connectStyles as styles } from '@/components/domains/connect.styles';
import {
  copyDomainValueToClipboard,
  type DomainVerificationInfo,
} from '@/components/domains/domain-connect-api';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface DomainVerificationStepProps {
  isRefreshingRecords: boolean;
  onDone: () => void;
  onRefreshRecords: () => void;
  verificationInfo: DomainVerificationInfo;
}

export function DomainVerificationStep({
  isRefreshingRecords,
  onDone,
  onRefreshRecords,
  verificationInfo,
}: DomainVerificationStepProps) {
  const { colors, shadows } = useTheme();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[
          styles.successHeader,
          { backgroundColor: `${colors.success}15` },
        ]}
      >
        <Ionicons name="checkmark-circle" size={48} color={colors.success} />
        <Text style={[styles.title, { color: colors.text }]}>
          Domain Added!
        </Text>
        <Text
          style={[
            styles.subtitle,
            { color: colors.textSecondary, textAlign: 'center' },
          ]}
        >
          To verify ownership of {verificationInfo.domain}, please add the
          following DNS record
          {verificationInfo.records.length > 1 ? 's' : ''} to your DNS settings.
        </Text>
      </View>

      {verificationInfo.records.map((record) => (
        <View
          key={`${record.type}-${record.name}-${record.value}`}
          style={[
            styles.recordCard,
            { backgroundColor: colors.card, borderColor: colors.border },
            shadows.sm,
          ]}
        >
          <View style={styles.recordRow}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Type
            </Text>
            <Text style={[styles.value, { color: colors.text }]}>
              {record.type}
            </Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.recordRow}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Host
            </Text>
            <Text style={[styles.value, { color: colors.text }]}>
              {record.name}
            </Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.recordRow}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Value
            </Text>
            <Pressable
              style={[styles.copyValue, { backgroundColor: colors.background }]}
              onPress={() => copyDomainValueToClipboard(record.value)}
            >
              <Text
                style={[styles.tokenText, { color: colors.text }]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {record.value}
              </Text>
              <Ionicons name="copy-outline" size={16} color={colors.primary} />
            </Pressable>
          </View>
        </View>
      ))}

      <View
        style={[
          styles.noteContainer,
          { backgroundColor: `${colors.primary}10` },
        ]}
      >
        <Ionicons name="time-outline" size={20} color={colors.primary} />
        <Text style={[styles.noteText, { color: colors.text }]}>
          DNS changes can take up to 24 hours to propagate.
        </Text>
      </View>

      <Pressable
        style={[
          styles.button,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderWidth: 1,
            marginTop: SPACING.md,
          },
        ]}
        disabled={isRefreshingRecords}
        onPress={onRefreshRecords}
      >
        {isRefreshingRecords ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text style={[styles.buttonText, { color: colors.text }]}>
            Refresh DNS Records
          </Text>
        )}
      </Pressable>

      <Pressable
        style={[
          styles.button,
          { backgroundColor: colors.primary, marginTop: SPACING.md },
        ]}
        onPress={onDone}
      >
        <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
          I've Added the Record
        </Text>
      </Pressable>
    </ScrollView>
  );
}
