'use client';

import type { OnboardingBrandColors } from '@baci/shared/onboarding-chat';
import { Globe } from 'lucide-react';
import type { RefObject } from 'react';
import { OnboardingPuckPreview } from '@/components/onboarding-puck-preview';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface MobileStorePreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  businessName: string;
  businessType: string;
  slug: string;
  logoDataUri?: string;
  brandColors: OnboardingBrandColors;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
}

export function MobileStorePreviewDialog({
  open,
  onOpenChange,
  businessName,
  businessType,
  slug,
  logoDataUri,
  brandColors,
  returnFocusRef,
}: MobileStorePreviewDialogProps) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[85dvh] max-w-lg flex-col gap-3 p-4"
        onCloseAutoFocus={(event) => {
          if (returnFocusRef?.current) {
            event.preventDefault();
            returnFocusRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Live storefront preview</DialogTitle>
          <DialogDescription className="flex items-center gap-1.5 font-mono text-xs">
            <Globe
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="truncate">
              https://{slug || 'your-store'}.{rootDomain}
            </span>
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto rounded-xl border border-border bg-muted/20 p-2">
          <OnboardingPuckPreview
            businessName={businessName || 'Your Store'}
            businessType={businessType || 'other'}
            logoDataUri={logoDataUri}
            brandColors={brandColors}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
