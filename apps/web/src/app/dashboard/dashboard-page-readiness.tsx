'use client';

import { useEffect, useState } from 'react';
import { FirstProductBridge } from '@/components/dashboard/first-product-bridge';
import { SetupChecklist } from '@/components/dashboard/setup-checklist';
import { StoreBuildStatusCard } from '@/components/dashboard/store-build-status-card';

interface DashboardPageReadinessProps {
  merchantId?: string;
  businessName?: string | null;
  businessType?: string | null;
  country?: string | null;
  onStorePublished?: () => void;
}

function clearWelcomeParam() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('welcome')) return;
  params.delete('welcome');
  const query = params.toString();
  window.history.replaceState(
    {},
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
  );
}

export function DashboardPageReadiness({
  merchantId,
  businessName,
  businessType,
  country,
  onStorePublished,
}: DashboardPageReadinessProps) {
  const [showFirstProductBridge, setShowFirstProductBridge] = useState(false);
  const [checklistVersion, setChecklistVersion] = useState(0);

  useEffect(() => {
    if (!merchantId || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('welcome') === '1') {
      setShowFirstProductBridge(true);
    }
  }, [merchantId]);

  if (!merchantId) return null;

  function handleDismissBridge() {
    clearWelcomeParam();
    setShowFirstProductBridge(false);
  }

  function handleFirstProductCreated() {
    clearWelcomeParam();
    setChecklistVersion((version) => version + 1);
  }

  return (
    <div
      className="animate-in fade-in slide-in-from-bottom-4 duration-500"
      style={{ animationFillMode: 'both' }}
    >
      {showFirstProductBridge && (
        <FirstProductBridge
          businessName={businessName}
          businessType={businessType}
          country={country}
          merchantId={merchantId}
          onDismiss={handleDismissBridge}
          onProductCreated={handleFirstProductCreated}
        />
      )}
      <StoreBuildStatusCard merchantId={merchantId} />
      <SetupChecklist
        dismissible
        key={`${merchantId}-${checklistVersion}`}
        merchantId={merchantId}
        onPublish={onStorePublished}
      />
    </div>
  );
}
