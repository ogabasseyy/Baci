import Ionicons from '@react-native-vector-icons/ionicons';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import { tryRefreshStoreReadiness } from '@/lib/try-refresh-store-readiness';
import BvnMobileNumberField from './BvnMobileNumberField';
import { showBvnVerificationError } from './bvn-verification-alerts';
import { isDateInPast, isValidCalendarDate } from './date-utils';
import VerificationStatusBadge from './VerificationStatusBadge';
import { verificationCardStyles as styles } from './verification-card-styles';

interface BvnVerificationCardProps {
  dateOfBirth: string;
  firstName: string;
  lastName: string;
  merchantId?: string | null;
  mobileNo: string;
  onMobileNumberChange: (value: string) => void;
  onVerified: () => Promise<unknown>;
  isActive?: () => boolean;
  verified: boolean;
  prefillBvn?: string | null;
}

const MOBILE_REGEX = /^0\d{10}$/;

type BvnMismatchField = 'name' | 'date_of_birth' | 'mobile_number';

interface BvnVerificationResponse {
  mismatchFields?: BvnMismatchField[];
  verified: boolean;
}

interface BvnSubmissionVariables {
  middleName?: string;
  signature: string;
}

const MISMATCH_FIELD_LABELS: Record<BvnMismatchField, string> = {
  name: 'name',
  date_of_birth: 'date of birth',
  mobile_number: 'mobile number',
};

