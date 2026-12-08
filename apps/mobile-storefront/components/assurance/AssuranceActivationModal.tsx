import Ionicons from '@react-native-vector-icons/ionicons';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import {
  type ActivatableAssuranceItem,
  activateCustomerAssurance,
} from './assurance-api';

interface AssuranceActivationModalProps {
  item: ActivatableAssuranceItem | null;
  visible: boolean;
  onClose: () => void;
  onActivated: (inspectionLink: string | null) => void;
}

export function AssuranceActivationModal({
  item,
  visible,
  onClose,
  onActivated,
}: AssuranceActivationModalProps) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [imei, setImei] = useState(item?.imei || '');
  const [serialNumber, setSerialNumber] = useState(item?.serialNumber || '');
  const [deviceColor, setDeviceColor] = useState(item?.deviceColor || 'Black');
  const [photo, setPhoto] = useState<{
    uri: string;
    name: string;
    type: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!item) return null;
  const isLaptop = item.deviceType === 'Laptop';

  const pickPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    const asset = res.assets?.[0];
    if (!res.canceled && asset?.uri) {
      setPhoto({
        uri: asset.uri,
        name: asset.fileName || 'device-photo.jpg',
        type: asset.mimeType || 'image/jpeg',
      });
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth.trim())) {
      setError('Enter Date of Birth in YYYY-MM-DD format (e.g. 1995-05-10).');
      return;
    }
    const effectiveSerial =
      serialNumber.trim() || (!isLaptop ? imei.trim() : '');
    if (isLaptop && effectiveSerial.length < 10) {
      setError('Laptop serial number must be at least 10 characters.');
      return;
    }
    if (!isLaptop && !imei.trim() && !effectiveSerial) {
      setError('Enter your device IMEI or serial number.');
      return;
    }
    if (!photo) {
      setError(
        'Please upload a clear photo of your device to activate protection.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await activateCustomerAssurance({
        orderId: item.orderId,
        orderItemId: item.orderItemId,
        gender,
        dateOfBirth: dateOfBirth.trim(),
        imei: imei.trim() || undefined,
        serialNumber: effectiveSerial || undefined,
        deviceColor: deviceColor.trim() || 'Black',
        deviceType: item.deviceType,
        deviceMake: item.deviceMake,
        deviceModel: item.deviceModel,
        photoUri: photo.uri,
        photoName: photo.name,
        photoType: photo.type,
      });
      onActivated(result.inspectionLink ?? null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[s.wrap, { backgroundColor: colors.background }]}>
        <View style={[s.header, { borderBottomColor: colors.border }]}>
          <Text style={[s.title, { color: colors.text }]}>
            Activate Protection
          </Text>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Close form">
            <Ionicons name="close" size={24} color={colors.text} />
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={s.body}>
          <Text style={[s.subtitle, { color: colors.textSecondary }]}>
            Confirm details for {item.name}. Next you will complete a quick
            device inspection to unlock claims.
          </Text>

          <Text style={[s.label, { color: colors.text }]}>Gender</Text>
          <View style={s.row}>
            {(['Male', 'Female'] as const).map((g) => (
              <TouchableOpacity
                key={g}
                onPress={() => setGender(g)}
                style={[
                  s.chip,
                  {
                    borderColor: gender === g ? BRAND.primary : colors.border,
                    backgroundColor:
                      gender === g ? `${BRAND.primary}15` : colors.card,
                  },
                ]}
              >
                <Text
                  style={{
                    color: gender === g ? BRAND.primary : colors.text,
                    fontWeight: '600',
                  }}
                >
                  {g}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[s.label, { color: colors.text }]}>
            Date of Birth (YYYY-MM-DD)
          </Text>
          <TextInput
            value={dateOfBirth}
            onChangeText={setDateOfBirth}
            placeholder="1995-05-10"
            placeholderTextColor={colors.textSecondary}
            style={[
              s.input,
              { color: colors.text, borderColor: colors.border },
            ]}
          />

          {!isLaptop && (
            <>
              <Text style={[s.label, { color: colors.text }]}>Device IMEI</Text>
              <TextInput
                value={imei}
                onChangeText={setImei}
                placeholder="Dial *#06# to view IMEI"
                placeholderTextColor={colors.textSecondary}
                style={[
                  s.input,
                  { color: colors.text, borderColor: colors.border },
                ]}
              />
            </>
          )}

          <Text style={[s.label, { color: colors.text }]}>
            Serial Number{isLaptop ? ' (min 10 characters)' : ''}
          </Text>
          <TextInput
            value={serialNumber}
            onChangeText={setSerialNumber}
            placeholder={isLaptop ? 'C02YM1234567' : 'Device Serial Number'}
            placeholderTextColor={colors.textSecondary}
            style={[
              s.input,
              { color: colors.text, borderColor: colors.border },
            ]}
          />

          <Text style={[s.label, { color: colors.text }]}>Device Color</Text>
          <TextInput
            value={deviceColor}
            onChangeText={setDeviceColor}
            placeholder="Black"
            placeholderTextColor={colors.textSecondary}
            style={[
              s.input,
              { color: colors.text, borderColor: colors.border },
            ]}
          />

          <TouchableOpacity
            onPress={() => void pickPhoto()}
            style={[s.uploadBtn, { borderColor: colors.border }]}
          >
            <Ionicons name="camera-outline" size={20} color={BRAND.primary} />
            <Text style={{ color: colors.text, fontWeight: '600' }}>
              {photo
                ? `Selected: ${photo.name}`
                : 'Upload Device Photo (required)'}
            </Text>
          </TouchableOpacity>

          {error && <Text style={s.error}>{error}</Text>}

          <TouchableOpacity
            onPress={() => void handleSubmit()}
            disabled={submitting}
            style={[s.submitBtn, { backgroundColor: BRAND.primary }]}
          >
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={s.submitText}>Activate Protection</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
  },
  title: { fontSize: 18, fontWeight: '700' },
  body: { padding: 16, gap: 12 },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  row: { flexDirection: 'row', gap: 10 },
  chip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 10,
    padding: 12,
    marginTop: 6,
  },
  error: { color: '#dc2626', fontSize: 13, fontWeight: '500' },
  submitBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  submitText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
