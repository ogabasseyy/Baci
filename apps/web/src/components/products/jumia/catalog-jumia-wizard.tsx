import type { useJumiaIntegrations } from '../use-jumia-integrations';
import { PublishProductsDialog } from './publish-products-dialog';

interface CatalogJumiaWizardProps {
  merchantId: string | undefined;
  integrations: ReturnType<typeof useJumiaIntegrations>['jumiaIntegrations'];
  integrationId: string | null;
  open: boolean;
  onClose: () => void;
}

export function CatalogJumiaWizard({
  merchantId,
  integrations,
  integrationId,
  open,
  onClose,
}: CatalogJumiaWizardProps) {
  if (!open || !merchantId || !integrationId) return null;

  return (
    <PublishProductsDialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      merchantId={merchantId}
      integrationId={integrationId}
      connection={integrations.find(({ id }) => id === integrationId)}
    />
  );
}
