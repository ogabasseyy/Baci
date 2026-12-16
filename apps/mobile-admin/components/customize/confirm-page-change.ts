import { Alert } from 'react-native';
export function confirmPageChange(onPress: () => void) {
  Alert.alert(
    'Discard unsaved edits?',
    'Save your draft first to keep these changes.',
    [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress,
      },
    ]
  );
}
