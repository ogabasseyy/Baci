import Ionicons from '@react-native-vector-icons/ionicons';
import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSheetModal } from '@/components/ui/AppSheetModal';
import { triggerLightHaptic } from '@/components/ui/haptics';
import { RADIUS } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';
import { clearPersistedAgentMessages } from '@/lib/agent-storage';
import { apiClient } from '@/lib/api-client';
import {
  registerAgentStorageClearer,
  useAgentStore,
} from '@/stores/agent-store';
import {
  AGENT_BAR_GAP_ABOVE_TAB_PILL,
  AGENT_BAR_HEIGHT,
  AGENT_BAR_HORIZONTAL_MARGIN,
  AGENT_TAB_PILL_TOP_FROM_INSET,
  isMerchantAgentPilotEnabled,
} from './agent-layout';
import { getSearchPlaceholderForScreen } from './agent-quick-prompts';
import { MerchantAgentSheetSession } from './MerchantAgentSheetSession';

const HIDDEN_PATH_PREFIXES = ['/scan', '/customize'];
const TAB_BAR_PATHS = new Set([
  '/',
  '/index',
  '/orders',
  '/products',
  '/customers',
  '/menu',
]);

export function MerchantAgentHost() {
  const buildEnabled = isMerchantAgentPilotEnabled();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { merchant } = useMerchant();
  const pathname = usePathname();
  const isOpen = useAgentStore((s) => s.isOpen);
  const screenContext = useAgentStore((s) => s.screenContext);
  const eligibleMerchantId = useAgentStore((s) => s.eligibleMerchantId);
  const setOpen = useAgentStore((s) => s.setOpen);
  const setActiveScopeKey = useAgentStore((s) => s.setActiveScopeKey);
  const setEligibleMerchantId = useAgentStore((s) => s.setEligibleMerchantId);

  const scopeKey =
    merchant?.id && user?.id ? `${merchant.id}:${user.id}` : null;

  useEffect(() => {
    registerAgentStorageClearer(() => clearPersistedAgentMessages());
  }, []);

  useEffect(() => {
    setActiveScopeKey(scopeKey);
  }, [scopeKey, setActiveScopeKey]);

  useEffect(() => {
    if (!buildEnabled || !merchant?.id || !user?.id) {
      setEligibleMerchantId(null);
      return;
    }

    let cancelled = false;
    const merchantId = merchant.id;
    void apiClient<{ enabled?: boolean; merchantId?: string }>(
      '/api/merchant/agent',
      {
        method: 'GET',
        headers: { 'x-merchant-id': merchantId },
      }
    )
      .then((res) => {
        if (cancelled) return;
        const allowed =
          res?.enabled === true &&
          (!res.merchantId || res.merchantId === merchantId);
        setEligibleMerchantId(allowed ? merchantId : null);
      })
      .catch(() => {
        if (!cancelled) {
          setEligibleMerchantId(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [buildEnabled, merchant?.id, user?.id, setEligibleMerchantId]);

  if (
    !buildEnabled ||
    !merchant?.id ||
    !user?.id ||
    !scopeKey ||
    eligibleMerchantId !== merchant.id
  ) {
    return null;
  }

  const isHiddenRoute = HIDDEN_PATH_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );
  const hasFloatingTabBar = TAB_BAR_PATHS.has(pathname);
  const bottomInset = insets.bottom > 0 ? insets.bottom : 10;
  const barBottom = hasFloatingTabBar
    ? bottomInset + AGENT_TAB_PILL_TOP_FROM_INSET + AGENT_BAR_GAP_ABOVE_TAB_PILL
    : bottomInset + 10;
  const placeholder = getSearchPlaceholderForScreen(screenContext?.screen);

  const handleOpen = () => {
    triggerLightHaptic();
    setOpen(true);
  };

  return (
    <>
      {!isHiddenRoute && !isOpen && (
        <Pressable
          accessibilityHint="Opens the Baci Assistant chat sheet"
          accessibilityLabel="Ask Baci Assistant"
          accessibilityRole="button"
          onPress={handleOpen}
          style={({ pressed }) => [
            styles.searchBar,
            {
              bottom: barBottom,
              backgroundColor: isDark
                ? 'rgba(26, 26, 46, 0.92)'
                : 'rgba(255, 255, 255, 0.95)',
              borderColor: isDark
                ? 'rgba(255, 255, 255, 0.16)'
                : 'rgba(15, 23, 42, 0.12)',
              shadowColor: isDark ? '#000000' : colors.primary,
            },
            pressed && styles.searchBarPressed,
          ]}
          testID="merchant-agent-search-bar"
        >
          <View
            style={[
              styles.leadingIcon,
              { backgroundColor: colors.primaryLight },
            ]}
          >
            <Ionicons color={colors.primary} name="sparkles" size={15} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.placeholder, { color: colors.textSecondary }]}
          >
            {placeholder}
          </Text>
          <View
            style={[styles.trailingBadge, { backgroundColor: colors.primary }]}
          >
            <Ionicons color={colors.textOnPrimary} name="arrow-up" size={15} />
          </View>
        </Pressable>
      )}

      <AppSheetModal
        accessibilityLabel="Baci Assistant"
        contentContainerStyle={styles.sheetContainer}
        keyboardVerticalOffset={0}
        onClose={() => setOpen(false)}
        scrollEnabled={false}
        sheetStyle={[styles.sheet, { backgroundColor: colors.background }]}
        visible={isOpen}
      >
        {isOpen ? (
          <MerchantAgentSheetSession
            key={scopeKey}
            merchantId={merchant.id}
            onDismiss={() => setOpen(false)}
            scopeKey={scopeKey}
            userId={user.id}
          />
        ) : null}
      </AppSheetModal>
    </>
  );
}

const styles = StyleSheet.create({
  searchBar: {
    position: 'absolute',
    left: AGENT_BAR_HORIZONTAL_MARGIN,
    right: AGENT_BAR_HORIZONTAL_MARGIN,
    height: AGENT_BAR_HEIGHT,
    zIndex: 250,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    paddingHorizontal: 10,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 6,
  },
  searchBarPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  leadingIcon: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholder: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  trailingBadge: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetContainer: {
    flex: 1,
  },
  sheet: {
    height: '86%',
    padding: 0,
  },
});
