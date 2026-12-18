import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { orderSuccessStyles as styles } from './order-success.styles';

export function OrderSuccessScroll({
  embedded,
  color,
  children,
}: {
  embedded: boolean;
  color: string;
  children: ReactNode;
}) {
  // OxygenCheckoutScreen already provides the theme and outer ScrollView.
  if (embedded) return <SafeAreaView edges={['top']}>{children}</SafeAreaView>;
  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: color }]}
      edges={['top', 'left', 'right']}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
