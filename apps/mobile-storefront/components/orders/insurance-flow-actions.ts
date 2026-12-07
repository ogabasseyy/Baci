import { Alert, Linking } from 'react-native';
import {
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
} from './insurance-link-safety';

interface InsuranceFlowActionOptions {
  onOpenInAppUrl?: (url: string, title: string) => void;
  onOpenSdkClaim?: () => void;
}

/**
 * Insurance hosted-flow openers for the order details screen.
 * Validates URLs against the MyCover allowlist and prefers opening inside the
 * in-app WebView modal when `onOpenInAppUrl` is provided.
 */
export function createInsuranceFlowActions(
  handleContactSupport: () => void,
  options?: InsuranceFlowActionOptions
) {
  const openSafeInsuranceUrl = async (
    url: string,
    normalizeUrl: (value: string) => string | null,
    title: string
  ) => {
    const safeUrl = normalizeUrl(url);

    if (!safeUrl) {
      Alert.alert(
        'Unable to open link',
        'This insurance link is not available. Please contact support if the issue continues.'
      );
      return;
    }

    if (options?.onOpenInAppUrl) {
      options.onOpenInAppUrl(safeUrl, title);
      return;
    }

    try {
      await Linking.openURL(safeUrl);
    } catch {
      Alert.alert(
        'Unable to open link',
        'Please try again or contact support if the issue continues.'
      );
    }
  };

  const openInsuranceFlowUrl = (url: string) =>
    openSafeInsuranceUrl(url, normalizeInsuranceFlowUrl, 'Ogabassey Assurance');

  const openInsuranceCertificateUrl = (url: string) =>
    openSafeInsuranceUrl(
      url,
      normalizeInsuranceCertificateUrl,
      'Insurance Certificate'
    );

  const openInsuranceClaimFallback = () => {
    if (options?.onOpenSdkClaim) {
      options.onOpenSdkClaim();
      return;
    }

    Alert.alert(
      'File your claim',
      'We could not find an online claim link for this policy. Our support team can file your claim for you.',
      [
        { style: 'cancel', text: 'Not now' },
        { onPress: handleContactSupport, text: 'Contact support' },
      ]
    );
  };

  return {
    openInsuranceCertificateUrl,
    openInsuranceClaimFallback,
    openInsuranceFlowUrl,
  };
}
