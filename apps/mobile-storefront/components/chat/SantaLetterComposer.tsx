import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SANTA_SAVINGS_PALETTE as palette } from '@/constants/santa-savings-palette';
import { santaEvents } from '@/services/santa-events';

interface LetterProps {
  draftKey: string;
  error?: string;
  retryText?: string;
  onDraftChange?: (value: string) => void;
  canSend: boolean;
  onQuestion: () => void;
  onViewReply?: () => void;
  onSavings?: () => void;
  onSend: (text: string) => void;
}

export function SantaLetterComposer({
  draftKey,
  error,
  retryText,
  onDraftChange,
  canSend,
  onQuestion,
  onViewReply,
  onSavings,
  onSend,
}: LetterProps) {
  const { bottom } = useSafeAreaInsets();
  const [guide, setGuide] = useState(false);
  const [initialText] = useState(retryText);
  const [letter, setLetter] = useState(initialText ?? '');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(draftKey)
      .then((draft) => {
        if (!active) return;
        setLetter(initialText ?? draft ?? '');
        setSaved(draft ?? '');
      })
      .catch(() => {
        if (active)
          setNotice('We couldn’t load your draft. You can still write here.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [draftKey, initialText]);

  async function saveDraft(remove = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (remove) {
        await SecureStore.deleteItemAsync(draftKey);
        setSaved('');
        setLetter('');
        onDraftChange?.('');
        setNotice('Draft deleted.');
      } else {
        const savedDraft = santaEvents.completion(
          'santa_letter_draft_saved',
          'chat'
        );
        await SecureStore.setItemAsync(draftKey, letter);
        savedDraft();
        setSaved(letter);
        setNotice(
          'Draft saved on this device. From 25 December, open chat and tap Write a letter to Santa to send it.'
        );
      }
    } catch {
      setNotice(
        remove
          ? 'We couldn’t delete your draft. Try again.'
          : 'We couldn’t save your draft. Try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  const disabled = busy || !letter.trim();
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.page, { paddingBottom: bottom + 24 }]}
    >
      <Text accessibilityRole="header" style={styles.title}>
        Write a letter to Santa
      </Text>
      {onViewReply && (
        <Pressable
          accessibilityRole="button"
          style={styles.link}
          onPress={onViewReply}
        >
          <Text style={styles.linkText}>View Santa’s last reply</Text>
        </Pressable>
      )}
      <Text style={styles.body}>
        {canSend
          ? 'Send your letter by 31 December, Lagos time. Look for Santa’s reply here.'
          : 'Write now and save your draft. Come back to send it from 25 to 31 December, Lagos time.'}
      </Text>
      <Text style={styles.note}>
        Anyone can write. The Savings Challenge is optional.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: guide }}
        style={styles.link}
        onPress={() => setGuide(!guide)}
      >
        <Text style={styles.linkText}>
          {guide ? 'Hide guide' : 'How to write a letter to Santa'}
        </Text>
      </Pressable>
      {guide && (
        <View style={styles.guide}>
          <Text style={styles.body}>
            1. Start with “Dear Santa” and name the gadget you’d love.
          </Text>
          <Text style={styles.body}>
            2. Tell Santa what you’d use it for and why it matters to you.
          </Text>
          <Text style={styles.body}>
            3. Share your budget. If you’ve been putting a little aside each
            day, tell Santa about it.
          </Text>
          <Text style={styles.example}>
            “Dear Santa, I bake cakes in Ibadan. I’d love an iPhone 13 to take
            better photos of my cakes. I can pay ₦350,000. Can you help me with
            the rest?”
          </Text>
          <Text style={styles.body}>
            {canSend
              ? '4. Tap Send to Santa and look for his reply in this chat.'
              : '4. Tap Save draft. From 25 December, tap the floating Santa head, choose Write a letter to Santa, then tap Send to Santa.'}
          </Text>
          <Text style={styles.note}>
            Keep your address, card details and PIN private. A wish is never
            guaranteed.
          </Text>
        </View>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.note}>
          {error}
        </Text>
      )}
      <TextInput
        accessibilityLabel="Your letter to Santa"
        placeholder="Dear Santa, this Christmas I’d love…"
        placeholderTextColor="#795E52"
        multiline
        textAlignVertical="top"
        maxLength={500}
        editable={!busy}
        style={styles.paper}
        value={letter}
        onChangeText={(value) => {
          setLetter(value);
          onDraftChange?.(value);
          setNotice('');
        }}
      />
      <Text style={styles.count}>{letter.length}/500</Text>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {notice}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        style={[styles.primary, disabled && styles.disabled]}
        onPress={() => (canSend ? onSend(letter.trim()) : void saveDraft())}
      >
        <Text style={styles.primaryText}>
          {canSend ? 'Send to Santa' : 'Save draft'}
        </Text>
      </Pressable>
      {!canSend && (
        <Text style={styles.note}>
          {draftKey.endsWith('.guest')
            ? 'Anyone using this device as a guest can open a saved draft.'
            : 'Your draft stays on this device for this account.'}
        </Text>
      )}
      {saved ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={styles.link}
          onPress={() => void saveDraft(true)}
        >
          <Text style={styles.linkText}>Delete draft</Text>
        </Pressable>
      ) : null}
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          style={styles.link}
          onPress={onQuestion}
        >
          <Text style={styles.linkText}>Back to chat</Text>
        </Pressable>
        {onSavings && (
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={onSavings}
          >
            <Text style={styles.linkText}>Explore the Savings Challenge</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 10, backgroundColor: palette.surface, flexGrow: 1 },
  title: {
    color: palette.background,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  body: { color: '#321A18', fontSize: 16, lineHeight: 24 },
  note: { color: '#514136', fontSize: 14, lineHeight: 21 },
  guide: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 16, gap: 12 },
  example: {
    fontSize: 16,
    lineHeight: 24,
    fontStyle: 'italic',
    color: palette.background,
    borderLeftWidth: 3,
    borderColor: '#E6A63F',
    paddingLeft: 12,
  },
  paper: {
    color: '#321A18',
    backgroundColor: '#FFFFFF',
    fontSize: 17,
    lineHeight: 25,
    minHeight: 160,
    maxHeight: 260,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#9F7761',
    padding: 16,
  },
  count: { textAlign: 'right', color: '#665047', fontSize: 13 },
  primary: {
    padding: 16,
    alignItems: 'center',
    borderRadius: 14,
    backgroundColor: palette.highlight,
  },
  primaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 17 },
  disabled: { backgroundColor: '#795F64' },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: {
    color: palette.highlight,
    fontSize: 16,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  footer: {
    alignItems: 'center',
    borderTopWidth: 1,
    borderColor: palette.progressTrack,
    paddingTop: 8,
  },
});
