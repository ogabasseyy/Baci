'use client';

import {
  ArrowRight,
  Camera,
  Check,
  ClipboardCheck,
  Leaf,
  RefreshCw,
  Smartphone,
  Video,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRef, useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { swapPageStyles } from './swap-page-styles';
import { SwapTradeInModalBoundary } from './swap-trade-in-modal-boundary';

const loadTradeInModal = async () => {
  const mod = await import('./swap-trade-in-modal');
  return mod.TradeInModal;
};

async function preloadTradeInModal(): Promise<void> {
  try {
    await loadTradeInModal();
  } catch {
    // Best-effort warm preload on hover/focus; clicking retries via next/dynamic.
  }
}

const createDynamicTradeInModal = () =>
  dynamic(loadTradeInModal, {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'fixed',
          insetBlockEnd: '1rem',
          insetInlineEnd: '1rem',
          zIndex: 50,
          padding: '0.75rem 1rem',
          borderRadius: '0.75rem',
          background: 'var(--swap-ink, var(--store-background-text))',
          color: 'var(--swap-paper, var(--store-background))',
          fontSize: '0.875rem',
          fontWeight: 600,
        }}
      >
        Loading trade-in estimator…
      </div>
    ),
  });

const supportedDevices = [
  'iPhones (11 and newer)',
  'Samsung Galaxy S Series',
  'MacBooks (2018+)',
  'PlayStation 4 & 5',
  'iPads',
];
const process = [
  {
    title: 'Show your device',
    description:
      'Take photos or a short video of the screen, back and edges so we can see its condition.',
    icon: Video,
  },
  {
    title: 'Review an estimate',
    description:
      'Get an initial condition assessment and estimated trade-in value.',
    icon: ClipboardCheck,
  },
  {
    title: 'Confirm with our team',
    description:
      'Discuss your next device. We confirm eligibility and final value after inspection.',
    icon: RefreshCw,
  },
];

export function OgabasseyV2Swap() {
  const merchantContext = useMerchantSafe();
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const [hasOpenedModal, setHasOpenedModal] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalAttempt, setModalAttempt] = useState(0);
  const [TradeInModal, setTradeInModal] = useState(() =>
    createDynamicTradeInModal()
  );
  const supportPhone =
    merchantContext?.merchant?.support_phone?.replace(/\D/g, '') ||
    '2348146978921';

  return (
    <div className="ogabassey-swap-page">
      <style href="ogabassey-swap" precedence="default">{swapPageStyles}</style>
      {hasOpenedModal ? (
        <SwapTradeInModalBoundary
          onRetry={() => {
            setTradeInModal(() => createDynamicTradeInModal());
            setModalAttempt((attempt) => attempt + 1);
          }}
          onClose={() => {
            setIsModalOpen(false);
            setHasOpenedModal(false);
            setTradeInModal(() => createDynamicTradeInModal());
            startButtonRef.current?.focus();
          }}
        >
          <TradeInModal
            key={modalAttempt}
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            supportPhone={supportPhone}
            merchantSlug={merchantContext?.merchant?.slug}
            onReturnFocus={() => startButtonRef.current?.focus()}
          />
        </SwapTradeInModalBoundary>
      ) : null}
      <header className="swap-page-heading">
        <span className="swap-page-mark">
          <RefreshCw aria-hidden="true" size={24} />
        </span>
        <div>
          <p className="swap-eyebrow">A new chapter for your tech</p>
          <h1>Swap &amp; Trade-in</h1>
        </div>
      </header>
      <section className="swap-hero" aria-labelledby="swap-hero-title">
        <div className="swap-hero-copy">
          <span className="swap-kicker">
            <Leaf size={15} aria-hidden="true" />
            Keep good tech in use
          </span>
          <h2 id="swap-hero-title">
            Your next upgrade.
            <br />
            <em>A little closer.</em>
          </h2>
          <p>
            Put the value of your current device towards your next one. Start
            with photos or a short video to explore what a trade-in could look like.
          </p>
          <button
            ref={startButtonRef}
            className="swap-button swap-button--primary"
            type="button"
            onPointerEnter={() => {
              void preloadTradeInModal();
            }}
            onFocus={() => {
              void preloadTradeInModal();
            }}
            onClick={() => {
              setHasOpenedModal(true);
              setIsModalOpen(true);
            }}
          >
            Start AI Trade-in <ArrowRight size={19} aria-hidden="true" />
          </button>
          <p className="swap-hero-note">
            An initial estimate, with final value confirmed after inspection.
          </p>
        </div>
        <div className="swap-hero-panel">
          <div className="swap-device-illustration" aria-hidden="true">
            <Smartphone size={94} strokeWidth={1} />
            <span>
              <RefreshCw size={28} />
            </span>
          </div>
          <p className="swap-eyebrow">Start with what you have</p>
          <h3>
            Photos or a video.
            <br />
            Your upgrade possibilities.
          </h3>
          <div className="swap-panel-rule" />
          <p>
            <Camera size={18} aria-hidden="true" />
            Show the screen, back and edges
          </p>
          <p>
            <ClipboardCheck size={18} aria-hidden="true" />
            Review your estimate before deciding
          </p>
        </div>
      </section>
      <section className="swap-process" aria-labelledby="swap-process-title">
        <div className="swap-section-heading">
          <p className="swap-eyebrow">From your device to your next</p>
          <h2 id="swap-process-title">How it works</h2>
        </div>
        <ol>
          {process.map((step, index) => (
            <li key={step.title}>
              <div className="swap-step-top">
                <span>0{index + 1}</span>
                <step.icon size={25} aria-hidden="true" />
              </div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </li>
          ))}
        </ol>
      </section>
      <div className="swap-bottom-grid">
        <section
          className="swap-eligibility"
          aria-labelledby="swap-eligible-title"
        >
          <p className="swap-eyebrow">Find your starting point</p>
          <h2 id="swap-eligible-title">What can you trade in?</h2>
          <ul>
            {supportedDevices.map((device) => (
              <li key={device}>
                <Check size={17} aria-hidden="true" />
                {device}
              </li>
            ))}
          </ul>
          <p className="swap-small">
            Acceptance depends on the model and condition. Our team will confirm
            eligibility before proceeding.
          </p>
        </section>
        <section className="swap-reuse" aria-labelledby="swap-reuse-title">
          <Leaf size={36} aria-hidden="true" />
          <p className="swap-eyebrow">More life. Less waste.</p>
          <h2 id="swap-reuse-title">
            Good tech deserves
            <br />
            another chapter.
          </h2>
          <p>
            Keeping usable devices in circulation can extend their useful life
            and reduce electronic waste. Ask our team about the next steps for
            your device.
          </p>
          <span className="swap-reuse-footer">
            <RefreshCw size={18} aria-hidden="true" />
            Reuse starts with a conversation.
          </span>
        </section>
      </div>
    </div>
  );
}
