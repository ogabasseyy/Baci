'use client';

import {
  buildAllowAllPayOnDeliveryRuleInput,
  buildPodBrandToggleInput,
  buildPodDeactivateRuleInput,
  buildPodSettingsPatch,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliveryRuleEffect,
  type PayOnDeliverySelectorItem,
  resolvePodUpsertInputForExistingTarget,
} from '@baci/shared/contracts';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import {
  deletePodRule,
  fetchPodManagementState,
  PodApiConflictError,
  savePodSettings,
  upsertPodRule,
} from './pod-api';

export function usePodPageState(
  merchantId?: string,
  options?: {
    initialState?: PayOnDeliveryManagementState | null;
    initialError?: string | null;
  }
) {
  const { toast } = useToast();
  const hasInitialState =
    options?.initialState !== undefined && options.initialState !== null;
  const hasInitialError =
    options?.initialError !== undefined && options.initialError !== null;
  const hasInitialData = hasInitialState || hasInitialError;
  const mutationEpochRef = useRef(0);
  const [state, setState] = useState<PayOnDeliveryManagementState | null>(
    options?.initialState ?? null
  );
  const [loading, setLoading] = useState(!hasInitialData);
  const [loadError, setLoadError] = useState<string | null>(
    options?.initialError ?? null
  );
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
    if (!merchantId || hasInitialError) return;
    let cancelled = false;
    const startEpoch = mutationEpochRef.current;
    if (!hasInitialState) {
      setLoading(true);
      setLoadError(null);
    }
    void fetchPodManagementState(merchantId)
      .then((next) => {
        if (!cancelled && mutationEpochRef.current === startEpoch) {
          setState(next);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled && !hasInitialState) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Failed to load Pay on Delivery rules.'
          );
        }
      })
      .finally(() => {
        if (!cancelled && !hasInitialState) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [merchantId, hasInitialState, hasInitialError]);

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
    mutationEpochRef.current += 1;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      handleMutationError(error, fallbackTitle);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (
    input: Parameters<typeof buildPodSettingsPatch>[2] & { toastTitle?: string }
  ) => {
    if (!merchantId || !state) return;
    const { toastTitle, ...overrides } = input;
    await withBusy(async () => {
      setState(
        await savePodSettings(
          buildPodSettingsPatch(merchantId, state, overrides)
        )
      );
      toast({
        title:
          toastTitle ??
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
    if (
      allowAllRule.minimumProductSubtotal ||
      allowAllRule.maximumProductSubtotal
    ) {
      await withBusy(async () => {
        setState(
          await upsertPodRule({
            merchantId,
            expectedSettingsVersion: state.settings.settingsVersion,
            ...buildPodDeactivateRuleInput(allowAllRule),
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
    const plan = buildPodBrandToggleInput(brand, existingRule);
    if (plan.action === 'delete') {
      await handleDeleteRule(plan.rule, `${brand.label} removed`);
      return;
    }
    await withBusy(async () => {
      setState(
        await upsertPodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ...plan.input,
        })
      );
      toast({
        title: plan.input.active
          ? `${brand.label} enabled for Pay on Delivery`
          : `${brand.label} paused (custom limits kept)`,
      });
    }, 'Failed to update brand');
  };

  const handleUpsertRule = async (
    input: Parameters<typeof resolvePodUpsertInputForExistingTarget>[1]
  ) => {
    if (!merchantId || !state) return;
    const resolvedInput = resolvePodUpsertInputForExistingTarget(
      state.rules,
      input
    );
    await withBusy(async () => {
      setState(
        await upsertPodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ...resolvedInput,
        })
      );
      setEditorOpen(false);
      setEditingRule(null);
      toast({ title: resolvedInput.ruleId ? 'Rule updated' : 'Rule created' });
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
