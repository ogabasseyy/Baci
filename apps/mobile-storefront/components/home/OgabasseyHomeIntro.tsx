import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export function OgabasseyHomeIntro({
  dark,
  onSearch,
}: {
  dark: boolean;
  onSearch: () => void;
}) {
  const colors = dark ? darkColors : lightColors;

  return (
    <View style={[styles.hero, { backgroundColor: colors.background }]}>
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        Big dreams.{'\n'}
        <Text style={{ color: colors.accent }}>Small price tags.</Text>
      </Text>
      <Text style={[styles.description, { color: colors.text }]}>
        Smartphones, laptops &amp; gadgets for everything you want to become
        {'\n'}Learn, create, earn. Your way.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Search smartphones, laptops and gadgets"
        onPress={onSearch}
        style={styles.searchTarget}
      >
        <View
          style={[
            styles.search,
            { backgroundColor: colors.search, borderColor: colors.accent },
          ]}
        >
          <Ionicons name="search-outline" size={19} color={colors.text} />
          <Text style={[styles.searchText, { color: colors.text }]}>
            What’s your next device?
          </Text>
          <View style={styles.searchAction}>
            <Ionicons name="arrow-forward" size={18} color="#fff" />
          </View>
        </View>
      </Pressable>
      <View style={styles.note}>
        <Ionicons name="leaf-outline" size={16} color={colors.leaf} />
        <Text style={[styles.noteText, { color: colors.text }]}>
          Good for your pocket. Kinder to the planet.
        </Text>
      </View>
    </View>
  );
}

const lightColors = {
  background: '#f9ece2',
  text: '#251a16',
  accent: '#ad1825',
  search: '#fffaf6',
  leaf: '#267541',
};

const darkColors = {
  background: '#2b211a',
  text: '#fff3eb',
  accent: '#ff7479',
  search: '#171311',
  leaf: '#86c695',
};

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    gap: 18,
    paddingHorizontal: 20,
    paddingVertical: 26,
  },
  title: {
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -1.5,
    textAlign: 'center',
  },
  description: {
    fontSize: 15,
    textAlign: 'center',
  },
  searchTarget: { alignSelf: 'stretch' },
  search: {
    alignItems: 'center',
    borderRadius: 30,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 10,
    minHeight: 54,
    paddingVertical: 5,
    paddingLeft: 14,
    paddingRight: 5,
  },
  searchText: {
    flex: 1,
    fontSize: 15,
  },
  searchAction: {
    alignItems: 'center',
    backgroundColor: '#b91b27',
    borderRadius: 22,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  note: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  noteText: { flexShrink: 1, fontSize: 12 },
});
