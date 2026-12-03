import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FeatureGateScreen } from '@/components/billing/FeatureGateScreen';
import { connectStyles as styles } from '@/components/domains/connect.styles';
import { DomainVerificationStep } from '@/components/domains/DomainVerificationStep';
import { DomainUpgradeRequiredError } from '@/components/domains/domain-api-helpers';
import {
  type DomainVerificationInfo,
  fetchRefreshedVerificationRecords,
  requestDomainConnection,
} from '@/components/domains/domain-connect-api';
import { AppFormScreen } from '@/components/ui/AppFormScreen';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const DOMAIN_REGEX =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

export default function ConnectDomainScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [domain, setDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [verificationInfo, setVerificationInfo] =
    useState<DomainVerificationInfo | null>(null);
  const [isRefreshingRecords, setIsRefreshingRecords] = useState(false);

  const handleRefreshRecords = async () => {
    if (!verificationInfo || isRefreshingRecords) return;
    setIsRefreshingRecords(true);
    try {
      const records = await fetchRefreshedVerificationRecords(
        verificationInfo.domain
      );
      setVerificationInfo({
        domain: verificationInfo.domain,
        records,
      });
    } catch (error) {
      Alert.alert(
        'Refresh Failed',
        error instanceof Error
          ? error.message
          : 'Could not refresh DNS records. Please try again.'
      );
    } finally {
      setIsRefreshingRecords(false);
    }
  };

  const handleConnect = () => {
    const cleanDomain = domain.trim().toLowerCase();

    if (!DOMAIN_REGEX.test(cleanDomain)) {
      Alert.alert(
        'Invalid Domain',
        'Please enter a valid domain (e.g. example.com)'
      );
      return;
    }

    setLoading(true);
    requestDomainConnection(cleanDomain)
      .then((info) => {
        setVerificationInfo(info);
      })
      .catch((error: unknown) => {
        if (error instanceof DomainUpgradeRequiredError) {
          Alert.alert('Upgrade required', error.message, [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Upgrade',
              onPress: () => router.push('/(admin)/subscribe'),
            },
          ]);
          return;
        }
        Alert.alert(
          'Error',
          error instanceof Error ? error.message : 'Failed to add domain'
        );
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const handleDone = () => {
    router.dismissAll();
    router.push('/domains');
  };

  if (verificationInfo) {
    return (
      <FeatureGateScreen
        description="Connect branded domains when Baci Pro is active."
        feature="custom_domain"
        serverEntitlementRequired
        title="Custom domains are a Baci Pro feature"
      >
        <DomainVerificationStep
          isRefreshingRecords={isRefreshingRecords}
          onDone={handleDone}
          onRefreshRecords={handleRefreshRecords}
          verificationInfo={verificationInfo}
        />
      </FeatureGateScreen>
    );
  }

  return (
    <FeatureGateScreen
      description="Connect branded domains when Baci Pro is active."
      feature="custom_domain"
      serverEntitlementRequired
      title="Custom domains are a Baci Pro feature"
    >
      <AppFormScreen
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={styles.content}
        keyboardOffsetPreset="compactHeader"
      >
        <Text style={[styles.title, { color: colors.text }]}>
          Connect Existing Domain
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Enter the domain name you own (e.g. example.com) to connect it to your
          store.
        </Text>

        <View style={{ marginTop: SPACING.xl }}>
          <Text style={[styles.inputLabel, { color: colors.text }]}>
            Domain Name
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            placeholder="example.com"
            placeholderTextColor={colors.textSecondary}
            value={domain}
            onChangeText={setDomain}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!loading}
          />
        </View>

        <Pressable
          style={[
            styles.button,
            { backgroundColor: colors.primary, opacity: loading ? 0.7 : 1 },
          ]}
          onPress={handleConnect}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color={colors.textOnPrimary} />
          ) : (
            <Text style={[styles.buttonText, { color: colors.textOnPrimary }]}>
              Connect Domain
            </Text>
          )}
        </Pressable>
      </AppFormScreen>
    </FeatureGateScreen>
  );
}
