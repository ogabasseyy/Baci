import {
  normalizeInsuranceCertificateUrl,
  normalizeInsuranceFlowUrl,
} from '@baci/shared';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { getAssuranceApiBaseUrl } from './assurance-api';

const SDK_CLAIM_BRIDGE_PATH = '/insurance/sdk-claim';

/**
 * Validates URLs opened in the customer assurance WebView:
 * - Hosted MyCover claim/inspection URLs
 * - Verified MyCover/S3 certificate URLs
 * - Exact configured API origin `/insurance/sdk-claim?token=...` bridge URLs
 */
export function normalizeAssuranceWebViewUrl(
  url: string | null | undefined
): string | null {
  const flowUrl = normalizeInsuranceFlowUrl(url);
  if (flowUrl) return flowUrl;

  const certUrl = normalizeInsuranceCertificateUrl(url);
  if (certUrl) return certUrl;

  if (typeof url !== 'string') return null;
  const candidate = url.trim();
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    const apiBase = new URL(getAssuranceApiBaseUrl());
    const allowedProtocol =
      parsed.protocol === 'https:' ||
      (apiBase.protocol === 'http:' &&
        parsed.protocol === 'http:' &&
        (apiBase.hostname === 'localhost' || apiBase.hostname === '127.0.0.1'));

    if (
      allowedProtocol &&
      parsed.origin === apiBase.origin &&
      parsed.pathname === SDK_CLAIM_BRIDGE_PATH &&
      parsed.searchParams.get('token')?.trim()
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Re-validates subsequent in-WebView navigations so redirects or links inside
 * hosted pages cannot navigate the trusted assurance modal to arbitrary URLs.
 */
export function shouldAllowAssuranceWebViewNavigation(
  url: string | null | undefined
): boolean {
  if (typeof url === 'string' && url.trim().toLowerCase() === 'about:blank') {
    return true;
  }
  return Boolean(normalizeAssuranceWebViewUrl(url));
}

interface AssuranceFlowWebViewModalProps {
  visible: boolean;
  url: string | null;
  title?: string;
  onClose: () => void;
  onCompleted?: () => void;
}

export function AssuranceFlowWebViewModal({
  visible,
  url,
  title = 'Ogabassey Assurance',
  onClose,
  onCompleted,
}: AssuranceFlowWebViewModalProps) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const [loading, setLoading] = useState(true);

  const safeUrl = normalizeAssuranceWebViewUrl(url);
  if (!safeUrl) return null;

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const parsed = JSON.parse(event.nativeEvent.data) as { type?: string };
      if (parsed.type === 'claim_completed') {
        onCompleted?.();
        onClose();
      } else if (parsed.type === 'close') {
        onClose();
      }
    } catch {
      // Ignore non-JSON messages from hosted MyCover pages
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Text
            style={[styles.title, { color: colors.text }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          <TouchableOpacity
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close insurance window"
            style={styles.closeBtn}
          >
            <Ionicons name="close" size={24} color={colors.text} />
          </TouchableOpacity>
        </View>
        <View style={styles.webWrap}>
          <WebView
            source={{ uri: safeUrl }}
            onShouldStartLoadWithRequest={(request) =>
              shouldAllowAssuranceWebViewNavigation(request.url)
            }
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onMessage={handleMessage}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
            mediaPlaybackRequiresUserAction={false}
          />
          {loading && (
            <View style={styles.loaderOverlay}>
              <ActivityIndicator size="large" color={BRAND.primary} />
            </View>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  title: { fontSize: 16, fontWeight: '700', flex: 1, marginRight: 12 },
  closeBtn: { padding: 4 },
  webWrap: { flex: 1 },
  loaderOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.75)',
  },
});
