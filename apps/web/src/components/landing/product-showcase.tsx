'use client';

import { Handshake, Smartphone, Sparkles, Ticket } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { DiscountsPreviewPanel } from '@/components/landing/discounts-preview-panel';
import { MobileAdminPreviewPanel } from '@/components/landing/mobile-admin-preview-panel';
import { NegotiationPreviewPanel } from '@/components/landing/negotiation-preview-panel';

type ShowcaseMode = 'negotiation' | 'discounts' | 'mobile-admin';

const SHOWCASE_TABS = [
  { id: 'negotiation', label: 'Price Negotiation', Icon: Handshake },
  { id: 'discounts', label: 'Discounts & Loyalty', Icon: Ticket },
  { id: 'mobile-admin', label: 'Mobile Admin', Icon: Smartphone },
] as const;

export function ProductShowcase() {
  const [mode, setMode] = useState<ShowcaseMode>('negotiation');
  const [offerAmount, setOfferAmount] = useState<number>(118_000);
  const [appliedCode, setAppliedCode] = useState<'WELCOME10' | 'VIP5000'>(
    'WELCOME10'
  );
  const [negotiationApproved, setNegotiationApproved] =
    useState<boolean>(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % SHOWCASE_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + SHOWCASE_TABS.length) % SHOWCASE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SHOWCASE_TABS.length - 1;
    }
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = SHOWCASE_TABS[nextIndex];
    if (nextTab) {
      setMode(nextTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className="mt-16 rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 lg:p-10 shadow-sm">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 mb-8">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent mb-2">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>Interactive Preview</span>
          </div>
          <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-primary dark:text-white">
            See Baci&apos;s built-in commerce tools in action
          </h3>
        </div>

        <div
          role="tablist"
          aria-label="Interactive product preview modes"
          className="inline-flex flex-wrap gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
        >
          {SHOWCASE_TABS.map(({ id, label, Icon }, index) => {
            const selected = mode === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`showcase-tab-${id}`}
                aria-selected={selected}
                aria-controls={`showcase-panel-${id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setMode(id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  selected
                    ? 'bg-white dark:bg-slate-950 text-primary dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-primary dark:hover:text-white'
                }`}
              >
                <Icon className="size-4 text-accent" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <NegotiationPreviewPanel
        hidden={mode !== 'negotiation'}
        offerAmount={offerAmount}
        onSelectOffer={setOfferAmount}
      />

      <DiscountsPreviewPanel
        hidden={mode !== 'discounts'}
        appliedCode={appliedCode}
        onSelectCode={setAppliedCode}
      />

      <MobileAdminPreviewPanel
        hidden={mode !== 'mobile-admin'}
        negotiationApproved={negotiationApproved}
        onToggleApprove={() => setNegotiationApproved((prev) => !prev)}
      />
    </div>
  );
}
