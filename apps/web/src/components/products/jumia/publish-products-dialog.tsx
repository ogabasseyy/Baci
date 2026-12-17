'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuthSafe } from '@/contexts/auth-context';
import { batchStagingDestinationSchema } from '@/schemas/jumia/verified-batch-handoff';
import { GamingSelectionPreview } from './gaming-selection-preview';
import { JumiaMappingDraftPanel } from './jumia-mapping-draft-panel';
import type { JumiaMappingDraft } from './jumia-mapping-draft-types';
import { PendingBatchRecovery } from './pending-batch-recovery';

interface PublishProductsDialogProps {
  integrationId: string;
  merchantId: string;
  connection?: unknown;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PublishProductsDialog({
  integrationId,
  merchantId,
  connection,
  open,
  onOpenChange,
}: PublishProductsDialogProps) {
  const actorId = useAuthSafe()?.user?.id;
  const [mappingDraft, setMappingDraft] = useState<JumiaMappingDraft | null>(
    null
  );
  const parsed = batchStagingDestinationSchema.safeParse(connection);
  const destination =
    parsed.success && parsed.data.id === integrationId ? parsed.data : null;
  const destinationKey = JSON.stringify([
    open,
    actorId,
    merchantId,
    destination,
  ]);
  const [mappingScope, setMappingScope] = useState(destinationKey);
  if (mappingScope !== destinationKey) {
    setMappingScope(destinationKey);
    setMappingDraft(null);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>Prepare a Jumia batch</DialogTitle>
          <DialogDescription>
            Review the frozen Gaming catalog and confirm the exact Nigeria shop
            before staging an intent. Staging does not send a feed to Jumia.
          </DialogDescription>
        </DialogHeader>
        {open && actorId && (
          <PendingBatchRecovery
            actorId={actorId}
            merchantId={merchantId}
            selectedDestination={destination}
          />
        )}
        {open && !destination && (
          <p role="status">
            Staging needs an active Nigeria shop with an exact business-client
            binding. This connection is not eligible; shared OAuth connections
            are not supported for staging. Check the shop in Channels.
          </p>
        )}
        {open && destination && (
          <>
            <p>
              Shop {destination.shop_id} · NG · {destination.marketplace_key}
            </p>
            <GamingSelectionPreview
              merchantId={merchantId}
              integrationId={integrationId}
              mapping={mappingScope === destinationKey ? mappingDraft : null}
              destination={destination}
            />
            <JumiaMappingDraftPanel
              key={destinationKey}
              merchantId={merchantId}
              integrationId={integrationId}
              exactBusinessClientCode={destination.marketplace_key}
              onDraftChange={setMappingDraft}
            />
          </>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
