import { Suspense } from 'react';
import { GiftCardPreview } from './gift-card-preview';

export interface GiftCardPageProps {
  replacementSlug?: string;
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    card?: string | string[];
    selection?: string | string[];
  }>;
}

export function GiftCardView(props: GiftCardPageProps) {
  return (
    <main
      className={
        props.replacementSlug
          ? 'mx-auto max-w-6xl px-4 pb-12 pt-4 sm:px-6 lg:px-8 lg:pt-6'
          : 'mx-auto max-w-2xl space-y-6 px-4 py-8'
      }
    >
      {!props.replacementSlug && (
        <h1 className="text-3xl font-bold">Gift Cards</h1>
      )}
      <Suspense fallback={<p role="status">Loading gift cards…</p>}>
        <GiftCardPreview {...props} />
      </Suspense>
    </main>
  );
}
