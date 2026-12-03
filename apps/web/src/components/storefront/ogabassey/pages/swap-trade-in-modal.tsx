'use client';

import { ArrowRight, Check, Loader2, Upload, Video } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { COMPACT_OPTIONS, formatCurrency } from '@/lib/currency';
import { selectDeviceMedia } from '@/lib/storefront/select-device-media';
import {
  DEVICE_GRADING_FRAME_TYPES,
  DEVICE_GRADING_MAX_FRAMES,
  DEVICE_GRADING_VIDEO_TYPES,
} from '@/schemas/device-grading';
import {
  type DeviceGradingResult,
  requestDeviceGrading,
} from '@/lib/storefront/request-device-grading';

interface TradeInModalProps {
  isOpen: boolean;
  onClose: () => void;
  supportPhone: string;
  merchantSlug?: string;
  onReturnFocus?: () => void;
}

export function TradeInModal({
  isOpen,
  onClose,
  supportPhone,
  merchantSlug,
  onReturnFocus,
}: TradeInModalProps) {
  const [step, setStep] = useState<'upload' | 'analyzing' | 'result'>('upload');
  const [media, setMedia] = useState<{ files: File[]; label: string } | null>(null);
  const [result, setResult] = useState<DeviceGradingResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const closeModal = () => {
    requestId.current += 1;
    setStep('upload');
    setMedia(null);
    setResult(null);
    setError(null);
    onClose();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;

    setMedia(null);
    if (picked.some((file) => file.size === 0)) {
      setError('One of your files is empty. Choose another file.');
      return;
    }
    if (
      picked.some(
        (file) =>
          !DEVICE_GRADING_FRAME_TYPES.some((type) => type === file.type) &&
          !DEVICE_GRADING_VIDEO_TYPES.some((type) => type === file.type)
      )
    ) {
      setError('Choose an MP4, MOV or WebM video, or JPG, PNG or WebP photos.');
      return;
    }
    const selection = selectDeviceMedia(picked);
    if (!selection.ok) {
      setError(selection.error);
      return;
    }
    setMedia({ files: selection.files, label: selection.label });
    setError(null);
  };

  const startAnalysis = async () => {
    if (!media) return;
    const activeRequest = ++requestId.current;
    setStep('analyzing');
    setError(null);
    try {
      const analysis = await requestDeviceGrading(media.files, merchantSlug);
      if (activeRequest !== requestId.current) return;
      setResult(analysis);
      setStep('result');
    } catch (failure: unknown) {
      if (activeRequest !== requestId.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : 'Something went wrong. Please try again.'
      );
      setStep('upload');
    }
  };

  const supportDigits = supportPhone.replace(/\D/g, '');
  // Catalogue prices in the device grading API are in NGN.
  const formatEstimate = (value: number) =>
    formatCurrency(value, 'NG', COMPACT_OPTIONS);

  const handleCompleteTradeIn = () => {
    if (!result) return;
    const message = encodeURIComponent(
      `Hello! I did an AI trade-in check.\n\n` +
        `📱 Device: ${result.model}\n` +
        `✨ Grade: ${result.grade}\n` +
        (result.estimatedValue > 0
          ? `💰 Estimate: ${formatEstimate(result.estimatedValue)}\n`
          : '') +
        `📝 Observations: ${result.observations.join(', ')}\n\n` +
        `I'd like to proceed with the swap.`
    );
    window.open(
      `https://wa.me/${supportDigits}?text=${message}`,
      '_blank',
      'noopener,noreferrer'
    );
    closeModal();
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closeModal();
      }}
    >
      <DialogContent
        className="ogabassey-swap-dialog"
        onCloseAutoFocus={(event) => {
          if (onReturnFocus) {
            event.preventDefault();
            onReturnFocus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Trade-in estimate</DialogTitle>
          <DialogDescription className="swap-dialog-description">
            A device check is a starting point. Final value and eligibility
            depend on inspection and confirmation by our team.
          </DialogDescription>
        </DialogHeader>
        {step === 'upload' && (
          <div className="swap-modal-stack">
            <div className="swap-upload">
              <Video aria-hidden="true" size={32} />
              <h3>Show us your device</h3>
              <p>
                Show the screen, back and edges clearly. Use up to
                {' '}{DEVICE_GRADING_MAX_FRAMES} photos or one video under 15 seconds.
                Avoid showing personal information.
              </p>
              <input
                type="file"
                accept={[...DEVICE_GRADING_FRAME_TYPES, ...DEVICE_GRADING_VIDEO_TYPES].join(',')}
                multiple
                className="sr-only"
                ref={fileInputRef}
                onChange={handleFileChange}
                aria-label="Upload a video or photos of your device"
              />
              <button
                type="button"
                className="swap-button swap-button--secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={18} aria-hidden="true" />
                {media ? 'Change photos or video' : 'Select photos or video'}
              </button>
              {media && (
                <p className="swap-file">
                  <Check size={16} aria-hidden="true" />
                  {media.label}
                </p>
              )}
            </div>
            {error && (
              <div className="swap-error">
                <p role="alert">{error}</p>
                <a
                  className="underline"
                  href={`https://wa.me/${supportDigits}?text=${encodeURIComponent("Hello! I'd like to swap my device.")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Chat with support instead
                </a>
              </div>
            )}
            <button
              type="button"
              className="swap-button swap-button--primary"
              onClick={startAnalysis}
              disabled={!media}
            >
              Analyze Device <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        )}
        {step === 'analyzing' && (
          <div className="swap-analyzing" role="status">
            <Loader2 className="animate-spin" aria-hidden="true" size={36} />
            <h3>Reviewing your device…</h3>
            <p>Checking the visible condition and identifying the model.</p>
          </div>
        )}
        {step === 'result' && result && (
          <div className="swap-modal-stack">
            <div className="swap-estimate">
              <p>Estimated trade-in value</p>
              <strong>
                {result.estimatedValue > 0
                  ? formatEstimate(result.estimatedValue)
                  : 'Confirmed in chat'}
              </strong>
              {result.basePrice > 0 ? (
                <p>Based on market price: {formatEstimate(result.basePrice)}</p>
              ) : null}
              <p>Subject to final inspection</p>
            </div>
            <dl className="swap-result-details">
              <div>
                <dt>Model</dt>
                <dd>{result.model}</dd>
              </div>
              <div>
                <dt>Condition grade</dt>
                <dd>{result.grade}</dd>
              </div>
            </dl>
            <div className="swap-observations">
              <h3>Observations</h3>
              <ul>
                {result.observations.map((observation, index) => (
                  <li key={`${index}-${observation}`}>{observation}</li>
                ))}
              </ul>
              <p>
                Our team will confirm the device condition, eligibility and
                final trade-in value before you decide.
              </p>
            </div>
            <button
              type="button"
              className="swap-button swap-button--primary"
              onClick={handleCompleteTradeIn}
            >
              {result.estimatedValue > 0
                ? 'Accept offer & chat'
                : 'Get my value in chat'}{' '}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="swap-button swap-button--secondary"
              onClick={() => {
                setStep('upload');
                setMedia(null);
                setResult(null);
              }}
            >
              Try Another Device
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
