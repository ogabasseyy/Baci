import { SANTA_SAVINGS_GUIDE } from '@baci/shared/constants';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { santaStyles as styles } from './santa-savings.styles';

export function SantaSavingsGuide({
  color,
  backgroundColor,
}: {
  color: string;
  backgroundColor: string;
}) {
  const router = useRouter();
  return (
    <View style={[styles.panel, { backgroundColor }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color }]}>
        How the challenge works
      </Text>
      <Text style={[styles.body, { color }]}>
        New shoppers can join. You can add money manually from Wallet.
      </Text>
      {SANTA_SAVINGS_GUIDE.map(({ title, description }) => (
        <View key={title} style={styles.bannerCopy}>
          <Text
            accessibilityRole="header"
            style={[styles.body, { color, fontWeight: '700' }]}
          >
            {title}
          </Text>
          <Text style={[styles.body, { color }]}>{description}</Text>
        </View>
      ))}
      <Text style={[styles.body, { color }]}>
        Just want to make a Christmas wish? You can write without saving and
        send your wish from 25 to 31 December, Lagos time.
      </Text>
      <Pressable
        accessibilityRole="link"
        style={styles.option}
        onPress={() => router.push('/santa')}
      >
        <Text style={[styles.body, { color }]}>Open Christmas Wishes</Text>
      </Pressable>
    </View>
  );
}
