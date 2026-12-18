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
      {/* Cold routes and preflight misses can suspend before the page's own boundary. */}
      <Suspense fallback={null}>{children}</Suspense>
    </>
  );
}
