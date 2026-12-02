'use client';

import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliverySelectorItem,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { searchPodTargets } from './pod-api';

export interface PodRuleEditorSubmitInput {
  ruleId: string | null;
  expectedRowVersion: number;
  targetType: PayOnDeliveryTargetType;
  targetId: string | null;
  effect: PayOnDeliveryRuleEffect;
  minimumProductSubtotal: string | null;
  maximumProductSubtotal: string | null;
  active: boolean;
}

function parseAmount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num.toFixed(2);
}

export function usePodRuleEditorState({
  open,
  merchantId,
  editingRule,
  onSubmit,
}: {
  open: boolean;
  merchantId?: string;
  editingRule: PayOnDeliveryRule | null;
  onSubmit: (input: PodRuleEditorSubmitInput) => Promise<void>;
}) {
  const [effect, setEffect] = useState<PayOnDeliveryRuleEffect>('allow');
  const [targetType, setTargetType] =
    useState<PayOnDeliveryTargetType>('brand');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [selectedLabel, setSelectedLabel] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [options, setOptions] = useState<PayOnDeliverySelectorItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxSubtotal, setMaxSubtotal] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (editingRule) {
      setEffect(editingRule.effect);
      setTargetType(editingRule.targetType);
      setTargetId(editingRule.targetId);
      setSelectedLabel(editingRule.targetLabel ?? '');
      setMinSubtotal(editingRule.minimumProductSubtotal ?? '');
      setMaxSubtotal(editingRule.maximumProductSubtotal ?? '');
    } else {
      setEffect('allow');
      setTargetType('brand');
      setTargetId(null);
      setSelectedLabel('');
      setMinSubtotal('');
      setMaxSubtotal('');
    }
    setSearchQuery('');
  }, [open, editingRule]);

  useEffect(() => {
    if (!open || targetType === 'all') {
      setOptions([]);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void searchPodTargets({
        merchantId,
        targetType,
        search: searchQuery,
      })
        .then((items) => {
          if (!cancelled) setOptions(items);
        })
        .catch(() => {
          if (!cancelled) setOptions([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, merchantId, targetType, searchQuery]);

  const selectTargetType = (next: PayOnDeliveryTargetType) => {
    setTargetType(next);
    setTargetId(null);
    setSelectedLabel('');
    setSearchQuery('');
  };

  const selectTarget = (option: PayOnDeliverySelectorItem) => {
    setTargetId(option.id);
    setSelectedLabel(option.label);
  };

  const submitForm = async () => {
    setFormError(null);

    if (targetType !== 'all' && !targetId) {
      setFormError(`Select a ${targetType} before saving.`);
      return;
    }

    const minVal =
      effect === 'allow' && minSubtotal.trim()
        ? parseAmount(minSubtotal)
        : null;
    const maxVal =
      effect === 'allow' && maxSubtotal.trim()
        ? parseAmount(maxSubtotal)
        : null;

    if (effect === 'allow' && minSubtotal.trim() && minVal === null) {
      setFormError('Minimum subtotal must be a non-negative amount.');
      return;
    }
    if (effect === 'allow' && maxSubtotal.trim() && maxVal === null) {
      setFormError('Maximum subtotal must be a non-negative amount.');
      return;
    }
    if (minVal !== null && maxVal !== null && Number(minVal) > Number(maxVal)) {
      setFormError(
        'Maximum subtotal must be greater than or equal to minimum.'
      );
      return;
    }

    await onSubmit({
      ruleId: editingRule?.id ?? null,
      expectedRowVersion: editingRule?.rowVersion ?? 0,
      targetType,
      targetId: targetType === 'all' ? null : targetId,
      effect,
      minimumProductSubtotal: minVal,
      maximumProductSubtotal: maxVal,
      active: editingRule ? editingRule.active : true,
    });
  };

  return {
    effect,
    setEffect,
    targetType,
    selectTargetType,
    targetId,
    selectedLabel,
    selectTarget,
    searchQuery,
    setSearchQuery,
    options,
    searching,
    minSubtotal,
    setMinSubtotal,
    maxSubtotal,
    setMaxSubtotal,
    formError,
    submitForm,
  };
}
