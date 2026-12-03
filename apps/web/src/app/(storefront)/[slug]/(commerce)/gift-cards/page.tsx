import type { Metadata } from 'next';
import { type GiftCardPageProps, GiftCardView } from './gift-card-view';

export const metadata: Metadata = {
  title: 'Gift Cards',
  robots: { index: false, follow: true },
};

export default function GiftCardPage(
  props: Omit<GiftCardPageProps, 'replacementSlug'>
) {
  return <GiftCardView {...props} />;
}
