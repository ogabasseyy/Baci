import { useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import type { BuilderConfig } from '@/hooks/builder-ai-request';
import { useTheme } from '@/hooks/useTheme';
import { canvasOrigin } from './canvas-origin';
import { DesignPanel } from './DesignPanel';
import {
  applyTemplateDesign,
  type Design,
  defaults,
  templateDesign,
  validDesign,
} from './design';

export function TemplateDesign({
  merchantId,
  config,
  apply,
  close,
}: {
  merchantId: string;
  config: BuilderConfig;
  apply: (config: BuilderConfig) => void;
  close: () => void;
}) {
  const { colors: c } = useTheme();
  const [design, setDesign] = useState<Design | null>(() =>
    templateDesign(config)
  );
  const [manual, setManual] = useState<BuilderConfig['content'] | null>(null);
  const [uploading, setUploading] = useState(false);
  const valid = !design || validDesign(design);
  const candidate =
    design && valid
      ? applyTemplateDesign(
          manual ? { ...config, content: manual } : config,
          design
        )
      : config;

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <Text style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>
        Storefront design
      </Text>
      <DesignPanel
        onUploading={setUploading}
        merchantId={merchantId}
        target="template"
        value={design}
        onChange={(v) => {
          if (!v || v.layout !== design?.layout) setManual(null);
          setDesign(
            v ?? { ...defaults, accent: config.theme?.colors?.primary ?? null }
          );
        }}
      />
      {!valid && (
        <Text style={{ color: c.text }}>
          Use a six-digit hex colour and complete each section with plain text.
        </Text>
      )}
      <TemplatePreview
        config={candidate}
        moveUp={
          !uploading && valid && design
            ? (i) => {
                const content = [...candidate.content];
                content.splice(i - 1, 0, ...content.splice(i, 1));
                setManual(content);
                setDesign({ ...design, layout: 'original' });
              }
            : undefined
        }
      />
      <Pressable
        accessibilityRole="button"
        disabled={uploading || !valid}
        onPress={() => apply(candidate)}
        style={{ backgroundColor: c.primary, padding: 16, borderRadius: 14 }}
      >
        <Text style={{ textAlign: 'center', color: c.textOnPrimary }}>
          Apply to draft
        </Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={close}>
        <Text style={{ textAlign: 'center', padding: 10, color: c.text }}>
          Cancel
        </Text>
      </Pressable>
    </ScrollView>
  );
}

export function TemplatePreview({
  config: candidate,
  moveUp,
}: {
  config: BuilderConfig;
  moveUp?: (index: number) => void;
}) {
  const { colors: c } = useTheme();
  const color = candidate.theme?.colors?.primary ?? c.primary;
  return (
    <View style={{ gap: 12 }}>
      <Text style={{ color: c.text, fontWeight: '700' }}>
        Draft layout · simplified preview
      </Text>
      <View
        style={{
          backgroundColor: c.card,
          borderRadius: 14,
          overflow: 'hidden',
        }}
      >
        {candidate.content.map((b, i) => {
          const title =
            b.props.id === 'Text-baci-mobile-note'
              ? b.props.content
              : b.props.title;
          const src = b.props.backgroundImage ?? b.props.src;
          const picture = b.props.id === 'Image-baci-mobile-art';
          return (
            <View
              key={String(b.props.id ?? i)}
              style={{
                padding: 10,
                borderBottomWidth: 1,
                borderColor: c.border,
              }}
            >
              {moveUp &&
                i > 0 &&
                candidate.content
                  .slice(i - 1, i + 1)
                  .every(
                    (item) =>
                      !['Header', 'Footer'].includes(item.type) &&
                      !String(item.props.id).includes('-baci-mobile-')
                  ) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${b.type} up`}
                    onPress={() => moveUp(i)}
                  >
                    <Text style={{ color: c.primary, paddingVertical: 10 }}>
                      ↑ Move up
                    </Text>
                  </Pressable>
                )}
              {picture ? (
                <Image
                  source={
                    typeof src === 'string' &&
                    src.startsWith('/images/builder/') &&
                    src.endsWith('.webp')
                      ? { uri: canvasOrigin() + src }
                      : typeof src === 'string' && src.startsWith('https://')
                        ? { uri: src }
                        : typeof src === 'string' && src.endsWith('/sun.svg')
                          ? require('./sun.png')
                          : require('./waves.png')
                  }
                  style={{ width: '100%', aspectRatio: 16 / 9 }}
                  accessibilityLabel={'Store banner'}
                />
              ) : (
                <View style={{ gap: 6 }}>
                  <Text
                    style={{
                      fontWeight: '600',
                      fontSize: b.type === 'Hero' ? 22 : 15,
                      color: b.type === 'Hero' ? color : c.text,
                    }}
                  >
                    {typeof title === 'string' && title ? title : b.type}
                  </Text>
                  {typeof b.props.subtitle === 'string' && (
                    <Text style={{ color: c.text }}>{b.props.subtitle}</Text>
                  )}
                  {b.type === 'Text' &&
                    b.props.id !== 'Text-baci-mobile-note' &&
                    typeof b.props.content === 'string' && (
                      <Text style={{ color: c.text }}>{b.props.content}</Text>
                    )}
                  {b.type === 'ProductGrid' && (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {['left', 'center', 'right'].map((key) => (
                        <View
                          key={key}
                          style={{
                            backgroundColor: color,
                            opacity: 0.18,
                            flex: 1,
                            aspectRatio: 1,
                            borderRadius: 8,
                          }}
                        />
                      ))}
                    </View>
                  )}
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}
