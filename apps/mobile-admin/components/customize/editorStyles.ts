import { StyleSheet } from 'react-native';
export const editorStyles = StyleSheet.create({
  fill: { flex: 1 },
  body: { padding: 18, gap: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  kicker: { fontWeight: '700', fontSize: 12, letterSpacing: 1 },
  label: { fontWeight: '600', fontSize: 16 },
  title: { fontSize: 30, fontWeight: '700' },
  input: {
    minHeight: 100,
    padding: 16,
    borderRadius: 15,
    borderWidth: 1,
    fontSize: 17,
    textAlignVertical: 'top',
  },
  button: { alignItems: 'center', padding: 15, borderRadius: 14 },
  action: { color: '#fff', fontWeight: '700', fontSize: 16 },
  image: { width: '100%', aspectRatio: 390 / 900 },
});
