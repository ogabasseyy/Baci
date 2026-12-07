import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { pickAgentPhoto } from '@/hooks/agent/agent-photo-attach';
import { useTheme } from '@/hooks/useTheme';
import type { AttachedAgentPhoto } from '@/stores/agent-store';

interface AgentChatComposerProps {
  autoFocus?: boolean;
  isBusy: boolean;
  attachedPhoto: AttachedAgentPhoto | null;
  onAttachPhoto: (photo: AttachedAgentPhoto | null) => void;
  onSend: (text: string, photo: AttachedAgentPhoto | null) => Promise<void>;
  onStop: () => void;
}

export function AgentChatComposer({
  autoFocus = false,
  isBusy,
  attachedPhoto,
  onAttachPhoto,
  onSend,
  onStop,
}: AgentChatComposerProps) {
  const { colors } = useTheme();
  const [text, setText] = useState('');

  const handlePickPhoto = async (source: 'camera' | 'library') => {
    try {
      const photo = await pickAgentPhoto(source);
      if (photo) {
        onAttachPhoto(photo);
      }
    } catch (err) {
      Alert.alert(
        'Photo unavailable',
        err instanceof Error ? err.message : 'Unable to attach photo.'
      );
    }
  };

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed && !attachedPhoto) return;
    const currentPhoto = attachedPhoto;
    setText('');
    await onSend(trimmed, currentPhoto);
  };

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.card, borderTopColor: colors.border },
      ]}
    >
      {attachedPhoto && (
        <View
          style={[
            styles.attachmentBar,
            { backgroundColor: colors.primaryLight },
          ]}
        >
          <Ionicons color={colors.primary} name="image-outline" size={16} />
          <Text
            numberOfLines={1}
            style={[styles.attachmentText, { color: colors.primary }]}
          >
            {attachedPhoto.fileName}
          </Text>
          <Pressable
            accessibilityLabel="Remove attached photo"
            accessibilityRole="button"
            onPress={() => onAttachPhoto(null)}
          >
            <Ionicons color={colors.primary} name="close-circle" size={18} />
          </Pressable>
        </View>
      )}

      <View style={styles.inputRow}>
        <Pressable
          accessibilityLabel="Take product photo"
          accessibilityRole="button"
          disabled={isBusy}
          onPress={() => void handlePickPhoto('camera')}
          style={[styles.iconBtn, { backgroundColor: colors.inputBg }]}
        >
          <Ionicons color={colors.text} name="camera-outline" size={20} />
        </Pressable>

        <Pressable
          accessibilityLabel="Choose product photo"
          accessibilityRole="button"
          disabled={isBusy}
          onPress={() => void handlePickPhoto('library')}
          style={[styles.iconBtn, { backgroundColor: colors.inputBg }]}
        >
          <Ionicons color={colors.text} name="image-outline" size={20} />
        </Pressable>

        <TextInput
          autoFocus={autoFocus}
          editable={!isBusy}
          multiline
          onChangeText={setText}
          placeholder="Ask Baci about orders, stock, or snap a product..."
          placeholderTextColor={colors.placeholder}
          style={[
            styles.input,
            {
              backgroundColor: colors.inputBg,
              color: colors.text,
              borderColor: colors.border,
            },
          ]}
          value={text}
        />

        {isBusy ? (
          <Pressable
            accessibilityLabel="Stop generating"
            accessibilityRole="button"
            onPress={onStop}
            style={[styles.sendBtn, { backgroundColor: colors.error }]}
          >
            <Ionicons color={colors.textOnPrimary} name="stop" size={18} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel="Send message"
            accessibilityRole="button"
            disabled={!text.trim() && !attachedPhoto}
            onPress={() => void handleSubmit()}
            style={[
              styles.sendBtn,
              {
                backgroundColor:
                  text.trim() || attachedPhoto ? colors.primary : colors.border,
              },
            ]}
          >
            <Ionicons color={colors.textOnPrimary} name="arrow-up" size={18} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.xs,
  },
  attachmentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  attachmentText: { fontSize: 12, fontWeight: '600', flex: 1 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: SPACING.xs,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 8,
    fontSize: 14,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
