// Confirmation and request admission run only in the interactive client.
'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { jumiaProductExportBatchCancellationResponseSchema } from '@/schemas/jumia/product-export-batch-control-response';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';
import {
  type JumiaCancellationMode,
  type JumiaCancellationOutcome,
  type JumiaCancellationScope,
  requestJumiaHistoryCancellation,
} from './jumia-history-cancellation-request';

type Props = {
  merchantId: string | null;
  batchId: string | null;
  onInvalidate: (scope: JumiaCancellationScope) => void | Promise<void>;
};

type Outcome =
  | JumiaCancellationOutcome
  | { kind: 'pending' }
  | { kind: 'refresh-failed'; cancelledItems: number };

const actions = {
  whole: {
    label: 'Cancel export batch',
    description:
      'This cancels the saved export batch if nothing has been attempted. It cannot recall work already sent to Jumia.',
  },
  unsent: {
    label: 'Cancel unsent items',
    description:
      'This cancels only items the server can confirm are unsent. Attempted work stays unchanged.',
  },
} satisfies Record<
  JumiaCancellationMode,
  { label: string; description: string }
>;

/** Prepared controls; no history view mounts these in this slice. */
export function JumiaHistoryCancellation({
  merchantId,
  batchId,
  onInvalidate,
}: Props) {
  const merchant = merchantIdParamSchema.safeParse(merchantId);
  const batch =
    jumiaProductExportBatchCancellationResponseSchema.in.shape.batch_id.safeParse(
      batchId
    );
  // Keep attempted outcomes for this control's lifetime. Switching away and
  // back must not turn a pending or uncertain operation into a fresh choice.
  const attempts = useRef(new Map<string, Outcome>());
  const [outcomes, setOutcomes] = useState(new Map<string, Outcome>());
  if (!merchant.success || !batch.success) return null;

  const scope = {
    merchantId: merchant.data.toLowerCase(),
    batchId: batch.data.toLowerCase(),
  };
  const key = `${scope.merchantId}:${scope.batchId}`;

  function record(outcome: Outcome) {
    attempts.current.set(key, outcome);
    setOutcomes(new Map(attempts.current));
  }

  async function submit(mode: JumiaCancellationMode, signal: AbortSignal) {
    // The synchronous guard also covers duplicate clicks before React paints.
    const prior = attempts.current.get(key);
    if (
      signal.aborted ||
      (prior && !(prior.kind === 'conflict' && mode === 'unsent'))
    ) {
      return;
    }
    record({ kind: 'pending' });
    const outcome = await requestJumiaHistoryCancellation(scope, mode, signal);
    record(outcome);
    if (outcome.kind !== 'success') return;
    try {
      await onInvalidate(scope);
    } catch {
      // A cache callback failure is not a reason to send another cancellation.
      record({
        kind: 'refresh-failed',
        cancelledItems: outcome.result.cancelledItems,
      });
    }
  }

  return (
    <ScopedControls key={key} outcome={outcomes.get(key)} onConfirm={submit} />
  );
}

function ScopedControls({
  outcome,
  onConfirm,
}: {
  outcome?: Outcome;
  onConfirm: (
    mode: JumiaCancellationMode,
    signal: AbortSignal
  ) => Promise<void>;
}) {
  const [choice, setChoice] = useState<JumiaCancellationMode | null>(null);
  const controller = useRef<AbortController | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const controls = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => () => controller.current?.abort(), []);

  function confirm() {
    if (!choice || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setChoice(null);
    void onConfirm(choice, request.signal).finally(() => {
      controller.current = null;
    });
  }

  return (
    <section aria-label="Jumia cancellation" ref={controls} tabIndex={-1}>
      <div className="flex flex-wrap gap-2">
        {(['whole', 'unsent'] as const).map((mode) => (
          <Button
            key={mode}
            type="button"
            variant="outline"
            disabled={Boolean(
              outcome && !(outcome.kind === 'conflict' && mode === 'unsent')
            )}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setChoice(mode);
            }}
          >
            {actions[mode].label}
          </Button>
        ))}
      </div>
      <OutcomeMessage outcome={outcome} />
      <AlertDialog
        open={choice !== null}
        onOpenChange={(open) => !open && setChoice(null)}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current?.disabled === false) opener.current.focus();
            else controls.current?.focus();
          }}
        >
          {choice && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{actions[choice].label}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {actions[choice].description}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel type="button">
                  Keep export unchanged
                </AlertDialogCancel>
                <AlertDialogAction type="button" onClick={confirm}>
                  Confirm {actions[choice].label.toLowerCase()}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function OutcomeMessage({ outcome }: { outcome?: Outcome }) {
  switch (outcome?.kind) {
    case 'pending':
      return <p role="status">Cancellation confirmation pending…</p>;
    case 'conflict':
      return (
        <p role="alert">
          This batch has attempted feed work. You can separately confirm
          cancellation of unsent items only.
        </p>
      );
    case 'uncertain':
      return (
        <p role="alert">
          Could not confirm the cancellation outcome. Refresh saved history
          before taking another action.
        </p>
      );
    case 'rejected':
      return (
        <p role="alert">
          The cancellation request was not accepted. Check your access and
          refresh saved history.
        </p>
      );
    case 'success':
      return (
        <p role="status">
          Cancellation recorded. Saved total of cancelled items:{' '}
          {outcome.result.cancelledItems}.
        </p>
      );
    case 'refresh-failed':
      return (
        <p role="alert">
          Cancellation recorded. Saved total of cancelled items:{' '}
          {outcome.cancelledItems}. Refresh saved history to see the updated
          rows.
        </p>
      );
    default:
      return null;
  }
}
