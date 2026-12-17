'use client';

import { useEffect, useRef, useState } from 'react';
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
import { GamingSelectionPreview } from './gaming-selection-preview';
import { JumiaMappingDraftPanel } from './jumia-mapping-draft-panel';
import type { JumiaMappingDraft } from './jumia-mapping-draft-types';
import { PendingBatchRecovery } from './pending-batch-recovery';

interface PublishProductsDialogProps {
  integrationId: string;
  merchantId: string;
  countryCode?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PublishProductsDialog({
  integrationId,
  merchantId,
  countryCode = 'NG',
  open,
  onOpenChange,
}: PublishProductsDialogProps) {
  const actorId = useAuthSafe()?.user?.id;
  const [mappingDraft, setMappingDraft] = useState<JumiaMappingDraft | null>(
    null
  );
  const destinationKey = JSON.stringify([
    merchantId,
    integrationId,
    countryCode,
  ]);
  const previousDestinationKey = useRef(destinationKey);
  useEffect(() => {
    if (previousDestinationKey.current !== destinationKey)
      setMappingDraft(null);
    previousDestinationKey.current = destinationKey;
  }, [destinationKey]);
  useEffect(() => {
    if (!open) setMappingDraft(null);
  }, [open]);
  const currentMapping =
    open &&
    countryCode === 'NG' &&
    previousDestinationKey.current === destinationKey
      ? mappingDraft
      : null;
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
          <PendingBatchRecovery actorId={actorId} merchantId={merchantId} />
        )}
        <GamingSelectionPreview
          merchantId={merchantId}
          integrationId={integrationId}
          mapping={currentMapping}
        />
        {open && countryCode === 'NG' && (
          <JumiaMappingDraftPanel
            key={destinationKey}
            merchantId={merchantId}
            integrationId={integrationId}
            onDraftChange={setMappingDraft}
          />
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
