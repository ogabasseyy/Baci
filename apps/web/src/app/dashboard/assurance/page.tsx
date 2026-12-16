import { AssuranceLifecycleClient } from './assurance-lifecycle-client';

export const metadata = {
  title: 'Ogabassey Assurance Lifecycle - Baci',
};

export default function AssuranceDashboardPage() {
  return (
    <main className="container mx-auto px-4 py-6">
      <AssuranceLifecycleClient />
    </main>
  );
}
