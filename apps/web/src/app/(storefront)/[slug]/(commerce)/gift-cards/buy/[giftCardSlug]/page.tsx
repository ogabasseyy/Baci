import type { Metadata } from 'next';
import { getGiftCardReplacement } from '@/lib/gift-cards/get-gift-card-replacement';
import { isGiftCardPreviewEnabled } from '@/lib/gift-cards/preview-catalog';
import { type GiftCardPageProps, GiftCardView } from '../../gift-card-view';

interface ReplacementPageProps {
  params: Promise<{ slug: string; giftCardSlug: string }>;
  searchParams: GiftCardPageProps['searchParams'];
}

export async function generateMetadata({
  params,
}: ReplacementPageProps): Promise<Metadata> {
  const { giftCardSlug, slug } = await params;
  const card = isGiftCardPreviewEnabled(slug)
    ? getGiftCardReplacement(giftCardSlug)
    : undefined;
  return {
    title: card
      ? `${card.brand} US $${card.denomination} Digital Gift Card`
      : 'Gift Cards',
    robots: { index: false, follow: true },
  };
}

export default async function ReplacementPage({
  params,
  searchParams,
}: ReplacementPageProps) {
  const { slug, giftCardSlug } = await params;
  return (
    <GiftCardView
      params={Promise.resolve({ slug })}
      searchParams={searchParams}
      replacementSlug={giftCardSlug}
    />
  );
}
