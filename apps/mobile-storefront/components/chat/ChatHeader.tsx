import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { SantaAvatar } from './SantaAvatar';
import { styles } from './styles';

export function ChatHeader({
  showSanta,
  santaMode,
  santaAccent,
  onClose,
}: {
  showSanta: boolean;
  santaMode: boolean;
  santaAccent: string;
  onClose: () => void;
}) {
  const colors = Colors[useColorScheme() ?? 'light'];
  const insets = useSafeAreaInsets();
  const closeBackground = santaMode ? 'rgba(255,255,255,0.2)' : colors.muted;
  return (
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
      <View style={styles.headerLeft}>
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
  );
}
