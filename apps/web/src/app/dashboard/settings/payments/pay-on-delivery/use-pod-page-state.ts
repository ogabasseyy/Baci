'use client';

import {
  buildAllowAllPayOnDeliveryRuleInput,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliveryRuleEffect,
  type PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import {
  deletePodRule,
  fetchPodManagementState,
  PodApiConflictError,
  savePodSettings,
  upsertPodRule,
} from './pod-api';

export function usePodPageState(merchantId?: string) {
  const { toast } = useToast();
  const [state, setState] = useState<PayOnDeliveryManagementState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PayOnDeliveryRule | null>(
    null
  );
  const [editorDefaultEffect, setEditorDefaultEffect] =
    useState<PayOnDeliveryRuleEffect>('allow');

  const loadState = async (id: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      setState(await fetchPodManagementState(id));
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
    if (!merchantId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void fetchPodManagementState(merchantId)
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Failed to load Pay on Delivery rules.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [merchantId]);

  const handleMutationError = (error: unknown, fallbackTitle: string) => {
    if (error instanceof PodApiConflictError) {
      if (error.state) {
        setState(error.state);
        if (editingRule) {
          const refreshed =
            error.state.rules.find((r) => r.id === editingRule.id) ?? null;
          setEditingRule(refreshed);
          if (!refreshed) {
            setEditorOpen(false);
            toast({
              title: 'Rule removed elsewhere',
              description:
                'This Pay on Delivery rule was deleted in another session.',
              variant: 'destructive',
            });
            return;
          }
        }
      }
      toast({
        title: 'Settings updated elsewhere',
        description:
          'We refreshed your Pay on Delivery settings to the latest version. Please try again.',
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

  const withBusy = async (task: () => Promise<void>, fallbackTitle: string) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      handleMutationError(error, fallbackTitle);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (input: {
    enabled?: boolean;
    minimumProductSubtotal?: string | null;
    maximumProductSubtotal?: string | null;
    locationMode?: PayOnDeliveryLocationMode;
    locations?: PayOnDeliveryLocationInput[];
    toastTitle?: string;
  }) => {
    if (!merchantId || !state) return;
    await withBusy(async () => {
      setState(
        await savePodSettings({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          enabled: input.enabled ?? state.settings.masterEnabled,
          minimumProductSubtotal:
            'minimumProductSubtotal' in input
              ? (input.minimumProductSubtotal ?? null)
              : state.settings.minimumProductSubtotal,
          maximumProductSubtotal:
            'maximumProductSubtotal' in input
              ? (input.maximumProductSubtotal ?? null)
              : state.settings.maximumProductSubtotal,
          currency: state.settings.currency,
          ...(input.locationMode ? { locationMode: input.locationMode } : {}),
          ...(input.locations ? { locations: input.locations } : {}),
        })
      );
      toast({
        title:
          input.toastTitle ??
          (input.locationMode
            ? 'Pay on Delivery locations saved'
            : 'Pay on Delivery settings saved'),
      });
    }, 'Failed to save settings');
  };

  const handleAllowAllProducts = async () => {
    if (!merchantId || !state) return;
    await withBusy(async () => {
      setState(
        await upsertPodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ...buildAllowAllPayOnDeliveryRuleInput(state.rules),
        })
      );
      toast({ title: 'All products enabled for Pay on Delivery' });
    }, 'Failed to update products');
  };

  const handleDeleteRule = async (
    rule: PayOnDeliveryRule,
    toastTitle = 'Rule deleted'
  ) => {
    if (!merchantId || !state) return;
    await withBusy(async () => {
      setState(
        await deletePodRule({
          merchantId,
          ruleId: rule.id,
          expectedSettingsVersion: state.settings.settingsVersion,
          expectedRowVersion: rule.rowVersion,
        })
      );
      toast({ title: toastTitle });
    }, 'Failed to delete rule');
  };

  const handleSwitchToSelectedOnly = async (
    allowAllRule: PayOnDeliveryRule
  ) => {
    if (!merchantId || !state) return;
    const hasCustomBounds = Boolean(
      allowAllRule.minimumProductSubtotal || allowAllRule.maximumProductSubtotal
    );
    if (hasCustomBounds) {
      await withBusy(async () => {
        setState(
          await upsertPodRule({
            merchantId,
            expectedSettingsVersion: state.settings.settingsVersion,
            ruleId: allowAllRule.id,
            expectedRowVersion: allowAllRule.rowVersion,
            targetType: 'all',
            targetId: null,
            effect: 'allow',
            minimumProductSubtotal: allowAllRule.minimumProductSubtotal,
            maximumProductSubtotal: allowAllRule.maximumProductSubtotal,
            active: false,
          })
        );
        toast({ title: 'Switched to selected products only' });
      }, 'Failed to update products');
      return;
    }
    await handleDeleteRule(allowAllRule, 'Switched to selected products only');
  };

  const handleToggleBrandAllow = async (
    brand: PayOnDeliverySelectorItem,
    existingRule: PayOnDeliveryRule | null
  ) => {
    if (!merchantId || !state) return;
    if (existingRule?.active && existingRule.effect === 'allow') {
      const hasCustomBounds = Boolean(
        existingRule.minimumProductSubtotal ||
          existingRule.maximumProductSubtotal
      );
      if (hasCustomBounds) {
        await withBusy(async () => {
          setState(
            await upsertPodRule({
              merchantId,
              expectedSettingsVersion: state.settings.settingsVersion,
              ruleId: existingRule.id,
              expectedRowVersion: existingRule.rowVersion,
              targetType: 'brand',
              targetId: existingRule.targetId,
              effect: 'allow',
              minimumProductSubtotal: existingRule.minimumProductSubtotal,
              maximumProductSubtotal: existingRule.maximumProductSubtotal,
              active: false,
            })
          );
          toast({ title: `${brand.label} paused (custom limits kept)` });
        }, 'Failed to update brand');
        return;
      }
      await handleDeleteRule(existingRule, `${brand.label} removed`);
      return;
    }
    await withBusy(async () => {
      setState(
        await upsertPodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ruleId: existingRule?.id ?? null,
          expectedRowVersion: existingRule?.rowVersion ?? 0,
          targetType: 'brand',
          targetId: brand.id,
          effect: 'allow',
          minimumProductSubtotal:
            existingRule?.effect === 'allow'
              ? (existingRule.minimumProductSubtotal ?? null)
              : null,
          maximumProductSubtotal:
            existingRule?.effect === 'allow'
              ? (existingRule.maximumProductSubtotal ?? null)
              : null,
          active: true,
        })
      );
      toast({ title: `${brand.label} enabled for Pay on Delivery` });
    }, 'Failed to update brand');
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
    if (!merchantId || !state) return;
    await withBusy(async () => {
      setState(
        await upsertPodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ...input,
        })
      );
      setEditorOpen(false);
      setEditingRule(null);
      toast({ title: input.ruleId ? 'Rule updated' : 'Rule created' });
    }, 'Failed to save rule');
  };

  return {
    state,
    loading,
    loadError,
    busy,
    editorOpen,
    editingRule,
    editorDefaultEffect,
    loadState,
    openEditor: (
      rule: PayOnDeliveryRule | null,
      defaultEffect: PayOnDeliveryRuleEffect = 'allow'
    ) => {
      setEditingRule(rule);
      setEditorDefaultEffect(defaultEffect);
      setEditorOpen(true);
    },
    closeEditor: () => {
      setEditorOpen(false);
      setEditingRule(null);
    },
    handleSaveSettings,
    handleAllowAllProducts,
    handleSwitchToSelectedOnly,
    handleToggleBrandAllow,
    handleUpsertRule,
    handleDeleteRule,
  };
}
