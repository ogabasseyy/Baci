import {
  type GiftAction,
  type GiftForm,
  updateGiftSettings,
} from '@baci/shared/lib/share-gift-settings';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';
export function ShareGiftSettings({ productId }: { productId: string }) {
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

  function button(label: string, press: () => void, key = label) {
    return (
      <Button
        key={key}
        type="button"
        variant={label === 'Save Share & Earn' ? 'default' : 'outline'}
        disabled={busy}
        onClick={press}
      >
        {label}
      </Button>
    );
  }
  function input(label: string, key: 'search' | 'percent' | 'minimum') {
    return (
      <label htmlFor={`share-${productId}-${key}`} className="block text-sm">
        {label}
        <Input
          id={`share-${productId}-${key}`}
          disabled={busy}
          inputMode={key === 'search' ? 'text' : 'decimal'}
          value={form?.[key]}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (key === 'search') void run('search');
            }
          }}
          onChange={(event) => edit({ [key]: event.target.value })}
        />
      </label>
    );
  }
  return (
    <section className="grid gap-3 rounded-lg border p-4">
      <h3 className="font-semibold">Share &amp; Earn</h3>

      {form && (
        <>
          <p className="text-sm">
            Free accessory: {form.gift?.name ?? 'None selected'}
          </p>
          <p className="text-sm">
            Choose an active product with a cost price, no variants and stock
            tracking off.
          </p>
          {input('Accessory name', 'search')}
          {button('Search accessories', () => run('search'))}
          {showOptions && form.options.length === 0 && (
            <p className="text-sm">No eligible matches.</p>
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
      <p className="text-sm">{busy ? 'Loading…' : message}</p>
    </section>
  );
}
function request(args: Record<string, string | number>) {
  return createClient().rpc('share_gift_settings', args);
}
