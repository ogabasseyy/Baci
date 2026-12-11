import { buildSpecFromMessageParts } from '@baci/shared/contracts';
import type { UIMessage } from 'ai';
import { StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { AttachedAgentPhoto } from '@/stores/agent-store';
import {
  GenerativeBlockRenderer,
  type ToolPartLike,
} from './GenerativeBlockRenderer';
import { BaciJsonRenderBlock } from './json-render/BaciJsonRenderBlock';

interface AgentMessageBubbleProps {
  message: UIMessage;
  merchantId: string;
  attachedPhoto: AttachedAgentPhoto | null;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

function toToolPartLike(part: UIMessage['parts'][number]): ToolPartLike | null {
  if (!part.type.startsWith('tool-') && part.type !== 'dynamic-tool') {
    return null;
  }
  const toolCallId =
    'toolCallId' in part && typeof part.toolCallId === 'string'
      ? part.toolCallId
      : undefined;
  const toolName =
    'toolName' in part && typeof part.toolName === 'string'
      ? part.toolName
      : undefined;
  const state =
    'state' in part && typeof part.state === 'string' ? part.state : undefined;
  const input = 'input' in part ? part.input : undefined;
  const output = 'output' in part ? part.output : undefined;
  const errorText =
    'errorText' in part && typeof part.errorText === 'string'
      ? part.errorText
      : undefined;
  return {
    type: part.type,
    toolCallId,
    toolName,
    state,
    input,
    output,
    errorText,
  };
}

export function AgentMessageBubble({
  message,
  merchantId,
  attachedPhoto,
  onQuickPrompt,
  onDismissSheet,
}: AgentMessageBubbleProps) {
  const { colors } = useTheme();
  const isUser = message.role === 'user';
  const parts = message.parts ?? [];
  const jsonRenderSpec = isUser ? null : buildSpecFromMessageParts(parts);
  const seenKeys = new Map<string, number>();
  const keyedParts = parts.map((part) => {
    const rawId =
      'toolCallId' in part && typeof part.toolCallId === 'string'
        ? part.toolCallId
        : part.type === 'text'
          ? `text:${part.text.slice(0, 32)}`
          : part.type === 'file'
            ? `file:${'filename' in part ? String(part.filename ?? '') : ''}`
            : part.type;
    const count = (seenKeys.get(rawId) ?? 0) + 1;
    seenKeys.set(rawId, count);
    return { key: `${message.id}-${rawId}-${count}`, part };
  });

  return (
    <View
      style={[
        styles.wrapper,
        isUser ? styles.userWrapper : styles.assistantWrapper,
      ]}
    >
      {keyedParts.map(({ key, part }) => {
        if (part.type === 'text') {
          const text = part.text.trim();
          if (!text) return null;
          return (
            <View
              key={key}
              style={[
                styles.bubble,
                isUser
                  ? { backgroundColor: colors.primary }
                  : {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      borderWidth: 1,
                    },
              ]}
            >
              <Text
                style={[
                  styles.text,
                  { color: isUser ? colors.textOnPrimary : colors.text },
                ]}
              >
                {text}
              </Text>
            </View>
          );
        }

        if (part.type === 'file') {
          return (
            <View
              key={key}
              style={[
                styles.photoBadge,
                { backgroundColor: colors.primaryLight },
              ]}
            >
              <Text style={[styles.photoBadgeText, { color: colors.primary }]}>
                Photo attached
              </Text>
            </View>
          );
        }

        const toolPart = toToolPartLike(part);
        if (toolPart) {
          return (
            <View key={key} style={styles.cardSlot}>
              <GenerativeBlockRenderer
                attachedPhoto={attachedPhoto}
                merchantId={merchantId}
                onDismissSheet={onDismissSheet}
                onQuickPrompt={onQuickPrompt}
                part={toolPart}
              />
            </View>
          );
        }

        return null;
      })}
      {jsonRenderSpec ? (
        <View style={styles.cardSlot}>
          <BaciJsonRenderBlock
            onDismissSheet={onDismissSheet}
            onQuickPrompt={onQuickPrompt}
            spec={jsonRenderSpec}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: SPACING.sm,
    gap: 6,
  },
  userWrapper: {
    alignItems: 'flex-end',
  },
  assistantWrapper: {
    alignItems: 'stretch',
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  text: { fontSize: 14, lineHeight: 20 },
  photoBadge: {
    borderRadius: RADIUS.full,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
  },
  photoBadgeText: { fontSize: 11, fontWeight: '600' },
  cardSlot: { width: '100%' },
});
