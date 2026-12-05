import { Alert, Platform, ToastAndroid } from 'react-native';

const cartAlertTitles = {
  error: 'Stock Error',
  info: 'Cart',
  success: 'Success',
};

export function showCartToast(
  message: string,
  type: keyof typeof cartAlertTitles = 'error'
) {
  if (Platform.OS === 'android') {
    ToastAndroid.show(message, ToastAndroid.SHORT);
    return;
  }

  Alert.alert(cartAlertTitles[type], message, [{ text: 'OK' }], {
    cancelable: true,
  });
}
