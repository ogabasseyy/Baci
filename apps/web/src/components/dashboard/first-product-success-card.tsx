'use client';

import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

interface FirstProductSuccessCardProps {
  merchantId: string;
  productName: string;
  onDismiss: () => void;
}

export function FirstProductSuccessCard({
  merchantId,
  productName,
  onDismiss,
}: FirstProductSuccessCardProps) {
  return (
    <Card
      className="mb-6 border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/20"
      data-merchant-id={merchantId}
    >
      <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400"
          />
          <div>
            <p className="font-semibold text-sm">
              &ldquo;{productName}&rdquo; is now live in your catalog!
            </p>
            <p className="text-muted-foreground text-xs">
              Your store is ready to publish — use the Publish button above or
              add more products.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/dashboard/products/add">Add another product</Link>
          </Button>
          <Button onClick={onDismiss} size="sm" type="button" variant="ghost">
            Done
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
