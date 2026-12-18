import { Package } from 'lucide-react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';

export function OrderItemThumbnail({ src }: { src?: string | null }) {
  return (
    <div className="oga-account-order-thumbnail">
      {src ? (
        <CdnFormatImage src={src} alt="" fill sizes="64px" loading="lazy" />
      ) : (
        <Package size={22} aria-hidden="true" />
      )}
    </div>
  );
}
