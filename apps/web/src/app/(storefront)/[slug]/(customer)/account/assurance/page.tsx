import type { Metadata } from 'next';
import { AssuranceHubClient } from './assurance-hub-client';

export const metadata: Metadata = {
  title: 'Ogabassey Assurance',
  description:
    'Activate protection, complete device inspection, view certificates, and file claims.',
};

export default function AssuranceHubPage() {
  return <AssuranceHubClient />;
}
