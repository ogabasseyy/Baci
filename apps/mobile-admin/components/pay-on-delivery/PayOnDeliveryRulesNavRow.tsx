import Ionicons from '@react-native-vector-icons/ionicons';
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';

interface PayOnDeliveryRulesNavRowProps {
  colors: {
    card: string;
    border: string;
    text: string;
    textSecondary: string;
  };
  shadowStyle?: StyleProp<ViewStyle>;
  onPress: () => void;
}

export function PayOnDeliveryRulesNavRow({
  colors,
  shadowStyle,
  onPress,
}: PayOnDeliveryRulesNavRowProps) {
  return (
    <Pressable
      onPress={onPress}
      pressRetentionOffset={12}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
        shadowStyle,
      ]}
      accessibilityRole="button"
      accessibilityLabel="Manage Pay on Delivery Rules"
    >
      <View style={styles.copy}>
        <Text style={[styles.title, { color: colors.text }]}>
          Manage Pay on Delivery Rules
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Configure product, brand, category &amp; subtotal eligibility
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  copy: {
    flex: 1,
    paddingRight: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
});
