import {
  buildAllowAllPayOnDeliveryRuleInput,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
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
  }, [state, editingRule]);

  const applyState = (next: PayOnDeliveryManagementState) => {
    queryClient.setQueryData(['pod-policy', merchantId], next);
    void queryClient.invalidateQueries({
      queryKey: ['payment-settings', merchantId],
    });
  };

  const handleSaveSettings = async () => {
    if (!state || !merchantId) return;
    const bounds = validatePayOnDeliverySubtotalBoundsInput(
      minSubtotal,
      maxSubtotal
    );
    if (!bounds.ok) {
      if (bounds.code === 'MAXIMUM_BELOW_MINIMUM') {
        Alert.alert('Invalid bounds', bounds.message);
      } else {
        Alert.alert('Invalid amount', 'Enter a valid non-negative subtotal.');
      }
      return;
    }
    setBusy(true);
    try {
      const updated = await saveMobilePodSettings({
        merchantId,
        expectedSettingsVersion: state.settings.settingsVersion,
        enabled,
        minimumProductSubtotal: bounds.minimumProductSubtotal,
        maximumProductSubtotal: bounds.maximumProductSubtotal,
        currency: state.settings.currency,
      });
      applyState(updated);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      void refetch();
      Alert.alert(
        'Could not save settings',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocations = async (input: {
    locationMode: PayOnDeliveryLocationMode;
    locations: PayOnDeliveryLocationInput[];
  }) => {
    if (!state || !merchantId) return;
    setBusy(true);
    try {
      const updated = await saveMobilePodSettings({
        merchantId,
        expectedSettingsVersion: state.settings.settingsVersion,
        enabled: state.settings.masterEnabled,
        minimumProductSubtotal: state.settings.minimumProductSubtotal,
        maximumProductSubtotal: state.settings.maximumProductSubtotal,
        currency: state.settings.currency,
        locationMode: input.locationMode,
        locations: input.locations,
      });
      applyState(updated);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      void refetch();
      Alert.alert(
        'Could not save locations',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUpsertRule = async (input: PayOnDeliveryRuleSubmitInput) => {
    if (!state || !merchantId) return;
    setBusy(true);
    try {
      const updated = await upsertMobilePodRule({
        merchantId,
        expectedSettingsVersion: state.settings.settingsVersion,
        ...input,
      });
      applyState(updated);
      setEditorOpen(false);
      setEditingRule(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      void refetch();
      Alert.alert(
        'Could not save rule',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAllowAllProducts = async () => {
    if (!state) return;
    await handleUpsertRule(buildAllowAllPayOnDeliveryRuleInput(state.rules));
  };

  const handleDeleteRule = (rule: PayOnDeliveryRule) => {
    if (!state || !merchantId) return;
    Alert.alert(
      'Delete rule',
      `Remove the ${rule.effect} rule for ${rule.targetLabel || 'All products'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const updated = await deleteMobilePodRule({
                merchantId,
                ruleId: rule.id,
                expectedSettingsVersion: state.settings.settingsVersion,
                expectedRowVersion: rule.rowVersion,
              });
              applyState(updated);
            } catch (error) {
              void refetch();
              Alert.alert(
                'Delete failed',
                error instanceof Error ? error.message : 'Please try again.'
              );
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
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
    openNewRule: () => {
      setEditingRule(null);
      setEditorOpen(true);
    },
    openEditRule: (rule: PayOnDeliveryRule) => {
      setEditingRule(rule);
      setEditorOpen(true);
    },
    closeEditor: () => {
      setEditorOpen(false);
      setEditingRule(null);
    },
    handleSaveSettings,
    handleSaveLocations,
    handleAllowAllProducts,
    handleUpsertRule,
    handleDeleteRule,
  };
}
