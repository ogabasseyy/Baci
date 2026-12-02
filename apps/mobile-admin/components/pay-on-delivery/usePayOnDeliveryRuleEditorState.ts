import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliverySelectorItem,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { searchMobilePodTargets } from './pod-admin-api';

export interface PayOnDeliveryRuleSubmitInput {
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

export function usePayOnDeliveryRuleEditorState({
  visible,
  merchantId,
  editingRule,
  onSubmit,
}: {
  visible: boolean;
  merchantId: string;
  editingRule: PayOnDeliveryRule | null;
  onSubmit: (input: PayOnDeliveryRuleSubmitInput) => Promise<void>;
}) {
  const [effect, setEffect] = useState<PayOnDeliveryRuleEffect>('allow');
  const [targetType, setTargetType] =
    useState<PayOnDeliveryTargetType>('brand');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [selectedLabel, setSelectedLabel] = useState('');
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<PayOnDeliverySelectorItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxSubtotal, setMaxSubtotal] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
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
    setSearch('');
  }, [visible, editingRule]);

  useEffect(() => {
    if (!visible || targetType === 'all') {
      setOptions([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void searchMobilePodTargets({ merchantId, targetType, search })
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
  }, [visible, merchantId, targetType, search]);

  const handleSave = async () => {
    setError(null);
    if (targetType !== 'all' && !targetId) {
      setError(`Select a ${targetType} first.`);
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
      setError('Minimum subtotal must be a valid non-negative number.');
      return;
    }
    if (effect === 'allow' && maxSubtotal.trim() && maxVal === null) {
      setError('Maximum subtotal must be a valid non-negative number.');
      return;
    }
    if (minVal !== null && maxVal !== null && Number(minVal) > Number(maxVal)) {
      setError('Maximum must be greater than or equal to minimum.');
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
    selectTargetType: (next: PayOnDeliveryTargetType) => {
      setTargetType(next);
      setTargetId(null);
      setSelectedLabel('');
      setSearch('');
    },
    targetId,
    selectedLabel,
    selectTarget: (item: PayOnDeliverySelectorItem) => {
      setTargetId(item.id);
      setSelectedLabel(item.label);
    },
    search,
    setSearch,
    options,
    searching,
    minSubtotal,
    setMinSubtotal,
    maxSubtotal,
    setMaxSubtotal,
    error,
    handleSave,
  };
}
