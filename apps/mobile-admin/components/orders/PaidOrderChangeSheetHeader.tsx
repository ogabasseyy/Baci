import { Pressable, Text, View } from 'react-native';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

export function PaidOrderChangeSheetHeader({
  title,
  busy,
  onClose,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: SPACING.sm,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{
          color: colors.text,
          fontSize: 25,
          fontWeight: '700',
          flexShrink: 1,
        }}
      >
        {title}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onClose}
        style={{
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: SPACING.sm,
        }}
      >
        <Text style={{ color: colors.primary, fontWeight: '600' }}>Close</Text>
      </Pressable>
    </View>
  );
}
