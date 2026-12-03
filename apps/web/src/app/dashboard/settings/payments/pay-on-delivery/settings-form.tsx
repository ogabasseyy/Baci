'use client';

import {
  type PayOnDeliveryManagementState,
  validatePayOnDeliverySubtotalBoundsInput,
} from '@baci/shared/contracts';
import { ChevronDown, Loader2, Save, Truck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { formatPodLiveSummary } from './pod-summary';

interface PodSettingsFormProps {
  state: PayOnDeliveryManagementState;
  saving: boolean;
  onToggleMaster: (enabled: boolean) => Promise<void>;
  onSaveLimits: (input: {
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
  }) => Promise<void>;
}

const PRESSABLE_CLASS =
  'transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

export function PodSettingsForm({
  state,
  saving,
  onToggleMaster,
  onSaveLimits,
}: PodSettingsFormProps) {
  const { settings } = state;
  const hasSavedLimits = Boolean(
    settings.minimumProductSubtotal || settings.maximumProductSubtotal
  );
  const [minSubtotal, setMinSubtotal] = useState(
    settings.minimumProductSubtotal ?? ''
  );
  const [maxSubtotal, setMaxSubtotal] = useState(
    settings.maximumProductSubtotal ?? ''
  );
  const [limitsOpen, setLimitsOpen] = useState(hasSavedLimits);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setMinSubtotal(settings.minimumProductSubtotal ?? '');
    setMaxSubtotal(settings.maximumProductSubtotal ?? '');
    if (settings.minimumProductSubtotal || settings.maximumProductSubtotal) {
      setLimitsOpen(true);
    }
  }, [settings.minimumProductSubtotal, settings.maximumProductSubtotal]);

  const summary = formatPodLiveSummary(state);
  const isDirty =
    minSubtotal.trim() !== (settings.minimumProductSubtotal ?? '') ||
    maxSubtotal.trim() !== (settings.maximumProductSubtotal ?? '');

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const bounds = validatePayOnDeliverySubtotalBoundsInput(
      minSubtotal,
      maxSubtotal
    );
    if (!bounds.ok) {
      setValidationError(bounds.message);
      return;
    }

    await onSaveLimits({
      minimumProductSubtotal: bounds.minimumProductSubtotal,
      maximumProductSubtotal: bounds.maximumProductSubtotal,
    });
  };

  return (
    <Card>
      <CardContent className="pt-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`size-10 rounded-lg flex items-center justify-center shrink-0 transition-colors duration-150 ${
                settings.masterEnabled
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              <Truck className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-semibold leading-tight">
                  Pay on Delivery
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    settings.masterEnabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {summary.statusLabel}
                </span>
              </div>
              <p
                className={`text-sm ${
                  summary.needsEligibleProducts
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-muted-foreground'
                }`}
              >
                {summary.sentence}
              </p>
            </div>
          </div>

          <Switch
            aria-label="Enable Pay on Delivery"
            checked={settings.masterEnabled}
            onCheckedChange={(checked) => void onToggleMaster(checked)}
            disabled={saving}
          />
        </div>

        <div className="border-t border-border pt-3">
          <button
            type="button"
            aria-expanded={limitsOpen}
            onClick={() => setLimitsOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 text-left text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <span>
              <strong className="font-medium text-foreground">
                Order subtotal limits
              </strong>{' '}
              · {summary.limitsText}
            </span>
            <ChevronDown
              className={`size-4 shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
                limitsOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {limitsOpen && (
            <form onSubmit={handleSubmit} className="mt-3 space-y-3">
              <p className="text-xs text-muted-foreground">
                Optional merchandise subtotal range ({settings.currency}).
                Shipping, tax, and service fees are excluded.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pod-global-min" className="text-xs">
                    Minimum product subtotal ({settings.currency})
                  </Label>
                  <Input
                    id="pod-global-min"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="No minimum"
                    value={minSubtotal}
                    onChange={(event) => setMinSubtotal(event.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pod-global-max" className="text-xs">
                    Maximum product subtotal ({settings.currency})
                  </Label>
                  <Input
                    id="pod-global-max"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="No maximum"
                    value={maxSubtotal}
                    onChange={(event) => setMaxSubtotal(event.target.value)}
                    disabled={saving}
                  />
                </div>
              </div>

              {validationError && (
                <p className="text-sm text-destructive" role="alert">
                  {validationError}
                </p>
              )}

              {isDirty && (
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={saving}
                    className={PRESSABLE_CLASS}
                  >
                    {saving ? (
                      <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5 mr-1.5" />
                    )}
                    Save limits
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
