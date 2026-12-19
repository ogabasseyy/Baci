import { Smartphone } from 'lucide-react';
import Image from 'next/image';
import { ogabasseyFallbackImageLoader } from '@/lib/ogabassey-image-fallback-loader';
import type { Phone } from './match';
export const cash = (n: number) => `₦${n.toLocaleString('en-NG')}`;
export const conditionName = (c: string) =>
  ({ new: 'Brand new', used: 'Used', any: 'Either', open_box: 'Open box' })[
    c
  ] ?? c.replaceAll('_', ' ');
export const capacity = (p: Phone) =>
  [
    p.ram && `${p.ram} GB RAM`,
    p.storage && `${p.storage} GB`,
    conditionName(p.condition),
  ]
    .filter(Boolean)
    .join(' · ');
export function Photo({
  phone,
  eager = false,
}: {
  phone: Phone;
  eager?: boolean;
}) {
  return phone.image ? (
    <Image
      loader={ogabasseyFallbackImageLoader}
      sizes={
        eager
          ? '(max-width: 660px) 110px, 220px'
          : '(max-width: 660px) 96px, 200px'
      }
      fetchPriority={eager ? 'high' : 'auto'}
      src={phone.image}
      alt={phone.name}
      loading={eager ? 'eager' : 'lazy'}
      width="220"
      height="220"
    />
  ) : (
    <Smartphone size={72} />
  );
}
