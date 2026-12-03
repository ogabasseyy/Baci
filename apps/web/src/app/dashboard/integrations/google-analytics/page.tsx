'use client';

import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { SetupInstructions } from '@/components/analytics/setup-instructions';
import { TrackingPixelSection } from '@/components/dashboard/integrations/tracking-pixel-section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useIntegrationSettings } from '@/hooks/use-integration-settings';
import { asRoute } from '@/lib/routes';

interface GoogleAnalyticsSettings {
  google_analytics_id: string | null;
  ga4_api_secret: string | null;
  ga4_api_secret_configured: boolean;
}

const SETTINGS_KEYS: (keyof GoogleAnalyticsSettings)[] = [
  'google_analytics_id',
  'ga4_api_secret',
  'ga4_api_secret_configured',
];

const DIRECT_GOOGLE_TAG_ID_PATTERN = /^(?:G|GT|AW|DC)-[A-Za-z0-9-]{3,40}$/;
const EMBEDDED_GOOGLE_TAG_ID_PATTERN =
  /\b((?:G|GT|AW|DC)-[A-Za-z0-9-]{3,40})\b/;

function parseGoogleTagMeasurementId(raw: string): {
  error: string | null;
  measurementId: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: null, measurementId: null };
  }

  const normalizedPrefix = trimmed.replace(/^(g|gt|aw|dc)-/i, (prefix) =>
    prefix.toUpperCase()
  );
  if (DIRECT_GOOGLE_TAG_ID_PATTERN.test(normalizedPrefix)) {
    return { error: null, measurementId: normalizedPrefix };
  }

  if (trimmed.includes('<script') || trimmed.includes('googletagmanager.com')) {
    const extracted = trimmed.match(EMBEDDED_GOOGLE_TAG_ID_PATTERN)?.[1];
    if (extracted) {
      return { error: null, measurementId: extracted };
    }
  }

  return {
    error:
      'Enter a valid Google tag ID starting with G-, GT-, AW-, or DC- (for example, G-ABC123DEF4).',
    measurementId: null,
  };
}

export default function GoogleAnalyticsPage() {
  const [validationError, setValidationError] = useState<string | null>(null);
  const { settings, isLoading, hasMerchant, saveSettings } =
    useIntegrationSettings<GoogleAnalyticsSettings>({
      keys: SETTINGS_KEYS,
      platformName: 'Google Analytics',
    });

  const handleSave = async (measurementId: string, apiSecret: string) => {
    const parsed = parseGoogleTagMeasurementId(measurementId);
    if (parsed.error) {
      setValidationError(parsed.error);
      return false;
    }

    setValidationError(null);
    await saveSettings({
      google_analytics_id: parsed.measurementId,
      ...(apiSecret.trim() ? { ga4_api_secret: apiSecret.trim() } : {}),
    });
  };

  if (!hasMerchant || isLoading) {
    return <div>Loading…</div>;
  }

  const activeId = settings?.google_analytics_id?.trim() || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href={asRoute('/dashboard/integrations')}>
              <ArrowLeft className="size-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Google Analytics 4
            </h1>
            <p className="text-muted-foreground">
              Measure traffic, blog sessions, and ecommerce conversions across
              your storefront
            </p>
          </div>
        </div>
        {activeId ? (
          <Badge variant="secondary" className="gap-1.5 px-3 py-1">
            <CheckCircle2 className="size-3.5 text-primary" />
            Connected ({activeId})
          </Badge>
        ) : null}
      </div>

      <TrackingPixelSection
        platform="Google Analytics 4"
        pixelId={activeId}
        pixelPlaceholder="G-XXXXXXXXXX"
        tokenConfigured={settings?.ga4_api_secret_configured === true}
        onDisconnect={() => saveSettings({ ga4_api_secret: null })}
        onClearPixel={() => {
          setValidationError(null);
          return saveSettings({ google_analytics_id: null });
        }}
        clearPixelLabel="Remove Measurement ID"
        pixelLabel="Measurement ID (G-XXXXXXXXXX)"
        tokenLabel="API Secret (Optional)"
        validationError={validationError}
        onPixelIdChange={() => {
          if (validationError) {
            setValidationError(null);
          }
        }}
        suppressSaveToast
        onSave={handleSave}
        description="Connect your store to GA4 to track storefront and blog sessions, engagement, and ecommerce events."
      >
        <SetupInstructions platform="google" />
      </TrackingPixelSection>
    </div>
  );
}
