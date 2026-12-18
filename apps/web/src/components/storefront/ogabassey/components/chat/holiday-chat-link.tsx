import { Gift, Info } from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';

export function HolidayChatLink({
  href,
  wishesOpen,
}: {
  href: string;
  wishesOpen?: boolean;
}) {
  const Icon = wishesOpen ? Gift : Info;
  return (
    <Link
      aria-label={wishesOpen ? 'Send your wish to Santa' : 'About the campaign'}
      className="absolute top-1/2 right-full mr-2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-store-border bg-store-background text-store-background-text shadow-sm"
      href={asRoute(href)}
      prefetch={false}
    >
      <Icon aria-hidden="true" size={20} />
    </Link>
  );
}
