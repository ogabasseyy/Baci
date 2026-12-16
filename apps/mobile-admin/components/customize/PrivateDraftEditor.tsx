import { randomUUID } from 'expo-crypto';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/useTheme';
import { CustomizeViewModeToggle } from './CustomizeViewModeToggle';
import { DesignPanel } from './DesignPanel';
import { validDesign } from './design';
import { editorStyles as s } from './editorStyles';
import { HeadlineEditor } from './HeadlineEditor';
import {
  draftRequest,
  editablePages,
  pageDraft,
  type SourceDraft,
} from './mobile-draft';
import { PagePicker } from './PagePicker';
export function PrivateDraftEditor({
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
  const current = pageDraft(initial, page);
  const [design, setDesign] = useState(current.design);
  const [panel, showPanel] = useState(false);
  const [draft, setDraft] = useState(current);
  const [title, setTitle] = useState(current.title);

  const [mode, setMode] = useState<'chat' | 'preview'>('chat');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<{ key: string; png: string }>();
  const snapshotKey = (v: number, t: string | null) =>
    JSON.stringify([merchantId, page, v, t, design]);
  const key = snapshotKey(draft.version, title);
  const png = snapshot?.key === key ? snapshot.png : undefined;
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
      setSnapshot({ key, png: result.png });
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
      const savedTitle = title?.trim() ?? null;
      setDraft({
        version: result.version,
        title: savedTitle,
        design,
      });
      setTitle(savedTitle);
      setSnapshot({ key: snapshotKey(result.version, savedTitle), png });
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
          pages={editablePages(
            initial.paths,
            page,
            initial.canCreateCollection
          )}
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
                onUploading={(pending) => {
                  lock.current = pending;
                  setBusy(pending ? 'Uploading' : '');
                }}
                merchantId={merchantId}
                target="custom"
                value={design ?? null}
                disabled={!!busy}
                onChange={(next) => {
                  setDesign(next);
                  setSnapshot(undefined);
                  setSaved(false);
                  setError('');
                }}
              />
            ) : (
              <>
                <Text style={[s.label, ink]}>Page headline</Text>
                {title !== null ? (
                  <HeadlineEditor
                    version={draft.version}
                    merchantId={merchantId}
                    title={title}
                    busy={!!busy}
                    setBusy={setBusy}
                    onChange={(value) => {
                      setTitle(value);
                      setSaved(false);
                      setSnapshot(undefined);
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
