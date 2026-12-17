import {
  type CommissionAction,
  type CommissionQueue,
  type CommissionRow,
  commissionPath,
  commissionText,
  loadCommissions,
} from '@baci/shared';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';

async function call(body?: object) {
  const { apiClient } = await import('@/lib/api-client');
  return apiClient(
    commissionPath,
    body ? { method: 'POST', body: JSON.stringify(body), timeout: 90000 } : {}
  );
}
export function CommissionPayouts() {
  const { colors } = useTheme();
  const [queue, setQueue] = useState<CommissionQueue | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<{
    id: string;
    action: CommissionAction;
  } | null>(null);
  async function run(decision?: {
    item: CommissionRow;
    action: CommissionAction;
  }) {
    if (busy) return;
    setBusy(true);
    setConfirm(null);
    setNotice('');
    const result = await loadCommissions(call, decision);
    setQueue(result.queue);
    setNotice(result.notice);
    setBusy(false);
  }
  const text = { color: colors.text };
  function button(label: string, onPress: () => void) {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        accessibilityState={{ disabled: busy }}
        onPress={onPress}
        style={{
          minHeight: 44,
          justifyContent: 'center',
          opacity: busy ? 0.5 : 1,
        }}
      >
        <Text style={{ color: colors.primary, fontWeight: '600' }}>
          {label}
        </Text>
      </Pressable>
    );
  }
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: 12,
        paddingHorizontal: 16,
        marginBottom: 16,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
        }}
      >
        {button('Commission payouts', () => {
          setOpen(!open);
          if (!open) void run();
        })}
        {button(busy ? 'Checking…' : open ? 'Refresh' : 'View requests', () => {
          setOpen(true);
          void run();
        })}
      </View>
      {open && (
        <>
          {notice ? (
            <Text accessibilityLiveRegion="polite" style={text}>
              {notice}
            </Text>
          ) : null}
          {queue && !queue.enabled && (
            <Text style={text}>Business wallet payments are disabled.</Text>
          )}
          {queue?.items.length === 0 && (
            <Text style={text}>No payout requests yet.</Text>
          )}
          {queue?.items.map((item) => {
            const t = commissionText(item);
            return (
              <View
                key={item.id}
                style={{
                  borderTopColor: colors.border,
                  borderTopWidth: 1,
                  paddingVertical: 12,
                  gap: 6,
                }}
              >
                <Text style={[text, { fontWeight: '700' }]}>{t.title}</Text>
                <Text style={text}>
                  {item.state} · {t.date} · {t.destination}
                </Text>
                <Text style={{ color: colors.textSecondary }}>{t.orders}</Text>
                {t.reference ? (
                  <Text selectable style={text}>
                    {t.reference}
                  </Text>
                ) : null}
                {confirm?.id === item.id ? (
                  <View>
                    <Text style={text}>
                      {confirm.action === 'approve'
                        ? 'Send this amount from the PiggyVest business wallet to the verified account above?'
                        : 'Reject this request and release eligible commissions?'}
                    </Text>
                    {button(
                      confirm.action === 'approve'
                        ? 'Confirm payment'
                        : 'Confirm rejection',
                      () => run({ item, action: confirm.action })
                    )}
                    {button('Cancel', () => setConfirm(null))}
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 20 }}>
                    {item.state === 'requested' && item.tail && queue.enabled
                      ? button('Approve & Pay', () =>
                          setConfirm({ id: item.id, action: 'approve' })
                        )
                      : null}
                    {['requested', 'held'].includes(item.state) &&
                      button('Reject', () =>
                        setConfirm({ id: item.id, action: 'reject' })
                      )}
                    {item.state === 'processing' &&
                      button('Check status', () =>
                        run({ item, action: 'check' })
                      )}
                  </View>
                )}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}
