import { agentNavigateRouteSchema } from '@baci/shared/contracts';
import type { Spec } from '@json-render/core';
import { JSONUIProvider, Renderer } from '@json-render/react-native';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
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
      const parsedRoute = agentNavigateRouteSchema.safeParse(params?.route);
      if (!parsedRoute.success) return;
      const entityId =
        typeof params?.entityId === 'string' && params.entityId.trim()
          ? params.entityId.trim()
          : undefined;
      const href = entityId
        ? parsedRoute.data.replace('[id]', entityId)
        : parsedRoute.data;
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
});
