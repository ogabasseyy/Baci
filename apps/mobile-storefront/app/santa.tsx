import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SantaAvatar } from '@/components/chat/SantaAvatar';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';
import { CONFIG } from '@/lib/config';
import { captureSantaLink } from '@/services/capture-santa-link';
import { useUIStore } from '@/stores/ui-store';

const wishTitle = {
  off: 'Santa campaign',
  coming: 'Santa is Coming',
  wishes: 'Christmas Wishes',
};

const wishStatus = {
  off: 'Santa is taking a break.',
  coming: 'Wishes open on 25 December, Lagos time.',
  wishes: 'Santa is taking wishes through 31 December, Lagos time.',
};

const openChat = (mode: 'assistant' | 'wish') => {
  const chat = useUIStore.getState();
  chat.resetChatDismissal();
  chat.openChat(undefined, mode);
};

export default function SantaScreen() {
  const { phase } = useSantaHoliday();
  const { intent, utm_source, utm_medium, utm_campaign, utm_content } =
    useLocalSearchParams();
  const consumed = useRef(false);
  useEffect(() => {
    if (intent !== 'letter') {
      consumed.current = false;
      return;
    }
    if (consumed.current || CONFIG.MERCHANT_SLUG !== 'ogabassey') return;
    consumed.current = true;
    // Consume the link once. Returning to chat or crossing midnight must not reopen it.
    router.setParams({ intent: undefined });
    if (phase === 'off') return;
    openChat('wish');
    captureSantaLink({ utm_source, utm_medium, utm_campaign, utm_content });
  }, [intent, phase, utm_source, utm_medium, utm_campaign, utm_content]);
  if (CONFIG.MERCHANT_SLUG !== 'ogabassey') return <Redirect href="/" />;

  const wishesOpen = phase === 'wishes';
  const title = wishTitle[phase];

  return (
    <StorefrontScreenShell themeBackground>
      <Stack.Screen options={{ title }} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <SantaAvatar size={88} />
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Text style={styles.body}>{wishStatus[phase]}</Text>
          <View style={styles.actions}>
            {phase !== 'off' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => openChat('wish')}
                style={styles.wishButton}
              >
                <Text style={styles.wishLabel}>
                  {wishesOpen
                    ? 'Tell Santa your wish'
                    : 'Write a letter to Santa'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => openChat('assistant')}
              style={styles.questionButton}
            >
              <Text style={styles.questionLabel}>Ask a question</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </StorefrontScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20 },
  card: {
    alignItems: 'flex-start',
    backgroundColor: '#164235',
    borderRadius: 22,
    gap: 16,
    padding: 22,
  },
  title: { color: '#ffffff', fontSize: 32, fontWeight: '800' },
  body: { color: '#f8edef', fontSize: 16, lineHeight: 24 },
  actions: { alignSelf: 'stretch', gap: 12 },
  wishButton: { padding: 14, backgroundColor: '#ffffff', borderRadius: 12 },
  wishLabel: {
    color: '#164235',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  questionButton: {
    padding: 13,
    borderWidth: 1,
    borderColor: '#d8e8dd',
    borderRadius: 12,
  },
  questionLabel: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
});
