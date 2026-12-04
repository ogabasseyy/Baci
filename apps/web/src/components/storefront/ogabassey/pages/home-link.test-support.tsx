import type { AnchorHTMLAttributes } from 'react';

export default function HomeTestLink({
  children,
  href,
  prefetch,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  prefetch?: boolean;
}) {
  return (
    <a href={href} data-prefetch={prefetch} {...props}>
      {children}
    </a>
  );
}
