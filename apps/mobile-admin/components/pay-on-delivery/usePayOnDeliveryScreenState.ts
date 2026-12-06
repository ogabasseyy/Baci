import {
  buildAllowAllPayOnDeliveryRuleInput,
  buildPodBrandToggleInput,
  buildPodDeactivateRuleInput,
  buildPodSettingsPatch,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliveryRuleEffect,
  type PayOnDeliverySelectorItem,
  resolvePodUpsertInputForExistingTarget,
  validatePayOnDeliverySubtotalBoundsInput,
} from '@baci/shared/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import {
  deleteMobilePodRule,
  fetchMobilePodState,
  saveMobilePodSettings,
  upsertMobilePodRule,
} from './pod-admin-api';
import type { PayOnDeliveryRuleSubmitInput } from './usePayOnDeliveryRuleEditorState';

export function usePayOnDeliveryScreenState(merchantId: string) {
  const queryClient = useQueryClient();

  const {
    data: state,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['pod-policy', merchantId],
    queryFn: () => fetchMobilePodState(merchantId),
    enabled: Boolean(merchantId),
  });

  const [enabled, setEnabled] = useState(false);
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxSubtotal, setMaxSubtotal] = useState('');
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PayOnDeliveryRule | null>(
    null
  );
  const [editorDefaultEffect, setEditorDefaultEffect] =
    useState<PayOnDeliveryRuleEffect>('allow');

  const lastSyncedRef = useRef<{
    merchantId: string | undefined;
    masterEnabled: boolean;
    minimumProductSubtotal: string;
    maximumProductSubtotal: string;
  } | null>(null);

  useEffect(() => {
    if (!state) return;
    const nextMin = state.settings.minimumProductSubtotal ?? '';
    const nextMax = state.settings.maximumProductSubtotal ?? '';
    const prev =
      lastSyncedRef.current?.merchantId === merchantId
        ? lastSyncedRef.current
        : null;
    if (!prev || prev.masterEnabled !== state.settings.masterEnabled) {
      setEnabled(state.settings.masterEnabled);
    }
    if (!prev || prev.minimumProductSubtotal !== nextMin) {
      setMinSubtotal(nextMin);
    }
    if (!prev || prev.maximumProductSubtotal !== nextMax) {
      setMaxSubtotal(nextMax);
    }
    lastSyncedRef.current = {
      merchantId,
      masterEnabled: state.settings.masterEnabled,
      minimumProductSubtotal: nextMin,
      maximumProductSubtotal: nextMax,
    };
    if (editingRule) {
      const refreshed =
        state.rules.find((rule) => rule.id === editingRule.id) ?? null;
      if (!refreshed) {
        setEditingRule(null);
        setEditorOpen(false);
      } else if (refreshed.rowVersion !== editingRule.rowVersion) {
        setEditingRule(refreshed);
      }
    }
  }, [state, editingRule, merchantId]);

  const applyState = (next: PayOnDeliveryManagementState) => {
    queryClient.setQueryData(['pod-policy', merchantId], next);
    void queryClient.invalidateQueries({
      queryKey: ['payment-settings', merchantId],
    });
  };

  const runMutation = async (
    task: () => Promise<PayOnDeliveryManagementState>,
    errorTitle: string
  ) => {
    setBusy(true);
    try {
      applyState(await task());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return true;
    } catch (error) {
      void refetch();
      Alert.alert(
        errorTitle,
        error instanceof Error ? error.message : 'Please try again.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMaster = async (nextEnabled: boolean) => {
    if (!state || !merchantId) return;
    setEnabled(nextEnabled);
    const ok = await runMutation(
      () =>
        saveMobilePodSettings(
          buildPodSettingsPatch(merchantId, state, {
            enabled: nextEnabled,
          })
        ),
      'Could not update Pay on Delivery'
    );
    if (!ok) setEnabled(state.settings.masterEnabled);
  };

  const handleSaveSettings = async () => {
    if (!state || !merchantId) return;
    const bounds = validatePayOnDeliverySubtotalBoundsInput(
      minSubtotal,
      maxSubtotal
    );
    if (!bounds.ok) {
      const isMaxBelowMin = bounds.code === 'MAXIMUM_BELOW_MINIMUM';
      Alert.alert(
        isMaxBelowMin ? 'Invalid bounds' : 'Invalid amount',
        isMaxBelowMin ? bounds.message : 'Enter a valid non-negative subtotal.'
      );
      return;
    }
    await runMutation(
      () =>
        saveMobilePodSettings(
          buildPodSettingsPatch(merchantId, state, {
            enabled,
            minimumProductSubtotal: bounds.minimumProductSubtotal,
            maximumProductSubtotal: bounds.maximumProductSubtotal,
          })
        ),
      'Could not save settings'
    );
  };

  const handleSaveLocations = async (input: {
    locationMode: PayOnDeliveryLocationMode;
    locations: PayOnDeliveryLocationInput[];
  }) => {
    if (!state || !merchantId) return;
    await runMutation(
      () =>
        saveMobilePodSettings(buildPodSettingsPatch(merchantId, state, input)),
      'Could not save locations'
    );
  };

  const handleUpsertRule = async (input: PayOnDeliveryRuleSubmitInput) => {
    if (!state || !merchantId) return;
    const resolved = resolvePodUpsertInputForExistingTarget(state.rules, input);
    const ok = await runMutation(
      () =>
        upsertMobilePodRule({
          merchantId,
          expectedSettingsVersion: state.settings.settingsVersion,
          ...resolved,
        }),
      'Could not save rule'
    );
    if (ok) {
      setEditorOpen(false);
      setEditingRule(null);
    }
  };

  const handleAllowAllProducts = async () => {
    if (!state) return;
    await handleUpsertRule(buildAllowAllPayOnDeliveryRuleInput(state.rules));
  };

  const handleSwitchToSelectedOnly = async (
    allowAllRule: PayOnDeliveryRule
  ) => {
    if (!state || !merchantId) return;
    if (
      allowAllRule.minimumProductSubtotal ||
      allowAllRule.maximumProductSubtotal
    ) {
      await handleUpsertRule(buildPodDeactivateRuleInput(allowAllRule));
      return;
    }
    await runMutation(
      () =>
        deleteMobilePodRule({
          merchantId,
          ruleId: allowAllRule.id,
          expectedSettingsVersion: state.settings.settingsVersion,
          expectedRowVersion: allowAllRule.rowVersion,
        }),
      'Could not update products'
    );
  };

  const handleToggleBrandAllow = async (
    brand: PayOnDeliverySelectorItem,
    existingRule: PayOnDeliveryRule | null
  ) => {
    if (!state || !merchantId) return;
    const plan = buildPodBrandToggleInput(brand, existingRule);
    await (plan.action === 'delete'
      ? handleSwitchToSelectedOnly(plan.rule)
      : handleUpsertRule(plan.input));
  };

  const handleDeleteRule = (rule: PayOnDeliveryRule) => {
    if (!state || !merchantId) return;
    Alert.alert(
      'Delete rule',
      `Remove the ${rule.effect === 'allow' ? 'allow' : 'exclude'} rule for ${rule.targetLabel || 'All products'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void handleSwitchToSelectedOnly({
              ...rule,
              minimumProductSubtotal: null,
              maximumProductSubtotal: null,
            });
          },
        },
      ]
    );
  };

  const openNewRule = (defaultEffect: PayOnDeliveryRuleEffect = 'allow') => {
    setEditingRule(null);
    setEditorDefaultEffect(defaultEffect);
    setEditorOpen(true);
  };
  const openEditRule = (rule: PayOnDeliveryRule) => {
    setEditingRule(rule);
    setEditorDefaultEffect(rule.effect);
    setEditorOpen(true);
  };
  const closeEditor = () => {
    setEditorOpen(false);
    setEditingRule(null);
  };

  return {
    state,
    isLoading,
    isError,
    refetch,
    enabled,
    setEnabled,
    minSubtotal,
    setMinSubtotal,
    maxSubtotal,
    setMaxSubtotal,
    busy,
    editorOpen,
    editingRule,
    editorDefaultEffect,
    openNewRule,
    openEditRule,
    closeEditor,
    handleToggleMaster,
    handleSaveSettings,
    handleSaveLocations,
    handleAllowAllProducts,
    handleSwitchToSelectedOnly,
    handleToggleBrandAllow,
    handleUpsertRule,
    handleDeleteRule,
  };
}
