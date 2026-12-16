import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BuilderConfig } from '@/hooks/builder-ai-request';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import { CustomizeViewModeToggle } from './CustomizeViewModeToggle';
import { DesignPanel } from './DesignPanel';
import { validDesign } from './design';
import {
  draftRequest,
  headingInput,
  inspectDesigns,
  readHeading,
  type SourceDraft,
} from './mobile-draft';
import { PagePicker } from './PagePicker';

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

function PrivateDraftEditor({
  page,
  select,
  refresh,
  merchantId,
  initial,
  openStarter,
}: {
  page: string;
  select: (p: string) => void;
  refresh: () => Promise<unknown>;
  openStarter?: () => void;
  merchantId: string;
  initial: SourceDraft;
}) {
  const { colors } = useTheme();
  const current =
    page === '/'
      ? initial
      : {
          version: initial.version,
          title:
            initial.pages?.[page]?.title ??
            (page.split('/')[1] === 'pages'
              ? page.slice(7).replaceAll('-', ' ')
              : page.split('/')[1]),
          design: initial.pages?.[page]?.design ?? null,
        };
  const [design, setDesign] = useState(current.design);
  const [panel, showPanel] = useState(false);
  const [draft, setDraft] = useState(current);
  const [title, setTitle] = useState(current.title);

  const [mode, setMode] = useState<'chat' | 'preview'>('chat');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [png, setPng] = useState('');
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const restyled = JSON.stringify(design) !== JSON.stringify(draft.design);
  const created = page !== '/' && !initial.paths?.includes(page) && !saved;
  const changed = created || title !== draft.title || restyled;
  async function run(label: string, work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setError('');
    setBusy(label);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy('');
      lock.current = false;
    }
  }
  function preview() {
    if (lock.current) return;
    if (design && !validDesign(design)) {
      setError(
        'Use a six-digit hex colour and complete each section with plain text.'
      );
      return;
    }
    if (title !== null && (!title.trim() || /[<>{}\r\n]/.test(title))) {
      setError('Enter a plain text headline before previewing.');
      return;
    }
    setMode('preview');
    if (png) return;
    void run('Rendering your private storefront…', async () => {
      const result = await draftRequest<{ png: string; version: number }>({
        action: 'preview',
        page,
        merchantId,
        version: draft.version,
        ...(restyled ? { design } : {}),
        ...((created || title !== draft.title) && title ? { title } : {}),
      });
      if (!result.png || result.version !== draft.version)
        throw Error('Preview expired. Please retry.');
      setPng(result.png);
    });
  }
  function save() {
    if (!changed || !png) return;
    void run('Saving privately…', async () => {
      const result = await draftRequest<{ version: number }>({
        action: 'save',
        page,
        merchantId,
        version: draft.version,
        ...(restyled ? { design } : {}),
        ...((created || title !== draft.title) && title ? { title } : {}),
        requestId: randomUUID(),
      });
      if (!Number.isInteger(result.version) || result.version <= draft.version)
        throw Error('Reopen Copilot to refresh your draft.');
      setDraft({
        version: result.version,
        title: title?.trim() ?? null,
        design,
      });
      setTitle(title?.trim() ?? null);
      setSaved(true);
      await refresh();
    });
  }
  const ink = { color: colors.text };
  return (
    <SafeAreaView
      edges={['bottom']}
      style={[s.fill, { backgroundColor: colors.background }]}
    >
      <Stack.Screen
        options={{ title: 'AI Copilot', headerRight: () => null }}
      />
      {mode === 'chat' && !busy && (
        <PagePicker
          custom
          pages={[
            ...new Set([
              '/',
              ...(initial.paths ?? []),
              '/collections/[handle]',
              '/products/[handle]',
              page,
            ]),
          ]}
          active={page}
          select={(next) => {
            if (next === page) return;
            if (!changed) select(next);
            else
              Alert.alert(
                'Discard unsaved edits?',
                'Save your draft first to keep these changes.',
                [
                  { text: 'Stay', style: 'cancel' },
                  {
                    text: 'Discard',
                    style: 'destructive',
                    onPress: () => select(next),
                  },
                ]
              );
          }}
        />
      )}
      <CustomizeViewModeToggle
        colors={colors}
        value={mode}
        onChange={(v) => {
          if (!busy) {
            if (v === 'preview') preview();
            else {
              setMode(v);
              setError('');
            }
          }
        }}
      />
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        <Text style={[s.kicker, { color: colors.primary }]}>
          PRIVATE DRAFT ·{' '}
          {changed ? 'UNSAVED' : saved ? 'SAVED' : `REVISION ${draft.version}`}
        </Text>
        {mode === 'chat' ? (
          <>
            {design !== undefined ? (
              <Pressable
                disabled={!!busy}
                accessibilityRole="button"
                onPress={() => showPanel(!panel)}
                style={[s.button, { backgroundColor: colors.card }]}
              >
                <Text style={[s.label, { color: colors.primary }]}>
                  {panel ? 'Edit headline' : 'Design storefront'}
                </Text>
              </Pressable>
            ) : null}
            {panel ? (
              <DesignPanel
                merchantId={merchantId}
                target="custom"
                value={design ?? null}
                disabled={!!busy}
                onChange={(next) => {
                  setDesign(next);
                  setPng('');
                  setSaved(false);
                  setError('');
                }}
              />
            ) : (
              <>
                <Text style={[s.label, ink]}>Page headline</Text>
                {title !== null ? (
                  <HeadlineEditor
                    merchantId={merchantId}
                    title={title}
                    busy={!!busy}
                    setBusy={setBusy}
                    onChange={(value) => {
                      setTitle(value);
                      setSaved(false);
                      setPng('');
                      setError('');
                    }}
                  />
                ) : (
                  <Text style={ink}>
                    Use the full editor to change this layout.
                  </Text>
                )}
              </>
            )}
            {!changed && openStarter ? (
              <Pressable
                disabled={!!busy}
                accessibilityRole="button"
                onPress={openStarter}
              >
                <Text style={{ color: colors.primary }}>
                  Explore starter template
                </Text>
              </Pressable>
            ) : null}
            {changed ? (
              <Pressable disabled={!!busy} onPress={preview}>
                <Text style={[s.label, { color: colors.primary }]}>
                  Review changes
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : png ? (
          <Image
            accessibilityLabel="Private page snapshot"
            resizeMode="contain"
            source={{ uri: `data:image/png;base64,${png}` }}
            style={s.image}
          />
        ) : null}
        {!!busy && (
          <View style={s.center}>
            <ActivityIndicator />
            <Text style={ink}>{busy}</Text>
          </View>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={ink}>
            {error}
          </Text>
        )}
        {mode === 'preview' && !busy && !png ? (
          <Pressable onPress={preview}>
            <Text style={ink}>Retry preview</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      {mode === 'preview' && changed && png ? (
        <Pressable
          accessibilityRole="button"
          disabled={!!busy}
          onPress={save}
          style={[s.button, { backgroundColor: colors.primary, margin: 16 }]}
        >
          <Text style={s.action}>Save private draft</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  fill: { flex: 1 },
  body: { padding: 18, gap: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  kicker: { fontWeight: '700', fontSize: 12, letterSpacing: 1 },
  label: { fontWeight: '600', fontSize: 16 },
  title: { fontSize: 30, fontWeight: '700' },
  input: {
    minHeight: 100,
    padding: 16,
    borderRadius: 15,
    borderWidth: 1,
    fontSize: 17,
    textAlignVertical: 'top',
  },
  button: { alignItems: 'center', padding: 15, borderRadius: 14 },
  action: { color: '#fff', fontWeight: '700', fontSize: 16 },
  image: { width: '100%', aspectRatio: 390 / 900 },
});

export function HeadlineEditor({
  merchantId,
  title,
  busy,
  setBusy,
  onChange,
}: {
  merchantId: string;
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
        '/api/builder/gemini',
        {
          method: 'POST',
          timeout: 35000,
          body: JSON.stringify({
            merchantId,
            prompt:
              'Update only the existing Hero title. Return a short plain text headline. ' +
              prompt.trim(),
            currentConfig: headingInput(title),
          }),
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
