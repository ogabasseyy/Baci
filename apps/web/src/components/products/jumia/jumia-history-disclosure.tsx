// Only mount and load the client history panel after opening the disclosure.
'use client';

import { ChevronDown } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';

const JumiaHistoryPanel = lazy(async () => ({
  default: (await import('./jumia-history-panel')).JumiaHistoryPanel,
}));

type Props = {
  merchantId?: string | null;
  canManageIntegrations: boolean;
};

export function JumiaHistoryDisclosure({
  merchantId,
  canManageIntegrations,
}: Props) {
  if (!canManageIntegrations) return null;
  const merchant = merchantIdParamSchema.safeParse(merchantId);
  if (!merchant.success) return null;

  // A different merchant must intentionally open its own history again.
  const scope = merchant.data.toLowerCase();
  return <ScopedDisclosure key={scope} merchantId={scope} />;
}

function ScopedDisclosure({ merchantId }: { merchantId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <Card>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="group w-full justify-between px-4 text-left"
          >
            Saved Jumia submissions
            <ChevronDown
              aria-hidden="true"
              className="size-4 group-data-[state=open]:rotate-180"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="px-4 pb-4">
          {open && (
            <Suspense
              fallback={
                <p role="status" className="text-sm text-muted-foreground">
                  Loading saved Jumia submissions…
                </p>
              }
            >
              <JumiaHistoryPanel merchantId={merchantId} />
            </Suspense>
          )}
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
