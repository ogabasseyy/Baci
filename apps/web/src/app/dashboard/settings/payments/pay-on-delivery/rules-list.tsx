'use client';

import type {
  PayOnDeliveryRule,
  PayOnDeliverySettings,
} from '@baci/shared/contracts';
import { AlertTriangle, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react';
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
  onAllowAllProducts: () => void;
  onEditRule: (rule: PayOnDeliveryRule) => void;
  onToggleRule: (rule: PayOnDeliveryRule, nextActive: boolean) => void;
  onDeleteRule: (rule: PayOnDeliveryRule) => void;
}

const TARGET_TYPE_LABELS: Record<PayOnDeliveryRule['targetType'], string> = {
  all: 'All products',
  product: 'Product',
  brand: 'Brand',
  category: 'Category (+ subcategories)',
};

function formatBounds(rule: PayOnDeliveryRule, currency: string): string {
  if (rule.effect === 'deny') return 'Always denies POD';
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

export function PodRulesList({
  settings,
  rules,
  busy,
  onAddRule,
  onAllowAllProducts,
  onEditRule,
  onToggleRule,
  onDeleteRule,
}: PodRulesListProps) {
  const showEmptyAllowBanner =
    settings.masterEnabled && settings.activeAllowRuleCount === 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle>Catalog Eligibility Rules</CardTitle>
            <CardDescription>
              Precedence: <strong>Product</strong> → <strong>Brand</strong> →{' '}
              <strong>Deepest Category</strong> (includes subcategories) →{' '}
              <strong>All products</strong>. More-specific rules override
              broader ones; unmatched items require online payment.
            </CardDescription>
          </div>
          <Button
            type="button"
            onClick={onAddRule}
            disabled={busy}
            className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          >
            <Plus className="size-4 mr-1.5" aria-hidden="true" />
            Add rule
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {showEmptyAllowBanner && (
          <div
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-medium text-amber-950 dark:text-amber-100">
                  Pay on Delivery is turned on, but no products are eligible yet
                </p>
                <p className="text-xs text-amber-900/80 dark:text-amber-200/80 mt-0.5">
                  Add an Allow rule for specific devices, brands, or categories
                  — or allow all products store-wide.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onAllowAllProducts}
              disabled={busy}
              className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            >
              Allow all products
            </Button>
          </div>
        )}

        {rules.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center space-y-2">
            <p className="text-sm font-medium">No eligibility rules yet</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Start by allowing a brand (e.g., Tecno), a category (e.g.,
              Accessories), or a single device. Mixed carts will automatically
              group into Pay on Delivery and Online items on the Cart page.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-lg border">
            {rules.map((rule) => (
              <li
                key={rule.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant={
                        rule.effect === 'allow' ? 'default' : 'destructive'
                      }
                    >
                      {rule.effect === 'allow' ? 'Allow' : 'Deny'}
                    </Badge>
                    <Badge variant="secondary">
                      {TARGET_TYPE_LABELS[rule.targetType]}
                    </Badge>
                    <span className="font-medium text-sm truncate">
                      {rule.targetLabel || 'All products'}
                    </span>
                    {!rule.isTargetValid && (
                      <Badge
                        variant="outline"
                        className="text-amber-700 border-amber-400"
                      >
                        <ShieldAlert
                          className="size-3 mr-1"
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
                    aria-label={`Toggle rule for ${rule.targetLabel || 'All products'}`}
                    checked={rule.active}
                    disabled={busy || (!rule.active && !rule.isTargetValid)}
                    onCheckedChange={(checked) => onToggleRule(rule, checked)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit rule for ${rule.targetLabel || 'All products'}`}
                    onClick={() => onEditRule(rule)}
                    disabled={busy}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete rule for ${rule.targetLabel || 'All products'}`}
                    onClick={() => onDeleteRule(rule)}
                    disabled={busy}
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
