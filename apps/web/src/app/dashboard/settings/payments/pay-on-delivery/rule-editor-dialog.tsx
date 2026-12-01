'use client';

import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliverySelectorItem,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import { Loader2, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { searchPodTargets } from './pod-api';

interface PodRuleEditorDialogProps {
  open: boolean;
  merchantId?: string;
  currency: string;
  editingRule: PayOnDeliveryRule | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: {
    ruleId: string | null;
    expectedRowVersion: number;
    targetType: PayOnDeliveryTargetType;
    targetId: string | null;
    effect: PayOnDeliveryRuleEffect;
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
    active: boolean;
  }) => Promise<void>;
}

function parseAmount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num.toFixed(2);
}

export function PodRuleEditorDialog({
  open,
  merchantId,
  currency,
  editingRule,
  saving,
  onClose,
  onSubmit,
}: PodRuleEditorDialogProps) {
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

  const handleFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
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

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editingRule
              ? 'Edit Pay on Delivery rule'
              : 'Add Pay on Delivery rule'}
          </DialogTitle>
          <DialogDescription>
            Allow or deny Pay on Delivery for one device, an entire brand, a
            category (including subcategories), or all products.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pod-rule-effect">Decision</Label>
              <Select
                value={effect}
                onValueChange={(value) =>
                  setEffect(value as PayOnDeliveryRuleEffect)
                }
              >
                <SelectTrigger id="pod-rule-effect">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="allow">Allow Pay on Delivery</SelectItem>
                  <SelectItem value="deny">Deny Pay on Delivery</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pod-rule-target-type">Applies to</Label>
              <Select
                value={targetType}
                onValueChange={(value) => {
                  setTargetType(value as PayOnDeliveryTargetType);
                  setTargetId(null);
                  setSelectedLabel('');
                  setSearchQuery('');
                }}
              >
                <SelectTrigger id="pod-rule-target-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="product">One product / device</SelectItem>
                  <SelectItem value="brand">Entire brand</SelectItem>
                  <SelectItem value="category">
                    Category (+ subcategories)
                  </SelectItem>
                  <SelectItem value="all">All products</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {targetType !== 'all' && (
            <div className="space-y-2">
              <Label htmlFor="pod-target-search">
                Choose {targetType}
                {selectedLabel ? ` — Selected: ${selectedLabel}` : ''}
              </Label>
              <div className="relative">
                <Search className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  id="pod-target-search"
                  className="pl-9"
                  placeholder={`Search ${targetType}s...`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <div className="max-h-44 overflow-y-auto rounded-md border divide-y">
                {searching ? (
                  <div className="p-4 flex items-center justify-center text-xs text-muted-foreground gap-2">
                    <Loader2 className="size-3.5 animate-spin" />
                    Searching...
                  </div>
                ) : options.length === 0 ? (
                  <p className="p-3 text-xs text-muted-foreground text-center">
                    No matching active {targetType}s found.
                  </p>
                ) : (
                  options.map((option) => {
                    const isSelected = targetId === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => {
                          setTargetId(option.id);
                          setSelectedLabel(option.label);
                        }}
                        className={`w-full text-left px-3 py-2 text-sm transition-colors ${
                          isSelected
                            ? 'bg-primary/10 text-primary font-medium'
                            : 'hover:bg-muted/60'
                        }`}
                      >
                        <div className="truncate">{option.label}</div>
                        {option.subtitle && (
                          <div className="text-xs text-muted-foreground truncate">
                            {option.subtitle}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {effect === 'allow' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pod-rule-min">
                  Min subtotal ({currency}, optional)
                </Label>
                <Input
                  id="pod-rule-min"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Inherit global"
                  value={minSubtotal}
                  onChange={(e) => setMinSubtotal(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pod-rule-max">
                  Max subtotal ({currency}, optional)
                </Label>
                <Input
                  id="pod-rule-max"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Inherit global"
                  value={maxSubtotal}
                  onChange={(e) => setMaxSubtotal(e.target.value)}
                />
              </div>
            </div>
          )}

          {formError && (
            <p className="text-sm text-destructive" role="alert">
              {formError}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            >
              {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
              {editingRule ? 'Update rule' : 'Create rule'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
