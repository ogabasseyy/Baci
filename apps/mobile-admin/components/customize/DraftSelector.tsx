import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { editorStyles as s } from './editorStyles';
import { inspectDesigns } from './mobile-draft';
import { PrivateDraftEditor } from './PrivateDraftEditor';
export function DraftSelector({
  merchantId,
  children,
}: {
  merchantId: string;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const [choice, choose] = useState<'custom' | 'template'>();
  const [page, select] = useState('/');
  const query = useQuery({
    queryKey: ['mobile-source', merchantId],
    queryFn: () => inspectDesigns(merchantId),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (query.isPending) return <ActivityIndicator style={s.fill} />;
  if (query.isError)
    return (
      <View style={s.center}>
        <Text style={{ color: colors.text }}>
          Couldn’t check your private draft.
        </Text>
        <Pressable onPress={() => query.refetch()}>
          <Text style={{ color: colors.primary }}>Try again</Text>
        </Pressable>
      </View>
    );
  if (!query.data.draft || choice === 'template') return children;
  if (query.data.editor === 'choose' && !choice)
    return (
      <View style={[s.center, { backgroundColor: colors.background }]}>
        <Text style={[s.title, { color: colors.text }]}>Choose a design</Text>
        <Text style={{ color: colors.text }}>
          Your two designs are saved separately.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => choose('custom')}
          style={[s.button, { backgroundColor: colors.primary }]}
        >
          <Text style={s.action}>
            Custom storefront · revision {query.data.draft.version}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => choose('template')}
          style={s.button}
        >
          <Text style={{ color: colors.primary }}>Edit saved template</Text>
        </Pressable>
      </View>
    );
  return (
    <PrivateDraftEditor
      key={page}
      page={page}
      select={select}
      refresh={() => query.refetch()}
      merchantId={merchantId}
      initial={query.data.draft}
      openStarter={
        query.data.canOpenStarter ? () => choose('template') : undefined
      }
    />
  );
}
