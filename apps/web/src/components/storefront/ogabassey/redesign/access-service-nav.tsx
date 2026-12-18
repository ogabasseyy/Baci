import {
  ArrowLeftRight,
  CreditCard,
  ScanBarcode,
  ShieldCheck,
  Trophy,
  Undo2,
  Wallet,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';

const services = [
  { label: 'IMEI Checker', path: '/imei-check', Icon: ScanBarcode, tone: 'red' },
  { label: 'Repair Lab', path: '/repairs', Icon: Wrench, tone: 'amber' },
  { label: 'Swap/Trade', path: '/swap', Icon: ArrowLeftRight, tone: 'green' },
  { label: 'Pay Small Small', path: '#ways-to-own', Icon: CreditCard, tone: 'amber' },
  { label: 'Save & Earn', path: '/wallet', Icon: Wallet, tone: 'green' },
  { label: 'Return Policy', path: '/returns', Icon: Undo2, tone: 'blue' },
  { label: 'Device Protection', path: '#device-protection', Icon: ShieldCheck, tone: 'amber' },
  { label: 'SuperQuiz', path: '/quiz', Icon: Trophy, tone: 'red' },
] as const;

export function AccessServiceNav({ basePath = '' }: { basePath?: string }) {
  return (
    <nav className="oa-service-nav" aria-label="Device services and support">
      {services.map(({ label, path, Icon, tone }) => (
        <Link
          key={path}
          href={asRoute(`${basePath}${path}`)}
          prefetch={false}
          data-tone={tone}
        >
          <span className="oa-service-icon">
            <Icon size={19} aria-hidden="true" />
          </span>
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
