import * as picker from 'expo-image-picker';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import { type Design, defaults } from './design';
export function DesignPanel({
  merchantId,
  target,
  value,
  onChange,
  disabled = false,
}: {
  merchantId: string;
  target: 'custom' | 'template';
  value: Design | null;
  onChange: (value: Design | null) => void;
  disabled?: boolean;
}) {
  const { colors: c } = useTheme();
  const design = value ?? defaults;
  const sections = design.sections ?? [];
  const field = {
    color: c.text,
    backgroundColor: c.card,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
  };
  const [uploading, upload] = useState(false);
  const [message, notify] = useState('');
  async function pick() {
    upload(true);
    notify('');
    try {
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.8,
      });
      if (result.canceled) return;
      const bytes = result.assets[0]?.base64;
      if (!bytes || bytes.length > 2800000) {
        notify('Choose an image under 2 MB.');
        return;
      }
      const photo = await apiClient<{ url?: string; assetId?: string }>(
        '/api/builder/mobile-draft',
        {
          method: 'POST',
          body: JSON.stringify({ action: 'upload', bytes, merchantId, target }),
        }
      );
      if (target === 'custom' ? !photo.assetId : !photo.url) throw Error();
      onChange({
        ...design,
        image: 'upload',
        assetId: photo.assetId,
        url: photo.url,
      });
    } catch (error) {
      notify(
        error instanceof Error && error.message.includes('permission')
          ? 'Allow photo access to choose an image.'
          : 'Could not upload this image. Try a smaller JPEG or PNG.'
      );
    } finally {
      upload(false);
    }
  }
  const ink = { color: c.text };
  function options<K extends 'image' | 'placement' | 'layout' | 'accent'>(
    key: K,
    label: string,
    values: [Design[K], string][]
  ) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={[ink, { fontWeight: '600' }]}>{label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
          {values.map(([v, name]) => {
            const selected = design[key] === v;
            return (
              <Pressable
                key={name}
                disabled={disabled}
                accessibilityState={{ selected }}
                accessibilityRole="button"
                onPress={() =>
                  onChange({
                    ...design,
                    [key]: v,
                    ...(key === 'image'
                      ? { assetId: undefined, url: undefined }
                      : {}),
                  })
                }
                style={{
                  borderRadius: 12,
                  minHeight: 44,
                  paddingHorizontal: 12,
                  alignItems: 'center',
                  flexDirection: 'row',
                  gap: 6,
                  backgroundColor: selected ? c.primary : c.card,
                  borderWidth: 1,
                  borderColor: selected ? c.primary : c.border,
                }}
              >
                {key === 'accent' && v ? (
                  <View
                    style={{
                      backgroundColor: v,
                      width: 16,
                      height: 16,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: 'white',
                    }}
                  />
                ) : null}
                <Text
                  style={{
                    color: selected ? c.textOnPrimary : c.text,
                    fontWeight: '600',
                  }}
                >
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <View
      pointerEvents={uploading ? 'none' : 'auto'}
      style={{ gap: 14, paddingVertical: 10 }}
    >
      {options('layout', 'Page layout', [
        ['original', 'Original'],
        ['gallery', 'Shop first'],
        ['editorial', 'Editorial'],
      ])}
      {options('accent', 'Accent colour', [
        ['#203fd3', 'Blue'],
        ['#084936', 'Pine'],
        ['#92264b', 'Berry'],
      ])}
      <TextInput
        accessibilityLabel="Custom hex colour"
        placeholder="#123456"
        placeholderTextColor={c.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={7}
        editable={!disabled}
        style={field}
        value={design.accent ?? ''}
        onChangeText={(value) => onChange({ ...design, accent: value || null })}
      />
      {options('image', 'Banner image', [
        ['none', 'None'],
        ['waves', 'Waves'],
        ['sun', 'Sunset'],
      ])}
      <Pressable
        disabled={disabled || uploading}
        accessibilityRole="button"
        onPress={pick}
      >
        <Text style={{ color: c.primary, paddingVertical: 8 }}>
          {uploading
            ? 'Uploading…'
            : design.image === 'upload'
              ? 'Replace uploaded banner'
              : 'Upload banner'}
        </Text>
      </Pressable>
      {target === 'template' && (
        <Text style={ink}>Template images use your public media library.</Text>
      )}
      {!!message && <Text style={ink}>{message}</Text>}
      <TextInput
        accessibilityLabel="Announcement"
        maxLength={90}
        editable={!disabled}
        placeholder="Add an announcement"
        placeholderTextColor={c.textMuted}
        value={design.note}
        onChangeText={(note) => onChange({ ...design, note })}
        style={[
          ink,
          {
            backgroundColor: c.card,
            padding: 12,
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 12,
          },
        ]}
      />
      {sections.map((section, i) => (
        <View
          key={['first', 'second', 'third', 'fourth'][i]}
          style={{ gap: 8 }}
        >
          <Text style={ink}>Section {i + 1}</Text>
          {(['title', 'body'] as const).map((k) => (
            <TextInput
              key={k}
              accessibilityLabel={`Section ${i + 1} ${k}`}
              placeholder={k === 'title' ? 'Heading' : 'Description'}
              placeholderTextColor={c.textMuted}
              editable={!disabled}
              value={section[k]}
              style={field}
              maxLength={k === 'title' ? 60 : 180}
              onChangeText={(value) =>
                onChange({
                  ...design,
                  sections: sections.map((item, j) =>
                    i === j ? { ...item, [k]: value } : item
                  ),
                })
              }
            />
          ))}
          <View style={{ flexDirection: 'row', gap: 20 }}>
            {i > 0 && (
              <Pressable
                disabled={disabled}
                accessibilityRole="button"
                onPress={() => {
                  const moved = [...sections];
                  moved.splice(i - 1, 0, ...moved.splice(i, 1));
                  onChange({ ...design, sections: moved });
                }}
              >
                <Text style={{ color: c.primary, paddingVertical: 12 }}>
                  Move up
                </Text>
              </Pressable>
            )}
            <Pressable
              disabled={disabled}
              accessibilityRole="button"
              onPress={() =>
                onChange({
                  ...design,
                  sections: sections.filter((_, j) => i !== j),
                })
              }
            >
              <Text style={{ color: c.primary, paddingVertical: 12 }}>
                Remove section
              </Text>
            </Pressable>
          </View>
        </View>
      ))}
      {sections.length < 4 && (
        <Pressable
          disabled={disabled}
          accessibilityRole="button"
          onPress={() =>
            onChange({
              ...design,
              sections: [...sections, { title: '', body: '' }],
            })
          }
        >
          <Text style={{ color: c.primary, paddingVertical: 12 }}>
            + Add section
          </Text>
        </Pressable>
      )}
      {options('placement', 'Banner and sections', [
        ['top', 'Before content'],
        ['bottom', 'After content'],
      ])}
      <Pressable
        disabled={disabled}
        accessibilityRole="button"
        onPress={() => onChange(null)}
      >
        <Text style={{ color: c.primary, paddingVertical: 8 }}>
          Reset design
        </Text>
      </Pressable>
    </View>
  );
}
