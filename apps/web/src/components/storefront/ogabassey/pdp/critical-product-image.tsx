import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import { getCompactOffer } from './compact-offer';
import { CriticalProductImageController } from './critical-product-image-controller.client';
import { getCriticalProductImageInput } from './critical-product-image-props';

function InitialPicture({
  alt,
  src,
  productId,
}: {
  alt: string;
  src: string;
  productId?: string;
}) {
  const { avifSource, imgProps } = getOgabasseyImageFormatProps({
    ...getCriticalProductImageInput(alt, src),
    sizes: getCompactOffer(productId, src).sizes,
  });
  // biome-ignore lint/performance/noImgElement: preserve the explicit AVIF/JPEG picture and the shared responsive preload.
  const image = <img {...imgProps} alt={alt} />;
  if (!avifSource) return image;

  return (
    <picture data-ogabassey-pdp-picture>
      <source
        height={imgProps.height}
        sizes={avifSource.sizes}
        srcSet={avifSource.srcSet}
        type="image/avif"
        width={imgProps.width}
      />
      {image}
    </picture>
  );
}

export function OgabasseyPdpCriticalProductImage({
  alt,
  fallbackImage,
  initialImage = fallbackImage,
  productId,
}: {
  alt: string;
  fallbackImage: string;
  initialImage?: string;
  productId?: string;
}) {
  return (
    <CriticalProductImageController
      alt={alt}
      fallbackImage={fallbackImage}
      initialImage={initialImage}
    >
      {initialImage ? (
        <InitialPicture productId={productId} alt={alt} src={initialImage} />
      ) : null}
    </CriticalProductImageController>
  );
}
