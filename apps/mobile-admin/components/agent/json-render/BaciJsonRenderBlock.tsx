import { resolveAgentNavigateHref } from '@baci/shared/contracts';
import type { Spec } from '@json-render/core';
import { JSONUIProvider, Renderer } from '@json-render/react-native';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { baciJsonRenderRegistry } from './baci-json-render-registry';

interface BaciJsonRenderBlockProps {
  spec: Spec;
  isStreaming?: boolean;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

export function BaciJsonRenderBlock({
  spec,
  isStreaming = false,
  onQuickPrompt,
  onDismissSheet,
}: BaciJsonRenderBlockProps) {
  const { colors } = useTheme();
  const handlers: Record<
    string,
    (params: Record<string, unknown>) => Promise<void> | void
  > = {
    askAssistant: (params) => {
      const prompt =
        typeof params?.prompt === 'string' ? params.prompt.trim() : '';
      if (prompt) {
        onQuickPrompt(prompt);
      }
    },
    openScreen: (params) => {
      const href = resolveAgentNavigateHref(params);
      if (!href) return;
      onDismissSheet();
      router.push(href as never);
    },
  };

  return (
    <View style={styles.container} testID="baci-json-render-block">
      <JSONUIProvider
        handlers={handlers}
        initialState={spec.state ?? {}}
        registry={baciJsonRenderRegistry}
      >
        <Renderer
          includeStandard={false}
          loading={isStreaming}
          registry={baciJsonRenderRegistry}
          spec={spec}
        />
      </JSONUIProvider>
      <Text
        style={[styles.provenance, { color: colors.textMuted }]}
        testID="baci-json-render-provenance"
      >
        AI-generated summary · verify critical figures before acting
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    gap: 4,
  },
  provenance: {
    fontSize: 10,
    paddingHorizontal: 4,
  },
});
