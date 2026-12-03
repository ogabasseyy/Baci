import { type ReactNode, Suspense } from 'react';
import {
  type ProductParams,
  ResponsiveProductImageHint,
} from './responsive-product-image-hint';

export default function CategoryProductLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: ProductParams;
}) {
  return (
    <>
      <Suspense fallback={null}>
        <ResponsiveProductImageHint params={params} />
      </Suspense>
      {children}
    </>
  );
}
