'use client';

import {
  Check,
  Copy,
  ExternalLink,
  Instagram,
  MessageCircle,
  Rocket,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { buildStoreShareLinks } from '@/lib/store-share-links';

interface StoreLaunchSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  businessName?: string | null;
  customDomain?: string | null;
  slug?: string | null;
}

export function StoreLaunchSheet({
  open,
  onOpenChange,
  businessName,
  customDomain,
  slug,
}: StoreLaunchSheetProps) {
  const links = buildStoreShareLinks(slug, businessName, customDomain);
  const targetKey = open ? (links?.storeUrl ?? null) : null;
  const [prevTargetKey, setPrevTargetKey] = useState<string | null>(targetKey);
  const [copiedField, setCopiedField] = useState<'url' | 'instagram' | null>(
    null
  );

  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey);
    if (copiedField !== null) {
      setCopiedField(null);
    }
  }

  if (!links) return null;

  async function copyText(text: string, field: 'url' | 'instagram') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
    } catch {
      setCopiedField(null);
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-700 text-xs dark:text-emerald-400">
            <Rocket aria-hidden="true" className="size-3.5" />
            Store is Live
          </div>
          <DialogTitle>Share your store to get your first order</DialogTitle>
          <DialogDescription>
            {businessName?.trim() || 'Your store'} is now open to customers.
            Drop your link where your buyers already spend time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2.5">
            <span className="truncate font-mono text-xs">{links.storeUrl}</span>
            <Button
              onClick={() => copyText(links.storeUrl, 'url')}
              size="sm"
              type="button"
              variant="secondary"
            >
              {copiedField === 'url' ? (
                <>
                  <Check className="mr-1.5 size-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="mr-1.5 size-3.5" />
                  Copy link
                </>
              )}
            </Button>
          </div>

          <div className="grid gap-2">
            <Button asChild className="w-full justify-center">
              <a
                href={links.whatsappShareUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <MessageCircle className="mr-2 size-4" />
                Share to WhatsApp Status
              </a>
            </Button>

            <Button
              className="w-full justify-center"
              onClick={() => copyText(links.instagramBioText, 'instagram')}
              type="button"
              variant="outline"
            >
              {copiedField === 'instagram' ? (
                <>
                  <Check className="mr-2 size-4 text-emerald-600" />
                  Instagram bio text copied
                </>
              ) : (
                <>
                  <Instagram className="mr-2 size-4" />
                  Copy for Instagram Bio
                </>
              )}
            </Button>

            <Button asChild className="w-full justify-center" variant="ghost">
              <a
                href={links.storeUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <ExternalLink className="mr-2 size-4" />
                Visit live storefront
              </a>
            </Button>
          </div>

          <div className="flex items-center justify-between border-t pt-3">
            <Link
              className="text-muted-foreground text-xs underline-offset-4 hover:underline"
              href="/dashboard/products/add"
              onClick={() => onOpenChange(false)}
            >
              Add another product
            </Link>
            <Button
              onClick={() => onOpenChange(false)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
