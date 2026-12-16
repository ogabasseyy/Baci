import {
  builderPreviewMessageSchema,
  builderPreviewResponseSchema,
  builderDesignCapabilities as contract,
} from '@baci/shared/contracts';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { BuilderConfig } from '@/hooks/builder-ai-request';

export function canvasOrigin() {
  return __DEV__ && process.env.EXPO_PUBLIC_LOCAL_BUILDER_CANVAS === 'true'
    ? 'http://127.0.0.1:43281'
    : 'https://usebaci.com';
}

export function StorefrontCanvas({
  config,
  id,
  slug,
}: {
  config: BuilderConfig;
  id: string;
  slug: string;
}) {
  const uri = `${canvasOrigin()}/template-preview/builder-preview`;
  const ref = useRef<WebView>(null);
  const [status, set] = useState('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (status !== 'loading') return;
    const timer = setTimeout(() => set('Preview timed out.'), 25000);
    return () => clearTimeout(timer);
  }, [status]);
  if (status !== 'loading' && status !== 'rendered')
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          retry(attempt + 1);
          set('loading');
        }}
      >
        <Text style={{ padding: 20, color: '#ac2940' }}>
          {status} Tap to retry.
        </Text>
      </Pressable>
    );
  return (
    <View style={{ flex: 1 }}>
      {status === 'loading' && <ActivityIndicator />}
      <WebView
        ref={ref}
        key={attempt}
        source={{ uri }}
        incognito
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        allowFileAccess={false}
        javaScriptCanOpenWindowsAutomatically={false}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={(r) => r.url === uri}
        onError={() => set('Preview unavailable.')}
        onHttpError={() => set('Preview unavailable.')}
        onMessage={(e) => {
          if (e.nativeEvent.url !== uri) return;
          try {
            const response = builderPreviewResponseSchema.parse(
              JSON.parse(e.nativeEvent.data)
            );
            if (response.type === 'baci.builder-preview.ready') {
              const msg = builderPreviewMessageSchema.parse({
                type: 'baci.builder-preview.render',
                version: 1,
                revision: 1,
                candidateConfig: config,
                merchant: { id, slug },
                capabilityHash: contract.capabilityHash,
                capabilityVersion: contract.capabilityVersion,
              });
              ref.current?.postMessage(JSON.stringify(msg));
            } else if (
              response.type === 'baci.builder-preview.rendered' &&
              response.revision === 1
            )
              set('rendered');
            else
              set(
                response.type === 'baci.builder-preview.error' &&
                  response.code === 'invalid_message'
                  ? 'This configuration is unsupported.'
                  : 'This design could not be rendered.'
              );
          } catch {
            set('This design needs an updated preview renderer.');
          }
        }}
      />
    </View>
  );
}