function joinListWithAnd(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function getMismatchMessage(mismatchFields?: BvnMismatchField[]): string {
  if (mismatchFields?.length === 1) {
    if (mismatchFields[0] === 'mobile_number') {
      return 'The mobile number does not match the phone number linked to your BVN.';
    }
    if (mismatchFields[0] === 'date_of_birth') {
      return 'The date of birth does not match your BVN records.';
    }
    if (mismatchFields[0] === 'name') {
      return 'The name does not match your BVN records. Try adding your middle name if it appears on your BVN.';
    }
  }

  const labels = (mismatchFields ?? [])
    .map((field) => MISMATCH_FIELD_LABELS[field])
    .filter(Boolean);

  if (labels.length > 1) {
    return `The ${joinListWithAnd(labels)} do not match your BVN records.`;
  }

  return "The details you provided don't match BVN records.";
}

function buildSubmissionSignature(params: {
  merchantId?: string | null;
  bvn: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  mobileNo: string;
}): string {
  return JSON.stringify([
    params.merchantId ?? '',
    params.bvn,
    params.firstName.trim(),
    params.middleName.trim(),
    params.lastName.trim(),
    params.dateOfBirth,
    params.mobileNo.trim(),
  ]);
}

export default function BvnVerificationCard({
  verified,
  prefillBvn,
  firstName,
  lastName,
  merchantId,
  dateOfBirth,
  mobileNo,
  onMobileNumberChange,
  onVerified,
  isActive = () => true,
}: BvnVerificationCardProps) {
  const { colors } = useTheme();
  const [bvn, setBvn] = useState(prefillBvn ?? '');
  const [middleName, setMiddleName] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [lastFailedSignature, setLastFailedSignature] = useState<string | null>(
    null
  );
  const inputColors = {
    color: colors.text,
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
  };

  const shouldSyncPrefill = !verified && !isDirty;
  const [prevPrefillSync, setPrevPrefillSync] = useState({
    prefillBvn,
    shouldSyncPrefill,
    verified,
    merchantId,
  });
  if (
    prevPrefillSync.prefillBvn !== prefillBvn ||
    prevPrefillSync.shouldSyncPrefill !== shouldSyncPrefill ||
    prevPrefillSync.verified !== verified ||
    prevPrefillSync.merchantId !== merchantId
  ) {
    const merchantChanged = prevPrefillSync.merchantId !== merchantId;
    setPrevPrefillSync({ prefillBvn, shouldSyncPrefill, verified, merchantId });
    if (shouldSyncPrefill) setBvn(prefillBvn ?? '');
    if (verified || merchantChanged) setLastFailedSignature(null);
    if (merchantChanged) setMiddleName('');
  }

  const mutation = useMutation({
    mutationFn: (submission?: BvnSubmissionVariables) =>
      apiClient<BvnVerificationResponse>('/api/merchant/verify-bvn', {
        method: 'POST',
        body: JSON.stringify({
          merchantId,
          bvn,
          firstName: firstName.trim(),
          middleName: submission?.middleName,
          lastName: lastName.trim(),
          dateOfBirth,
          mobileNo: mobileNo.trim(),
        }),
      }),
    onSuccess: async (data, submission) => {
      if (data.verified) {
        setLastFailedSignature(null);
        const readinessRefreshed = await tryRefreshStoreReadiness(onVerified);
        if (!isActive()) return;

        Alert.alert(
          'Success',
          readinessRefreshed
            ? 'Your BVN has been verified successfully.'
            : 'Your BVN has been verified successfully. Your setup status will refresh shortly.'
        );
      } else {
        if (submission?.signature) {
          setLastFailedSignature(submission.signature);
        }
        if (isActive()) {
          Alert.alert(
            'Verification Failed',
            getMismatchMessage(data.mismatchFields)
          );
        }
      }
    },
    onError: (error: unknown) => {
      if (isActive()) showBvnVerificationError(error);
    },
  });

  const handleSubmit = () => {
    if (mutation.isPending) return;
    if (!/^\d{11}$/.test(bvn)) {
      Alert.alert('Invalid BVN', 'BVN must be exactly 11 digits.');
      return;
    }
    if (!firstName.trim() || !lastName.trim()) {
      Alert.alert('Missing Fields', 'Please enter your first and last name.');
      return;
    }
    if (!isValidCalendarDate(dateOfBirth)) {
      Alert.alert(
        'Invalid Date',
        'Please enter a valid date of birth in YYYY-MM-DD format.'
      );
      return;
    }
    if (!isDateInPast(dateOfBirth)) {
      Alert.alert('Invalid Date', 'Date of birth must be in the past.');
      return;
    }
    if (!MOBILE_REGEX.test(mobileNo)) {
      Alert.alert(
        'Invalid Mobile Number',
        'Please enter a valid 11-digit mobile number starting with 0.'
      );
      return;
    }
    const signature = buildSubmissionSignature({
      merchantId,
      bvn,
      firstName,
      middleName,
      lastName,
      dateOfBirth,
      mobileNo,
    });
    if (lastFailedSignature !== null && signature === lastFailedSignature) {
      Alert.alert(
        'No Changes Made',
        'Please update the mismatched details before trying again.'
      );
      return;
    }
    mutation.mutate({
      middleName: middleName.trim() || undefined,
      signature,
    });
  };

  return (
    <View style={[styles.embeddedSection, { borderTopColor: colors.border }]}>
      <View style={styles.stepHeader}>
        <View style={styles.headerLeft}>
          <Ionicons name="card-outline" size={20} color={colors.primary} />
          <Text style={[styles.stepTitle, { color: colors.text }]}>
            BVN Verification
          </Text>
        </View>
        <VerificationStatusBadge
          status={verified ? 'verified' : 'not-started'}
        />
      </View>

      {!verified && (
        <>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            BVN
          </Text>
          <TextInput
            style={[styles.input, inputColors]}
            placeholder="12345678901"
            placeholderTextColor={colors.textMuted}
            value={bvn}
            onChangeText={(value) => {
              if (!isDirty) setIsDirty(true);
              setBvn(value.replace(/\D/g, '').slice(0, 11));
            }}
            keyboardType="number-pad"
            maxLength={11}
            accessibilityLabel="BVN input"
          />

          <Text style={[styles.label, { color: colors.textSecondary }]}>
            Middle Name (Optional)
          </Text>
          <TextInput
            style={[styles.input, inputColors]}
            placeholder="Middle name (optional)"
            placeholderTextColor={colors.textMuted}
            value={middleName}
            onChangeText={setMiddleName}
            editable={!mutation.isPending}
            maxLength={100}
            accessibilityLabel="Middle name input"
          />

          <BvnMobileNumberField
            colors={colors}
            disabled={mutation.isPending}
            mobileNo={mobileNo}
            onChangeText={onMobileNumberChange}
          />

          <Pressable
            style={[
              styles.submitButton,
              { backgroundColor: colors.primary },
              mutation.isPending && styles.submitButtonDisabled,
            ]}
            onPress={handleSubmit}
            disabled={mutation.isPending || !mobileNo}
            accessibilityRole="button"
            accessibilityLabel="Verify BVN"
            accessibilityState={{ disabled: mutation.isPending || !mobileNo }}
          >
            {mutation.isPending ? (
              <ActivityIndicator size="small" color={colors.textOnPrimary} />
            ) : (
              <Text
                style={[
                  styles.submitButtonText,
                  { color: colors.textOnPrimary },
                ]}
              >
                Verify BVN
              </Text>
            )}
          </Pressable>
        </>
      )}
    </View>
  );
}
