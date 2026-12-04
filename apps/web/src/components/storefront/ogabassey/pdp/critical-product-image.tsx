import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import { CriticalProductImageController } from './critical-product-image-controller.client';
import { getCriticalProductImageInput } from './critical-product-image-props';

function InitialPicture({ alt, src }: { alt: string; src: string }) {
  const { avifSource, imgProps } = getOgabasseyImageFormatProps(
    getCriticalProductImageInput(alt, src)
  );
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
}: {
  alt: string;
  fallbackImage: string;
  initialImage?: string;
}) {
  return (
    <CriticalProductImageController
      alt={alt}
      fallbackImage={fallbackImage}
      initialImage={initialImage}
    >
      {initialImage ? <InitialPicture alt={alt} src={initialImage} /> : null}
    </CriticalProductImageController>
  );
}
