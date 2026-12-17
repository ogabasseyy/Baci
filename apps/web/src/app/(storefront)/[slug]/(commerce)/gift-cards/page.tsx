import { getGiftCardHubMetadata } from './get-gift-card-hub-metadata';
import { type GiftCardPageProps, GiftCardView } from './gift-card-view';

export async function generateMetadata({
  params,
}: Pick<GiftCardPageProps, 'params'>) {
  const { slug } = await params;
  return getGiftCardHubMetadata(slug);
}

export default function GiftCardPage(
  props: Omit<GiftCardPageProps, 'replacementSlug'>
) {
  return <GiftCardView {...props} />;
}
