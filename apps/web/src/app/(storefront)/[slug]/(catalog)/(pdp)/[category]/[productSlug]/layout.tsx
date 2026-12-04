import { type ReactNode, Suspense } from 'react';

type CategoryProductLayoutProps = {
  children: ReactNode;
};

export default function CategoryProductLayout({
  children,
}: CategoryProductLayoutProps) {
  // The document preflight can return an HTTP 308 before the App Router.
  // Router requests and preflight misses still resolve their destination here.
  return <Suspense fallback={null}>{children}</Suspense>;
}
