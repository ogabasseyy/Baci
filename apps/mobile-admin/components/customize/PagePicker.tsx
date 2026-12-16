import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
export function PagePicker({
  pages,
  active,
  select,
  custom = false,
}: {
  pages: string[];
  active: string;
  select: (path: string) => void;
  custom?: boolean;
}) {
  const { colors: c } = useTheme();
  const [adding, show] = useState(false);
  const [slug, edit] = useState('');
  const valid =
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) &&
    !['checkout', 'cart', 'account', 'orders', 'admin', 'api', 'home'].includes(
      slug
    ) &&
    (!custom ||
      ![
        'about',
        'contact',
        'blog',
        'faq',
        'privacy',
        'terms',
        'rewards',
      ].includes(slug));
  return (
    <View style={{ paddingHorizontal: 12 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {pages.map((page) => (
          <Pressable
            accessibilityRole="button"
            key={page}
            accessibilityState={{ selected: page === active }}
            onPress={() => select(page)}
          >
            <Text
              style={{
                padding: 12,
                fontWeight: '600',
                color: page === active ? c.primary : c.text,
              }}
            >
              {page === '/'
                ? 'Home'
                : page
                    .replace('/pages/', '')
                    .replace('/[handle]', '')
                    .replace(/^\//, '')}
            </Text>
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" onPress={() => show(!adding)}>
          <Text style={{ color: c.primary, padding: 12 }}>+ Page</Text>
        </Pressable>
      </ScrollView>
      {adding && (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            value={slug}
            maxLength={55}
            accessibilityLabel="Page slug"
            placeholder="Page slug, e.g. our-story"
            placeholderTextColor={c.textMuted}
            onChangeText={edit}
            style={{ flex: 1, color: c.text, padding: 12 }}
          />
          <Pressable
            accessibilityRole="button"
            disabled={!valid}
            onPress={() => {
              show(false);
              select(custom ? `/pages/${slug}` : slug);
            }}
          >
            <Text
              style={{ color: valid ? c.primary : c.textMuted, padding: 12 }}
            >
              Open
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
