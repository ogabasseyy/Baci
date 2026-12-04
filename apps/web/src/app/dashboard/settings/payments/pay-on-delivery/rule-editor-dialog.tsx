'use client';

import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import { Loader2, Search } from 'lucide-react';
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
import {
  type PodRuleEditorSubmitInput,
  usePodRuleEditorState,
} from './use-rule-editor-state';

interface PodRuleEditorDialogProps {
  open: boolean;
  merchantId?: string;
  currency: string;
  editingRule: PayOnDeliveryRule | null;
  defaultEffect?: PayOnDeliveryRuleEffect;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: PodRuleEditorSubmitInput) => Promise<void>;
}

export function PodRuleEditorDialog({
  open,
  merchantId,
  currency,
  editingRule,
  defaultEffect = 'allow',
  saving,
  onClose,
  onSubmit,
}: PodRuleEditorDialogProps) {
  const editor = usePodRuleEditorState({
    open,
    merchantId,
    editingRule,
    defaultEffect,
    onSubmit,
  });

  const handleFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await editor.submitForm();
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
                value={editor.effect}
                onValueChange={(value) =>
                  editor.setEffect(value as PayOnDeliveryRuleEffect)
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
                value={editor.targetType}
                onValueChange={(value) =>
                  editor.selectTargetType(value as PayOnDeliveryTargetType)
                }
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

          {editor.targetType !== 'all' && (
            <div className="space-y-2">
              <Label htmlFor="pod-target-search">
                Choose {editor.targetType}
                {editor.selectedLabel
                  ? ` — Selected: ${editor.selectedLabel}`
                  : ''}
              </Label>
              <div className="relative">
                <Search className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  id="pod-target-search"
                  className="pl-9"
                  placeholder={`Search ${editor.targetType}s...`}
                  value={editor.searchQuery}
                  onChange={(e) => editor.setSearchQuery(e.target.value)}
                />
              </div>
              <div className="max-h-44 overflow-y-auto rounded-md border divide-y">
                {editor.searching ? (
                  <div className="p-4 flex items-center justify-center text-xs text-muted-foreground gap-2">
                    <Loader2 className="size-3.5 animate-spin" />
                    Searching...
                  </div>
                ) : editor.options.length === 0 ? (
                  <p className="p-3 text-xs text-muted-foreground text-center">
                    No matching active {editor.targetType}s found.
                  </p>
                ) : (
                  editor.options.map((option) => {
                    const isSelected = editor.targetId === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => editor.selectTarget(option)}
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

          {editor.effect === 'allow' && (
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
                  value={editor.minSubtotal}
                  onChange={(e) => editor.setMinSubtotal(e.target.value)}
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
                  value={editor.maxSubtotal}
                  onChange={(e) => editor.setMaxSubtotal(e.target.value)}
                />
              </div>
            </div>
          )}

          {editor.formError && (
            <p className="text-sm text-destructive" role="alert">
              {editor.formError}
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
