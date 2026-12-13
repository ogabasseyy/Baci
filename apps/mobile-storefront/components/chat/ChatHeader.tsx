import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { SANTA_SAVINGS_PALETTE as palette } from '@/constants/santa-savings-palette';
import { SantaAvatar } from './SantaAvatar';
import { styles } from './styles';

export function ChatHeader({
  showSanta,
  santaMode,
  santaAccent,
  onClose,
  onWriteLetter,
  onBackToChat,
}: {
  showSanta: boolean;
  santaMode: boolean;
  santaAccent: string;
  onClose: () => void;
  onWriteLetter?: () => void;
  onBackToChat?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const invite = showSanta && !santaMode && onWriteLetter;
  const openWriter = () => {
    Keyboard.dismiss();
    onWriteLetter?.();
  };
  const colors = Colors[useColorScheme() ?? 'light'];
  const insets = useSafeAreaInsets();
  const closeBackground = santaMode ? 'rgba(255,255,255,0.2)' : colors.muted;
  return (
    <>
      <View
        style={[
          styles.header,
          {
            backgroundColor: santaMode ? santaAccent : colors.card,
            borderBottomColor: colors.border,
            paddingTop: insets.top + 12,
          },
        ]}
      >
        <View style={[styles.headerLeft, { flex: 1 }]}>
          {onBackToChat && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Return to shopping chat"
              style={banner.icon}
              onPress={() => {
                Keyboard.dismiss();
                onBackToChat();
              }}
            >
              <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
            </Pressable>
          )}
          {showSanta ? (
            <SantaAvatar
              size={styles.headerAvatar.width}
              testID="santa-head-header"
            />
          ) : (
            <View
              style={[styles.headerAvatar, { backgroundColor: colors.muted }]}
            >
              <Text style={styles.headerAvatarEmoji}>✨</Text>
            </View>
          )}
          <View>
            <Text
              style={[
                styles.headerTitle,
                { color: santaMode ? '#FFFFFF' : colors.text },
              ]}
            >
              {showSanta ? 'Santa' : 'Ogabassey AI'}
            </Text>
            <Text
              style={[
                styles.headerSubtitle,
                {
                  color: santaMode
                    ? 'rgba(255,255,255,0.7)'
                    : colors.textSecondary,
                },
              ]}
            >
              {showSanta ? 'Powered by Ekaette' : 'Online'}
            </Text>
          </View>
        </View>
        {invite && collapsed && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Write a letter to Santa"
            style={banner.icon}
            onPress={openWriter}
          >
            <Ionicons name="mail-outline" size={22} color={colors.text} />
          </Pressable>
        )}
        <Pressable
          style={[styles.closeButton, { backgroundColor: closeBackground }]}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close chat"
        >
          <Ionicons
            name="close"
            size={20}
            color={santaMode ? '#FFFFFF' : colors.text}
          />
        </Pressable>
      </View>
      {invite && !collapsed && (
        <View style={banner.row}>
          <Pressable
            style={banner.action}
            accessibilityRole="button"
            accessibilityLabel="Write a letter to Santa"
            onPress={openWriter}
          >
            <Ionicons name="mail-outline" size={19} color={palette.highlight} />
            <Text style={banner.title}>Write a letter to Santa</Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={palette.highlight}
            />
          </Pressable>
          <Pressable
            style={banner.icon}
            accessibilityLabel="Dismiss letter invitation"
            accessibilityRole="button"
            onPress={() => setCollapsed(true)}
          >
            <Ionicons name="close" size={17} color={palette.background} />
          </Pressable>
        </View>
      )}
    </>
  );
}

const banner = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderBottomWidth: 1,
    borderColor: palette.progressTrack,
  },
  action: {
    flex: 1,
    minHeight: 46,
    paddingLeft: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  icon: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: palette.background,
    flexShrink: 1,
  },
});
