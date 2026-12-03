import { formatOrderItemDisplayName } from '@baci/shared';
import { useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { AppSheetModal } from '@/components/ui/AppSheetModal';
import { SPACING } from '@/constants/theme';
import type { usePaidOrderAmendment } from '@/hooks/orders/usePaidOrderAmendment';
import { usePaidOrderAmendmentPayment } from '@/hooks/orders/usePaidOrderAmendmentPayment';
import { useTheme } from '@/hooks/useTheme';
import {
  type AmendmentPreview,
  type AmendmentReplacement,
  paidOrderAmendment,
} from '@/lib/paid-order-amendment-api';
import { generateUUID } from '@/utils/uuid';
import { createPaidOrderChangeActionRenderer } from './createPaidOrderChangeActionRenderer';
import type { OrderDetailsItem } from './order-details.types';
import { PaidOrderChangeMessage } from './PaidOrderChangeMessage';
import { PaidOrderChangePendingConfirmation } from './PaidOrderChangePendingConfirmation';
import { PaidOrderChangePreview } from './PaidOrderChangePreview';
import { PaidOrderChangeUnreadableNotice } from './PaidOrderChangeUnreadableNotice';
import { paidOrderChangeInputStyle } from './paid-order-change-input-style';

interface Props {
  orderId: string;
  items: Pick<
    OrderDetailsItem,
    'id' | 'name' | 'variant_name' | 'condition' | 'display_condition'
  >[];
  formatPrice: (amount: number) => string;
  amendment: ReturnType<typeof usePaidOrderAmendment>;
  onClose: () => void;
}

export function PaidOrderChangeItemsSheet({
  orderId,
  items,
  formatPrice,
  amendment,
  onClose,
}: Props) {
  const { colors } = useTheme();
  const [lineId, setLineId] = useState(items[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<AmendmentReplacement[] | null>(null);
  const [preview, setPreview] = useState<AmendmentPreview | null>(null);
  const [reason, setReason] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const { pending, pendingUnreadable, pendingUnreadableReason } = amendment;
  const payment = usePaidOrderAmendmentPayment(preview);
  const storageReadFailure = pendingUnreadableReason === 'storage-read';
  const storageCleanupFailure = pendingUnreadableReason === 'storage-cleanup';
  const canInteractWithWorkspace =
    amendment.canStart && amendment.workspaceFresh;

  async function run(action: () => Promise<void>): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      await action();
      return true;
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to load the order change.'
      );
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function showOutcome(outcome: 'confirmed' | 'competing' | 'unknown') {
    if (outcome === 'unknown') {
      setMessage(
        'Confirmation is still unverified. Check its status or retry the same request.'
      );
      return;
    }
    if (outcome === 'competing') {
      setMessage('Another change is already recorded for this order.');
      setResults(null);
      setSearch('');
      setReason('');
      resetPreview();
      return;
    }
    onClose();
  }

  function resetPreview() {
    setPreview(null);
    setAgreed(false);
    payment.reset();
  }

  const action = createPaidOrderChangeActionRenderer(busy);

  const inputStyle = paidOrderChangeInputStyle(colors);

  return (
    <AppSheetModal
      visible
      accessibilityLabel="Change items"
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <View style={{ gap: SPACING.sm }}>
        <Text style={{ color: colors.text, fontSize: 21, fontWeight: '700' }}>
          Change items
        </Text>
        {amendment.workspaceFresh === false &&
        !pending &&
        !pendingUnreadable ? (
          <PaidOrderChangeMessage
            message={
              amendment.workspaceError
                ? 'Order status could not be refreshed. Close this sheet and select Retry item changes before confirming.'
                : 'Refreshing order status. Please wait before continuing.'
            }
            color={colors.text}
          />
        ) : null}
        {busy ? (
          <PaidOrderChangeMessage
            message="Working. Keep this sheet open."
            color={colors.text}
          />
        ) : null}
        {pendingUnreadable ? (
          <PaidOrderChangeUnreadableNotice
            colors={colors}
            disabled={busy}
            storageReadFailure={storageReadFailure}
            storageCleanupFailure={storageCleanupFailure}
            onReload={() =>
              run(() => amendment.recoverUnreadableConfirmation())
            }
          />
        ) : pending ? (
          <PaidOrderChangePendingConfirmation
            colors={colors}
            disabled={busy}
            onCheck={() =>
              void run(async () =>
                showOutcome(await amendment.checkConfirmation(pending))
              )
            }
            onRetry={() =>
              void run(async () =>
                showOutcome(await amendment.confirm(pending))
              )
            }
          />
        ) : (
          <>
            {items.length > 1 &&
              items.map((item) =>
                action(
                  formatOrderItemDisplayName({
                    baseName: item.name,
                    variantName: item.variant_name,
                    condition: item.display_condition ?? item.condition,
                  }),
                  () => {
                    setLineId(item.id);
                    setResults(null);
                    resetPreview();
                  },
                  !canInteractWithWorkspace,
                  lineId === item.id,
                  item.id
                )
              )}
            <TextInput
              accessibilityLabel="Find a replacement"
              placeholder="Find a replacement"
              placeholderTextColor={colors.textMuted}
              style={inputStyle}
              value={search}
              maxLength={80}
              editable={!busy && canInteractWithWorkspace}
              onChangeText={(value) => {
                setSearch(value);
                setResults(null);
                resetPreview();
              }}
            />
            {action(
              'Search catalog',
              () =>
                void run(async () => {
                  resetPreview();
                  setResults(
                    await paidOrderAmendment.search(
                      orderId,
                      lineId,
                      search.trim()
                    )
                  );
                }),
              !canInteractWithWorkspace || !lineId || search.trim().length < 2
            )}
            {results?.length === 0 && (
              <Text style={{ color: colors.textSecondary }}>
                No matching replacements.
              </Text>
            )}
            {results?.map((item) => (
              <View key={item.id}>
                {action(
                  item.label,
                  () =>
                    void run(async () => {
                      resetPreview();
                      setPreview(
                        await paidOrderAmendment.preview(orderId, lineId, item)
                      );
                    }),
                  !canInteractWithWorkspace
                )}
              </View>
            ))}
            {preview && (
              <>
                <PaidOrderChangePreview
                  preview={preview}
                  formatPrice={formatPrice}
                  action={action}
                  inputStyle={inputStyle}
                  busy={busy}
                  canRefund={amendment.canRefund}
                  evidence={{
                    id: payment.evidenceId,
                    select: payment.selectEvidence,
                  }}
                  staffPayment={{
                    method: payment.staffMethod,
                    selectMethod: payment.selectStaffMethod,
                    receiptReference: payment.receiptReference,
                    setReceiptReference: payment.setReceiptReference,
                  }}
                  reason={reason}
                  setReason={setReason}
                />
                {action(
                  agreed ? 'Customer agreed ✓' : 'Customer agreed',
                  () => setAgreed(!agreed),
                  !canInteractWithWorkspace,
                  agreed
                )}
                {action(
                  payment.canRecordStaffTopUp
                    ? 'Record payment and confirm change'
                    : 'Confirm change',
                  () => {
                    if (!agreed) return;
                    void run(async () =>
                      showOutcome(
                        await amendment.confirm({
                          previewId: preview.previewId,
                          idempotencyKey: generateUUID(),
                          reason: reason.trim(),
                          customerAgreed: agreed,
                          ...payment.paymentFields,
                        })
                      )
                    );
                  },
                  !amendment.canStart ||
                    !amendment.workspaceFresh ||
                    !agreed ||
                    !reason.trim() ||
                    !payment.paymentReady ||
                    (preview.adjustmentMinor < 0 && !amendment.canRefund)
                )}
              </>
            )}
          </>
        )}
        {message ? (
          <PaidOrderChangeMessage message={message} color={colors.text} />
        ) : null}
        {action('Close', onClose)}
      </View>
    </AppSheetModal>
  );
}
