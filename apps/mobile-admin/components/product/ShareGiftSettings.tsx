import {
  type GiftAction,
  type GiftForm,
  updateGiftSettings,
} from '@baci/shared/lib/share-gift-settings';
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
export function ShareGiftSettings({
  productId,
  colors,
}: {
  productId: string;
  colors: ThemeColors;
}) {
  const [form, setForm] = useState<GiftForm>();
  const [showOptions, setShowOptions] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    updateGiftSettings(request, productId, 'read')
      .then((value) => {
        if (active) setForm(value);
      })
      .catch((error) => {
        if (active) setMessage(error.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [productId]);
  async function run(action: GiftAction) {
    setBusy(true);
    setMessage('');
    try {
      setForm(await updateGiftSettings(request, productId, action, form));
      setShowOptions(action === 'search');
      if (action === 'save') setMessage('Share & Earn saved.');
      if (action === 'disable') setMessage('Share & Earn disabled.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Please retry.');
    } finally {
      setBusy(false);
    }
  }
  function edit(patch: Partial<GiftForm>) {
    if (patch.gift || patch.search !== undefined) setShowOptions(false);
    if (form) setForm({ ...form, ...patch });
    setMessage('');
  }

  const text = { color: colors.text };
  function button(label: string, press: () => void, key = label) {
    return (
      <Pressable
        key={key}
        disabled={busy}
        accessibilityRole="button"
        onPress={press}
        style={{ paddingVertical: 12 }}
      >
        <Text style={{ color: colors.primary, fontWeight: '600' }}>
          {label}
        </Text>
      </Pressable>
    );
  }
  function input(label: string, key: 'search' | 'percent' | 'minimum') {
    return (
      <View>
        <Text style={text}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          editable={!busy}
          style={{
            ...text,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 8,
            padding: 12,
          }}
          keyboardType={key === 'search' ? 'default' : 'decimal-pad'}
          value={form?.[key]}
          onChangeText={(value) => edit({ [key]: value })}
        />
      </View>
    );
  }
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 12,
        padding: 16,
        gap: 10,
      }}
    >
      <Text style={{ ...text, fontWeight: '600', fontSize: 17 }}>
        Share &amp; Earn
      </Text>

      {form && (
        <>
          <Text style={text}>
            Free accessory: {form.gift?.name ?? 'None selected'}
          </Text>
          <Text style={text}>
            Choose an active product with a cost price, no variants and stock
            tracking off.
          </Text>
          {input('Accessory name', 'search')}
          {button('Search accessories', () => run('search'))}
          {showOptions && form.options.length === 0 && (
            <Text style={text}>No eligible matches.</Text>
          )}
          {showOptions &&
            form.options.map((item) =>
              button(item.name, () => edit({ gift: item }), item.id)
            )}
          {input('Commission (% of profit)', 'percent')}
          {input('Minimum profit (₦)', 'minimum')}
          {button('Save Share & Earn', () => run('save'))}
          {form.gift && button('Disable Share & Earn', () => run('disable'))}
        </>
      )}
      {!busy && !form && button('Retry', () => run('read'))}
      <Text style={text}>{busy ? 'Loading…' : message}</Text>
    </View>
  );
}
function request(args: Record<string, string | number>) {
  return supabase.rpc('share_gift_settings', args);
}
