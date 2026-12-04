import {
  createPayOnDeliveryRuleEditorDraft,
  type PayOnDeliveryRule,
  type PayOnDeliveryRuleEditorSubmitInput,
  type PayOnDeliveryRuleEditorValidationCode,
  type PayOnDeliveryRuleEffect,
  type PayOnDeliverySelectorItem,
  type PayOnDeliveryTargetType,
  validatePayOnDeliveryRuleEditorSubmit,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { searchMobilePodTargets } from './pod-admin-api';

export type PayOnDeliveryRuleSubmitInput = PayOnDeliveryRuleEditorSubmitInput;

function formatRuleValidationError(
  code: PayOnDeliveryRuleEditorValidationCode,
  targetType?: PayOnDeliveryTargetType
): string {
  switch (code) {
    case 'MISSING_TARGET':
      return `Select a ${targetType ?? 'target'} first.`;
    case 'INVALID_MINIMUM':
      return 'Minimum subtotal must be a valid non-negative number.';
    case 'INVALID_MAXIMUM':
      return 'Maximum subtotal must be a valid non-negative number.';
    case 'MAXIMUM_BELOW_MINIMUM':
      return 'Maximum must be greater than or equal to minimum.';
  }
}

export function usePayOnDeliveryRuleEditorState({
  visible,
  merchantId,
  editingRule,
  defaultEffect = 'allow',
  onSubmit,
}: {
  visible: boolean;
  merchantId: string;
  editingRule: PayOnDeliveryRule | null;
  defaultEffect?: PayOnDeliveryRuleEffect;
  onSubmit: (input: PayOnDeliveryRuleSubmitInput) => Promise<void>;
}) {
  const [effect, setEffect] = useState<PayOnDeliveryRuleEffect>(defaultEffect);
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
    const draft = createPayOnDeliveryRuleEditorDraft(editingRule);
    setEffect(editingRule ? draft.effect : defaultEffect);
    setTargetType(draft.targetType);
    setTargetId(draft.targetId);
    setSelectedLabel(draft.selectedLabel);
    setMinSubtotal(draft.minSubtotal);
    setMaxSubtotal(draft.maxSubtotal);
    setSearch('');
  }, [visible, editingRule, defaultEffect]);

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
    const validation = validatePayOnDeliveryRuleEditorSubmit({
      editingRule,
      targetType,
      targetId,
      effect,
      minSubtotal,
      maxSubtotal,
    });
    if (!validation.ok) {
      setError(
        formatRuleValidationError(validation.code, validation.targetType)
      );
      return;
    }

    await onSubmit(validation.input);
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
