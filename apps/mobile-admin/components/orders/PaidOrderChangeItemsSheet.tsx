import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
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
import type { OrderDetailsItem } from './order-details.types';
import { PaidOrderChangeAction } from './PaidOrderChangeAction';
import { PaidOrderChangeItemSelection } from './PaidOrderChangeItemSelection';
import { PaidOrderChangeMessage } from './PaidOrderChangeMessage';
import { PaidOrderChangePendingConfirmation } from './PaidOrderChangePendingConfirmation';
import { PaidOrderChangePreview } from './PaidOrderChangePreview';
import { PaidOrderChangeReasonField } from './PaidOrderChangeReasonField';
import { PaidOrderChangeSheetHeader } from './PaidOrderChangeSheetHeader';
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
  const [preview, setPreview] = useState<AmendmentPreview | null>(null);
  const [reason, setReason] = useState('');
  const [showPayment, setShowPayment] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const { pending, pendingUnreadable, pendingUnreadableReason } = amendment;
  const payment = usePaidOrderAmendmentPayment(preview);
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
      setSearch('');
      setReason('');
      resetPreview();
      return;
    }
    onClose();
  }

  function resetPreview() {
    setPreview(null);
    setShowPayment(false);
    setAgreed(false);
    payment.reset();
  }

  function selectReplacement(item: AmendmentReplacement) {
    if (!canInteractWithWorkspace) return;
    void run(async () => {
      resetPreview();
      setPreview(await paidOrderAmendment.preview(orderId, lineId, item));
    });
  }

  const hasTopUp = (preview?.adjustmentMinor ?? 0) > 0;
  const isTopUpReview = hasTopUp && !showPayment;
  const inputStyle = paidOrderChangeInputStyle(colors);
  return (
    <AppSheetModal
      visible
      accessibilityLabel="Change items"
      sheetStyle={{ paddingBottom: SPACING.sm }}
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <View style={{ gap: SPACING.md }}>
        <PaidOrderChangeSheetHeader
          title={
            pending || pendingUnreadable
              ? 'Check item change'
              : preview
                ? hasTopUp && showPayment
                  ? 'Payment for this change'
                  : 'Review replacement'
                : 'Change items'
          }
          busy={busy}
          onClose={onClose}
        />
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
            storageReadFailure={pendingUnreadableReason === 'storage-read'}
            storageCleanupFailure={
              pendingUnreadableReason === 'storage-cleanup'
            }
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
            {!preview && (
              <PaidOrderChangeItemSelection
                orderId={orderId}
                items={items}
                lineId={lineId}
                search={search}
                busy={busy}
                disabled={!canInteractWithWorkspace}
                onLineChange={(id) => {
                  setLineId(id);
                  resetPreview();
                }}
                onSearchChange={setSearch}
                onSelect={selectReplacement}
              />
            )}
            {preview && (
              <>
                {hasTopUp && showPayment && (
                  <Text style={{ color: colors.textSecondary, fontSize: 15 }}>
                    Extra payment {formatPrice(preview.adjustmentMinor / 100)}
                  </Text>
                )}
                <PaidOrderChangePreview
                  key={preview.previewId}
                  preview={preview}
                  section={
                    hasTopUp ? (showPayment ? 'payment' : 'comparison') : 'all'
                  }
                  formatPrice={formatPrice}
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
                />
                {isTopUpReview ? (
                  <PaidOrderChangeAction
                    label={`Continue to payment · ${formatPrice(preview.adjustmentMinor / 100)}`}
                    variant="primary"
                    onPress={() => setShowPayment(true)}
                    disabled={busy || !canInteractWithWorkspace}
                  />
                ) : (
                  <>
                    <PaidOrderChangeReasonField
                      reason={reason}
                      onChange={setReason}
                      disabled={busy || !canInteractWithWorkspace}
                      customerAgreed={agreed}
                      onToggleAgreement={() => setAgreed(!agreed)}
                    />
                    <PaidOrderChangeAction
                      label={
                        payment.canRecordStaffTopUp
                          ? 'Record payment and confirm change'
                          : 'Confirm change'
                      }
                      variant="primary"
                      onPress={() => {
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
                      }}
                      disabled={
                        busy ||
                        !canInteractWithWorkspace ||
                        !agreed ||
                        !reason.trim() ||
                        !payment.paymentReady ||
                        (preview.adjustmentMinor < 0 && !amendment.canRefund)
                      }
                    />
                  </>
                )}
                <PaidOrderChangeAction
                  label={
                    hasTopUp && showPayment
                      ? 'Back to replacement review'
                      : 'Choose another replacement'
                  }
                  variant="quiet"
                  onPress={
                    hasTopUp && showPayment
                      ? () => setShowPayment(false)
                      : resetPreview
                  }
                  disabled={busy || !canInteractWithWorkspace}
                />
              </>
            )}
          </>
        )}
        {message ? (
          <PaidOrderChangeMessage message={message} color={colors.text} />
        ) : null}
      </View>
    </AppSheetModal>
  );
}
