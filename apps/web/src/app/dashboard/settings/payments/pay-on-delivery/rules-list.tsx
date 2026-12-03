'use client';

import type {
  PayOnDeliveryRule,
  PayOnDeliverySettings,
} from '@baci/shared/contracts';
import { ChevronDown, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';

interface PodRulesListProps {
  settings: PayOnDeliverySettings;
  rules: PayOnDeliveryRule[];
  busy: boolean;
  onAddRule: () => void;
  onEditRule: (rule: PayOnDeliveryRule) => void;
  onToggleRule: (rule: PayOnDeliveryRule, nextActive: boolean) => void;
  onDeleteRule: (rule: PayOnDeliveryRule) => void;
}

const TARGET_TYPE_LABELS: Record<PayOnDeliveryRule['targetType'], string> = {
  all: 'All products',
  product: 'Product',
  brand: 'Brand',
  category: 'Category',
};

const PRESSABLE_CLASS =
  'transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

function formatBounds(rule: PayOnDeliveryRule, currency: string): string {
  if (rule.effect === 'deny') return 'Excluded from Pay on Delivery';
  if (rule.minimumProductSubtotal && rule.maximumProductSubtotal) {
    return `${currency} ${Number(rule.minimumProductSubtotal).toLocaleString()} – ${Number(rule.maximumProductSubtotal).toLocaleString()}`;
  }
  if (rule.minimumProductSubtotal) {
    return `Min ${currency} ${Number(rule.minimumProductSubtotal).toLocaleString()}`;
  }
  if (rule.maximumProductSubtotal) {
    return `Max ${currency} ${Number(rule.maximumProductSubtotal).toLocaleString()}`;
  }
  return 'Uses store limits';
}

function hasAdvancedRules(rules: PayOnDeliveryRule[]): boolean {
  return rules.some(
    (rule) =>
      rule.effect === 'deny' ||
      rule.targetType === 'product' ||
      rule.targetType === 'category' ||
      Boolean(rule.minimumProductSubtotal || rule.maximumProductSubtotal) ||
      !rule.isTargetValid
  );
}

export function PodRulesList({
  settings,
  rules,
  busy,
  onAddRule,
  onEditRule,
  onToggleRule,
  onDeleteRule,
}: PodRulesListProps) {
  const [expanded, setExpanded] = useState(
    () => rules.length > 0 && hasAdvancedRules(rules)
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="flex items-center gap-2 text-left group"
          >
            <ChevronDown
              className={`size-4 text-muted-foreground shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
                expanded ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
            <div>
              <CardTitle className="text-base">
                Rules &amp; exceptions ({rules.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Specific product rules override brand and category rules.
              </CardDescription>
            </div>
          </button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAddRule}
            disabled={busy}
            className={`shrink-0 self-start sm:self-auto ${PRESSABLE_CLASS}`}
          >
            <Plus className="size-3.5 mr-1.5" aria-hidden="true" />
            Add rule
          </Button>
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="space-y-3 pt-1">
          {rules.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-1">
              <p className="text-sm font-medium">No rules yet</p>
              <p className="text-xs text-muted-foreground">
                Pick a brand above or click &ldquo;Add rule&rdquo; to set
                category, product, or exclusion rules.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rules.map((rule) => {
                const displayLabel =
                  rule.targetType === 'all'
                    ? 'All products'
                    : rule.targetLabel || 'Unknown target';
                return (
                  <li
                    key={rule.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={
                            rule.effect === 'allow'
                              ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'border-destructive/35 bg-destructive/15 text-destructive'
                          }
                        >
                          {rule.effect === 'allow' ? 'Allow' : 'Exclude'}
                        </Badge>
                        {rule.targetType !== 'all' && (
                          <Badge variant="secondary">
                            {TARGET_TYPE_LABELS[rule.targetType]}
                          </Badge>
                        )}
                        <span className="font-medium text-sm truncate">
                          {displayLabel}
                        </span>
                        {!rule.isTargetValid && (
                          <Badge
                            variant="outline"
                            className="border-amber-400 text-amber-700 dark:text-amber-300 gap-1"
                          >
                            <ShieldAlert
                              className="size-3"
                              aria-hidden="true"
                            />
                            Target inactive
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatBounds(rule, settings.currency)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Switch
                        aria-label={`Toggle rule for ${displayLabel}`}
                        checked={rule.active}
                        disabled={busy || (!rule.active && !rule.isTargetValid)}
                        onCheckedChange={(checked) =>
                          onToggleRule(rule, checked)
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        aria-label={`Edit rule for ${displayLabel}`}
                        onClick={() => onEditRule(rule)}
                        className={PRESSABLE_CLASS}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        aria-label={`Delete rule for ${displayLabel}`}
                        onClick={() => onDeleteRule(rule)}
                        className={`text-destructive hover:text-destructive ${PRESSABLE_CLASS}`}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      )}
    </Card>
  );
}
