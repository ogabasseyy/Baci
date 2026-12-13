'use client';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useOtpSuccessTransition } from '@/components/ui/otp-verification/use-otp-success-transition';
import type { OxygenProviderState } from '@/schemas/oxygen-runtime';
import styles from './OxygenApprovalCode.module.css';
import { OxygenApprovalCodeHeading } from './OxygenApprovalCodeHeading';
import { OxygenApprovalSignatureStep } from './OxygenApprovalSignatureStep';
import { OxygenComparisonSummary } from './OxygenComparisonSummary';
import { OxygenOtpField } from './OxygenOtpField';
import { oxygenApprovalDueDate } from './oxygen-approval-due-date';
import { oxygenApprovalWindowUsable } from './oxygen-approval-window-usable';
import { useOxygenApprovalSignature } from './use-oxygen-approval-signature';
import { useOxygenApprovalWindow } from './use-oxygen-approval-window';

const unconfirmedApproval =
  'Approval was not confirmed. Check your saved application status before trying again.';
export function OxygenApprovalCode({
  workflowId,
  reference,
  state,
  requestCode,
  approvePlan,
  approvalRejection,
  onClearApprovalRejection,
  busy,
  resumeQueuedApproval = false,
}: {
  workflowId: string;
  reference: string;
  state: OxygenProviderState;
  requestCode?: (reference: string) => Promise<boolean>;
  approvePlan?: (
    reference: string,
    otp: string,
    signature: File,
    onConfirmed?: () => Promise<void>
  ) => Promise<boolean>;
  approvalRejection?: string;
  onClearApprovalRejection?: () => void;
  busy: boolean;
  resumeQueuedApproval?: boolean;
}) {
  const [code, setCode] = useState('');
  const signing = useOxygenApprovalSignature();
  const { signature, accepted, saving } = signing;
  const [codeStep, setCodeStep] = useState(false);
  const codeHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!codeStep) return;
    codeHeading.current?.focus({ preventScroll: true });
    codeHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [codeStep]);
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [pending, setPending] = useState(false);
  const { verified, showSuccess } = useOtpSuccessTransition();
  const [error, setError] = useState('');
  const lock = useRef(false);
  const approvalLocked = Boolean(error && !approvalRejection);
  const attempts = useRef({ sentAt: '', codes: new Set<string>() });
  const timing = useOxygenApprovalWindow(workflowId, reference);
  const nextPaymentDate = oxygenApprovalDueDate(state.schedule?.[0]?.dueDate);
  function clearCodeError() {
    setError('');
    if (approvalRejection) onClearApprovalRejection?.();
  }
  async function complete(otp: string) {
    const window = timing.window;
    if (
      !approvePlan ||
      !accepted ||
      !signature ||
      !codeStep ||
      !nextPaymentDate ||
      busy ||
      pending ||
      verified ||
      lock.current ||
      !window ||
      timing.loading ||
      timing.error ||
      window.bookingReference !== reference ||
      reference !== state.bookingReference ||
      Date.now() >= Date.parse(window.expiresAt) ||
      !/^\d{6}$/.test(otp)
    )
      return;
    if (attempts.current.sentAt !== window.sentAt)
      attempts.current = { sentAt: window.sentAt, codes: new Set() };
    if (attempts.current.codes.has(otp)) return;
    attempts.current.codes.add(otp);
    lock.current = true;
    setPending(true);
    setError('');
    try {
      let animated = false;
      const confirmed = async () => {
        animated = true;
        setPending(false);
        await showSuccess();
      };
      if (await approvePlan(reference, otp, signature, confirmed)) {
        if (!animated) await confirmed();
      } else setError(unconfirmedApproval);
    } catch {
      setError(unconfirmedApproval);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  async function resend() {
    if (
      !requestCode ||
      busy ||
      lock.current ||
      verified ||
      reference !== state.bookingReference
    )
      return false;
    const accepted = await requestCode(reference);
    if (!accepted) return false;
    setCode('');
    clearCodeError();
    timing.reload();
    return true;
  }
  async function continueToCode() {
    if (
      !accepted ||
      !signature ||
      !nextPaymentDate ||
      !requestCode ||
      busy ||
      lock.current ||
      reference !== state.bookingReference
    )
      return;
    lock.current = true;
    setError('');
    try {
      if (resumeQueuedApproval) {
        if (
          timing.loading ||
          timing.error ||
          !oxygenApprovalWindowUsable(timing.window, reference, Date.now())
        ) {
          setError(
            'This saved approval code is unavailable or expired. Your approval is still queued; contact support to continue.'
          );
          return;
        }
        setCode('');
        setCodeStep(true);
        return;
      }
      setSending(true);
      const sent = await requestCode(reference);
      if (!mounted.current) return;
      if (!sent) {
        setError(
          'We could not confirm that your code was sent. Your signature is saved. Check your application status before trying again.'
        );
        return;
      }
      setCode('');
      timing.reload();
      setCodeStep(true);
    } catch {
      if (mounted.current)
        setError(
          'We could not confirm that your code was sent. Your signature is saved. Check your application status before trying again.'
        );
    } finally {
      lock.current = false;
      if (mounted.current) setSending(false);
    }
  }
  return (
    <section
      className={`grid gap-4 ${codeStep ? styles.flow : ''}`}
      aria-label="Approval code verification"
      data-oxygen-approval-step={codeStep ? 'code' : 'signature'}
    >
      {!codeStep ? (
        <>
          <OxygenComparisonSummary
            compact
            heading="Sign and accept your payment plan"
            state={state}
            loading={false}
            tenure={state.booking?.loan_tenure}
          />
          <OxygenApprovalSignatureStep
            signature={signature}
            capture={signing.capture}
            nextPaymentDate={nextPaymentDate}
            accepted={accepted}
            disabled={
              busy ||
              saving ||
              sending ||
              (resumeQueuedApproval && timing.loading) ||
              !requestCode ||
              reference !== state.bookingReference
            }
            saving={saving}
            sending={sending}
            error={signing.error || error}
            onSignature={(file) => {
              signing.change(file);
              setError('');
            }}
            onAccept={(value) => {
              setError('');
              void signing.accept(value);
            }}
            onContinue={() => void continueToCode()}
          />
        </>
      ) : (
        <section
          className={`${styles.confirmation} ${styles.codeCard}`}
          aria-label="Approval code"
        >
          <OxygenApprovalCodeHeading headingRef={codeHeading} />
          <div className={styles.codeEntry}>
            <OxygenOtpField
              value={code}
              onChange={(value) => {
                setCode(value);
                if (approvalRejection) clearCodeError();
                void complete(value);
              }}
              disabled={busy || saving || timing.loading}
              pending={pending}
              hidePendingMessage
              readOnly={
                !timing.window ||
                !signature ||
                !accepted ||
                !nextPaymentDate ||
                !approvePlan ||
                approvalLocked
              }
              verified={verified}
              error={approvalRejection || error}
              sentAt={
                timing.window ? Date.parse(timing.window.sentAt) : undefined
              }
              onResend={
                requestCode && !resumeQueuedApproval ? resend : undefined
              }
              hint={
                timing.loading
                  ? 'Checking your saved code status…'
                  : !timing.window
                    ? 'Request a new code to continue.'
                    : ''
              }
            />
          </div>
          <button
            type="button"
            className={styles.backButton}
            disabled={busy || pending || verified || approvalLocked}
            onClick={() => {
              setCode('');
              clearCodeError();
              setCodeStep(false);
            }}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to signature
          </button>
        </section>
      )}
      {codeStep && timing.error && (
        <div role="alert" className="text-sm text-gray-600">
          <p>{timing.error}</p>
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => void timing.reload()}
            disabled={busy || saving || timing.loading}
          >
            Check code status
          </button>
        </div>
      )}
    </section>
  );
}
