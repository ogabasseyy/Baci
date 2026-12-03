'use client';

import {
  buildAllowAllPayOnDeliveryRuleInput,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
} from '@baci/shared/contracts';
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import { PodLocationsCard } from './locations-card';
import {
  deletePodRule,
  fetchPodManagementState,
  PodApiConflictError,
  savePodSettings,
  upsertPodRule,
} from './pod-api';
import { PodRuleEditorDialog } from './rule-editor-dialog';
import { PodRulesList } from './rules-list';
import { PodSettingsForm } from './settings-form';

export default function PayOnDeliverySettingsPage() {
  const { merchant, loading: merchantLoading } = useMerchant();
  const { toast } = useToast();
  const [state, setState] = useState<PayOnDeliveryManagementState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PayOnDeliveryRule | null>(
    null
  );

  const loadState = async (merchantId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchPodManagementState(merchantId);
      setState(next);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : 'Failed to load Pay on Delivery rules.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!merchant?.id) return;
    void loadState(merchant.id);
  }, [merchant?.id]);

  const handleMutationError = (error: unknown, fallbackTitle: string) => {
    if (error instanceof PodApiConflictError) {
      if (error.state) {
        setState(error.state);
        if (editingRule) {
          const refreshedRule =
            error.state.rules.find((rule) => rule.id === editingRule.id) ??
            null;
          if (refreshedRule) {
            setEditingRule(refreshedRule);
          } else {
            setEditingRule(null);
            setEditorOpen(false);
            toast({
              title: 'Rule removed elsewhere',
              description:
                'This Pay on Delivery rule was deleted in another session. Your rules list has been refreshed.',
              variant: 'destructive',
            });
            return;
          }
        }
      }
      toast({
        title: 'Settings updated elsewhere',
        description:
          'We refreshed your Pay on Delivery rules to the latest version. Please review and try again.',
        variant: 'destructive',
      });
      return;
    }
    toast({
      title: fallbackTitle,
      description: error instanceof Error ? error.message : 'Please try again.',
      variant: 'destructive',
    });
  };

  const handleSaveSettings = async (input: {
    enabled: boolean;
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
  }) => {
    if (!merchant?.id || !state) return;
    setBusy(true);
    try {
      const updated = await savePodSettings({
        merchantId: merchant.id,
        expectedSettingsVersion: state.settings.settingsVersion,
        enabled: input.enabled,
        minimumProductSubtotal: input.minimumProductSubtotal,
        maximumProductSubtotal: input.maximumProductSubtotal,
        currency: state.settings.currency,
      });
      setState(updated);
      toast({ title: 'Pay on Delivery settings saved' });
    } catch (error) {
      handleMutationError(error, 'Failed to save settings');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocations = async (input: {
    locationMode: PayOnDeliveryLocationMode;
    locations: PayOnDeliveryLocationInput[];
  }) => {
    if (!merchant?.id || !state) return;
    setBusy(true);
    try {
      const updated = await savePodSettings({
        merchantId: merchant.id,
        expectedSettingsVersion: state.settings.settingsVersion,
        enabled: state.settings.masterEnabled,
        minimumProductSubtotal: state.settings.minimumProductSubtotal,
        maximumProductSubtotal: state.settings.maximumProductSubtotal,
        currency: state.settings.currency,
        locationMode: input.locationMode,
        locations: input.locations,
      });
      setState(updated);
      toast({ title: 'Pay on Delivery locations saved' });
    } catch (error) {
      handleMutationError(error, 'Failed to save locations');
    } finally {
      setBusy(false);
    }
  };

  const handleAllowAllProducts = async () => {
    if (!merchant?.id || !state) return;
    setBusy(true);
    try {
      const updated = await upsertPodRule({
        merchantId: merchant.id,
        expectedSettingsVersion: state.settings.settingsVersion,
        ...buildAllowAllPayOnDeliveryRuleInput(state.rules),
      });
      setState(updated);
      toast({ title: 'All products enabled for Pay on Delivery' });
    } catch (error) {
      handleMutationError(error, 'Failed to add rule');
    } finally {
      setBusy(false);
    }
  };

  const handleUpsertRule = async (input: {
    ruleId: string | null;
    expectedRowVersion: number;
    targetType: PayOnDeliveryRule['targetType'];
    targetId: string | null;
    effect: PayOnDeliveryRule['effect'];
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
    active: boolean;
  }) => {
    if (!merchant?.id || !state) return;
    setBusy(true);
    try {
      const updated = await upsertPodRule({
        merchantId: merchant.id,
        expectedSettingsVersion: state.settings.settingsVersion,
        ...input,
      });
      setState(updated);
      setEditorOpen(false);
      setEditingRule(null);
      toast({
        title: input.ruleId ? 'Rule updated' : 'Rule created',
      });
    } catch (error) {
      handleMutationError(error, 'Failed to save rule');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (
    rule: PayOnDeliveryRule,
    nextActive: boolean
  ) => {
    await handleUpsertRule({
      ruleId: rule.id,
      expectedRowVersion: rule.rowVersion,
      targetType: rule.targetType,
      targetId: rule.targetId,
      effect: rule.effect,
      minimumProductSubtotal: rule.minimumProductSubtotal,
      maximumProductSubtotal: rule.maximumProductSubtotal,
      active: nextActive,
    });
  };

  const handleDeleteRule = async (rule: PayOnDeliveryRule) => {
    if (!merchant?.id || !state) return;
    setBusy(true);
    try {
      const updated = await deletePodRule({
        merchantId: merchant.id,
        ruleId: rule.id,
        expectedSettingsVersion: state.settings.settingsVersion,
        expectedRowVersion: rule.rowVersion,
      });
      setState(updated);
      toast({ title: 'Rule deleted' });
    } catch (error) {
      handleMutationError(error, 'Failed to delete rule');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12">
      <div className="space-y-1">
        <Link
          href="/dashboard/settings/payments"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Payment Settings
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">
          Pay on Delivery Rules
        </h1>
        <p className="text-sm text-muted-foreground">
          Choose which products, brands, or categories qualify for Pay on
          Delivery and set optional order subtotal limits.
        </p>
      </div>

      {merchantLoading || loading ? (
        <Card>
          <CardContent className="py-12 flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span>Loading Pay on Delivery configuration...</span>
          </CardContent>
        </Card>
      ) : loadError || !state ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-destructive">
              {loadError || 'Unable to load Pay on Delivery settings.'}
            </p>
            {merchant?.id && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadState(merchant.id)}
              >
                <RefreshCw className="size-4 mr-2" />
                Retry
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <PodSettingsForm
            settings={state.settings}
            saving={busy}
            onSave={handleSaveSettings}
          />
          <PodLocationsCard
            locationMode={state.settings.locationMode}
            locations={state.locations}
            shippingZones={state.shippingZones}
            merchantCountryCode={state.merchantCountryCode}
            settingsVersion={state.settings.settingsVersion}
            saving={busy}
            onSaveLocations={handleSaveLocations}
          />
          <PodRulesList
            settings={state.settings}
            rules={state.rules}
            busy={busy}
            onAddRule={() => {
              setEditingRule(null);
              setEditorOpen(true);
            }}
            onAllowAllProducts={() => void handleAllowAllProducts()}
            onEditRule={(rule) => {
              setEditingRule(rule);
              setEditorOpen(true);
            }}
            onToggleRule={(rule, nextActive) =>
              void handleToggleRule(rule, nextActive)
            }
            onDeleteRule={(rule) => void handleDeleteRule(rule)}
          />
          <PodRuleEditorDialog
            open={editorOpen}
            merchantId={merchant?.id}
            currency={state.settings.currency}
            editingRule={editingRule}
            saving={busy}
            onClose={() => {
              setEditorOpen(false);
              setEditingRule(null);
            }}
            onSubmit={handleUpsertRule}
          />
        </>
      )}
    </div>
  );
}
