'use client';

import {
  createPayOnDeliveryRuleEditorDraft,
  type PayOnDeliveryRule,
  type PayOnDeliveryRuleEditorSubmitInput,
  type PayOnDeliveryRuleEffect,
  type PayOnDeliverySelectorItem,
  type PayOnDeliveryTargetType,
  validatePayOnDeliveryRuleEditorSubmit,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { searchPodTargets } from './pod-api';

export type PodRuleEditorSubmitInput = PayOnDeliveryRuleEditorSubmitInput;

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
    const draft = createPayOnDeliveryRuleEditorDraft(editingRule);
    setEffect(draft.effect);
    setTargetType(draft.targetType);
    setTargetId(draft.targetId);
    setSelectedLabel(draft.selectedLabel);
    setMinSubtotal(draft.minSubtotal);
    setMaxSubtotal(draft.maxSubtotal);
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

    const validation = validatePayOnDeliveryRuleEditorSubmit({
      editingRule,
      targetType,
      targetId,
      effect,
      minSubtotal,
      maxSubtotal,
    });
    if (!validation.ok) {
      setFormError(validation.message);
      return;
    }

    await onSubmit(validation.input);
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
