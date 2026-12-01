'use client';

import type { PayOnDeliverySettings } from '@baci/shared/contracts';
import { Loader2, Save, Truck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

interface PodSettingsFormProps {
  settings: PayOnDeliverySettings;
  saving: boolean;
  onSave: (input: {
    enabled: boolean;
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
  }) => Promise<void>;
}

function normalizeDecimalInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

export function PodSettingsForm({
  settings,
  saving,
  onSave,
}: PodSettingsFormProps) {
  const [enabled, setEnabled] = useState(settings.masterEnabled);
  const [minSubtotal, setMinSubtotal] = useState(
    settings.minimumProductSubtotal ?? ''
  );
  const [maxSubtotal, setMaxSubtotal] = useState(
    settings.maximumProductSubtotal ?? ''
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(settings.masterEnabled);
    setMinSubtotal(settings.minimumProductSubtotal ?? '');
    setMaxSubtotal(settings.maximumProductSubtotal ?? '');
  }, [
    settings.masterEnabled,
    settings.minimumProductSubtotal,
    settings.maximumProductSubtotal,
    settings.settingsVersion,
  ]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const minVal = minSubtotal.trim()
      ? normalizeDecimalInput(minSubtotal)
      : null;
    const maxVal = maxSubtotal.trim()
      ? normalizeDecimalInput(maxSubtotal)
      : null;

    if (minSubtotal.trim() && minVal === null) {
      setValidationError('Minimum subtotal must be a non-negative amount.');
      return;
    }
    if (maxSubtotal.trim() && maxVal === null) {
      setValidationError('Maximum subtotal must be a non-negative amount.');
      return;
    }
    if (minVal !== null && maxVal !== null && Number(minVal) > Number(maxVal)) {
      setValidationError(
        'Maximum subtotal must be greater than or equal to minimum.'
      );
      return;
    }

    await onSave({
      enabled,
      minimumProductSubtotal: minVal,
      maximumProductSubtotal: maxVal,
    });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="size-10 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Truck className="size-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle>Pay on Delivery Controls</CardTitle>
              <CardDescription>
                Master switch and optional store-wide merchandise subtotal
                limits ({settings.currency}). Shipping, tax, and service fees
                are excluded.
              </CardDescription>
            </div>
          </div>
          <Switch
            aria-label="Enable Pay on Delivery"
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={saving}
          />
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="pod-global-min">
                Minimum product subtotal ({settings.currency})
              </Label>
              <Input
                id="pod-global-min"
                type="number"
                min="0"
                step="0.01"
                placeholder="No minimum"
                value={minSubtotal}
                onChange={(e) => setMinSubtotal(e.target.value)}
                disabled={saving}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pod-global-max">
                Maximum product subtotal ({settings.currency})
              </Label>
              <Input
                id="pod-global-max"
                type="number"
                min="0"
                step="0.01"
                placeholder="No maximum"
                value={maxSubtotal}
                onChange={(e) => setMaxSubtotal(e.target.value)}
                disabled={saving}
              />
            </div>
          </div>

          {validationError && (
            <p className="text-sm text-destructive" role="alert">
              {validationError}
            </p>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-muted-foreground">
              Version {settings.settingsVersion}
            </span>
            <Button
              type="submit"
              disabled={saving}
              className="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            >
              {saving ? (
                <Loader2 className="size-4 mr-2 animate-spin" />
              ) : (
                <Save className="size-4 mr-2" />
              )}
              Save settings
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
