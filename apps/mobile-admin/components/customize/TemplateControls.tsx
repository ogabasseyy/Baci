import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { HeadlineEditor } from '@/components/customize/HeadlineEditor';
import type { templateHeadline } from '@/components/customize/mobile-draft';
import type { BuilderConfig } from '@/hooks/useBuilderConfig';
import { useTheme } from '@/hooks/useTheme';
export function TemplateControls({
  unified,
  config,
  canEdit,
  editing,
  setEditing,
  viewMode,
  busy,
  setDesigning,
  merchantId,
  hero,
  page,
  editLocalDraft,
}: {
  unified: boolean;
  config: BuilderConfig | null;
  canEdit?: boolean;
  editing: string | null;
  setEditing: (v: string | null) => void;
  viewMode: string;
  busy: boolean;
  setDesigning: (v: boolean) => void;
  merchantId?: string;
  hero: ReturnType<typeof templateHeadline>;
  page: string;
  editLocalDraft: (c: BuilderConfig) => void;
}) {
  const { colors } = useTheme();
  const [rewriting, setRewriting] = useState('');
  return (
    <>
      {' '}
      {unified &&
      canEdit &&
      config &&
      editing === null &&
      viewMode === 'chat' &&
      !busy ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setDesigning(true)}
          style={{ padding: 16 }}
        >
          <Text style={{ color: colors.primary, fontWeight: '700' }}>
            Design storefront
          </Text>
        </Pressable>
      ) : null}
      {viewMode === 'chat' &&
        merchantId &&
        hero &&
        !busy &&
        (editing === null ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setEditing(hero.title)}
            style={{ padding: 16 }}
          >
            <Text style={{ color: colors.primary }}>
              {page === 'home'
                ? 'Edit homepage headline'
                : 'Edit page headline'}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.text }}>
              {hero.title}
            </Text>
          </Pressable>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <HeadlineEditor
              merchantId={merchantId}
              title={editing}
              onChange={setEditing}
              busy={!!rewriting}
              setBusy={setRewriting}
            />
            {rewriting ? (
              <Text style={{ color: colors.text }}>{rewriting}</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={!!rewriting}
              onPress={() => {
                try {
                  editLocalDraft(hero.replace(editing));
                  setEditing(null);
                } catch {
                  Alert.alert('Enter a plain text headline.');
                }
              }}
            >
              <Text style={{ color: colors.primary }}>Apply to draft</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!!rewriting}
              onPress={() => setEditing(null)}
            >
              <Text style={{ color: colors.text }}>Cancel</Text>
            </Pressable>
          </View>
        ))}
    </>
  );
}
