import { useRef, useState } from 'react';
import { Pressable, Text, TextInput } from 'react-native';
import type { BuilderConfig } from '@/hooks/builder-ai-request';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import { editorStyles as s } from './editorStyles';
import { headingInput, readHeading } from './mobile-draft';
export function HeadlineEditor({
  merchantId,
  version,
  title,
  busy,
  setBusy,
  onChange,
}: {
  merchantId: string;
  version?: number;
  title: string;
  busy: boolean;
  setBusy: (value: string) => void;
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  const ink = { color: colors.text };
  const lock = useRef(false);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  async function edit() {
    if (!title?.trim() || !prompt.trim()) return;
    if (lock.current || busy) return;
    lock.current = true;
    setBusy('Writing your headline…');
    setError('');
    try {
      const result = await apiClient<{ config: BuilderConfig }>(
        version === undefined
          ? '/api/builder/gemini'
          : '/api/builder/mobile-draft',
        {
          method: 'POST',
          timeout: 35000,
          body: JSON.stringify(
            version !== undefined
              ? {
                  action: 'rewrite',
                  merchantId,
                  version,
                  title,
                  prompt: prompt.trim(),
                }
              : {
                  merchantId,
                  prompt:
                    'Update only the existing Hero title. Return a short plain text headline. ' +
                    prompt.trim(),
                  currentConfig: headingInput(title),
                }
          ),
        }
      );
      onChange(readHeading(result.config, title));

      setPrompt('');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not rewrite this headline.'
      );
    } finally {
      lock.current = false;
      setBusy('');
    }
  }
  return (
    <>
      <TextInput
        accessibilityLabel="Page headline"
        value={title}
        maxLength={180}
        editable={!busy}
        multiline
        style={[s.title, ink]}
        placeholder="Type a headline"
        placeholderTextColor={colors.textMuted}
        onChangeText={(value) => {
          setError('');
          onChange(value);
        }}
      />
      <TextInput
        accessibilityLabel="Headline instructions"
        value={prompt}
        editable={!busy}
        maxLength={600}
        onChangeText={setPrompt}
        multiline
        placeholder="How should it sound?"
        placeholderTextColor={colors.textMuted}
        style={[
          s.input,
          ink,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
        ]}
      />
      <Pressable
        disabled={!!busy || !prompt.trim() || !title.trim()}
        accessibilityRole="button"
        onPress={edit}
        style={[
          s.button,
          {
            backgroundColor: colors.primary,
            opacity: prompt.trim() ? 1 : 0.5,
          },
        ]}
      >
        <Text style={s.action}>Rewrite headline</Text>
      </Pressable>
      {!!error && (
        <Text accessibilityRole="alert" style={ink}>
          {error}
        </Text>
      )}
    </>
  );
}
