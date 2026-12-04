'use client';

import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useMerchant } from '@/hooks/use-merchant-client';
import { PodLocationsCard } from './locations-card';
import { PodQuickCatalogCard } from './quick-catalog-card';
import { PodRuleEditorDialog } from './rule-editor-dialog';
import { PodRulesList } from './rules-list';
import { PodSettingsForm } from './settings-form';
import { usePodPageState } from './use-pod-page-state';

export default function PayOnDeliverySettingsPage() {
  const { merchant, loading: merchantLoading } = useMerchant();
  const {
    state,
    loading,
    loadError,
    busy,
    editorOpen,
    editingRule,
    editorDefaultEffect,
    loadState,
    openEditor,
    closeEditor,
    handleSaveSettings,
    handleAllowAllProducts,
    handleToggleBrandAllow,
    handleUpsertRule,
    handleDeleteRule,
  } = usePodPageState(merchant?.id);

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-20">
      <div className="space-y-1">
        <Link
          href="/dashboard/settings/payments"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Payment Settings
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Pay on Delivery</h1>
        <p className="text-sm text-muted-foreground">
          Turn Pay on Delivery on, tap the brands or areas you want, and
          you&apos;re done.
        </p>
      </div>

      {merchantLoading || loading ? (
        <Card>
          <CardContent className="py-12 flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span>Loading Pay on Delivery settings...</span>
          </CardContent>
        </Card>
      ) : loadError || !state ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-destructive">
              {loadError || 'Unable to load Pay on Delivery settings.'}
            </p>
            {merchant?.id && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadState(merchant.id)}
              >
                <RefreshCw className="size-4 mr-2" />
                Retry
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <PodSettingsForm
            state={state}
            saving={busy}
            onToggleMaster={(enabled) =>
              handleSaveSettings({
                enabled,
                toastTitle: enabled
                  ? 'Pay on Delivery turned on'
                  : 'Pay on Delivery turned off',
              })
            }
            onSaveLimits={(limits) =>
              handleSaveSettings({
                ...limits,
                toastTitle: 'Order limits saved',
              })
            }
          />
          <PodQuickCatalogCard
            merchantId={merchant?.id}
            state={state}
            busy={busy}
            onAllowAllProducts={() => void handleAllowAllProducts()}
            onSwitchToSelectedOnly={(allowAllRule) =>
              void handleDeleteRule(
                allowAllRule,
                'Switched to selected products only'
              )
            }
            onToggleBrandAllow={(brand, existingRule) =>
              void handleToggleBrandAllow(brand, existingRule)
            }
            onAddException={() => openEditor(null, 'deny')}
            onOpenRuleEditor={() => openEditor(null, 'allow')}
          />
          <PodLocationsCard
            locationMode={state.settings.locationMode}
            locations={state.locations}
            shippingZones={state.shippingZones}
            merchantCountryCode={state.merchantCountryCode}
            settingsVersion={state.settings.settingsVersion}
            saving={busy}
            onSaveLocations={handleSaveSettings}
          />
          <PodRulesList
            settings={state.settings}
            rules={state.rules}
            busy={busy}
            onAddRule={() => openEditor(null, 'deny')}
            onEditRule={(rule) => openEditor(rule)}
            onToggleRule={(rule, active) =>
              void handleUpsertRule({
                ruleId: rule.id,
                expectedRowVersion: rule.rowVersion,
                targetType: rule.targetType,
                targetId: rule.targetId,
                effect: rule.effect,
                minimumProductSubtotal: rule.minimumProductSubtotal,
                maximumProductSubtotal: rule.maximumProductSubtotal,
                active,
              })
            }
            onDeleteRule={(rule) => void handleDeleteRule(rule)}
          />
          <PodRuleEditorDialog
            open={editorOpen}
            merchantId={merchant?.id}
            currency={state.settings.currency}
            editingRule={editingRule}
            defaultEffect={editorDefaultEffect}
            saving={busy}
            onClose={closeEditor}
            onSubmit={handleUpsertRule}
          />
        </>
      )}
    </div>
  );
}
