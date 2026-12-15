'use client';

import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { AssuranceActivationDialog } from '@/app/(storefront)/[slug]/(customer)/account/assurance/assurance-activation-dialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';

interface InsuranceActivatableSectionProps {
  items: ActivatableAssuranceItemDto[];
  locale: string;
  onActivated: () => void;
  heading?: string;
}

export function InsuranceActivatableSection({
  items,
  locale,
  onActivated,
  heading,
}: InsuranceActivatableSectionProps) {
  const [activatingItem, setActivatingItem] =
    useState<ActivatableAssuranceItemDto | null>(null);

  const cards = (
    <div className="grid gap-4">
      {items.map((item) => (
        <Card key={item.orderItemId}>
          <CardHeader>
            <CardTitle className="text-base">{item.name}</CardTitle>
            <CardDescription>
              Coverage Amount: ₦{item.price.toLocaleString(locale)}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {item.imei
                ? `IMEI: ${item.imei}`
                : item.serialNumber
                  ? `S/N: ${item.serialNumber}`
                  : 'Complete your device KYC & photo to activate'}
            </span>
            <Button onClick={() => setActivatingItem(item)}>
              <ShieldCheck className="mr-2 size-4" />
              Activate Protection
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );

  return (
    <>
      {heading ? (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">{heading}</h2>
          {cards}
        </div>
      ) : (
        cards
      )}
      {activatingItem ? (
        <AssuranceActivationDialog
          key={activatingItem.orderItemId}
          item={activatingItem}
          open={Boolean(activatingItem)}
          onOpenChange={(open) => {
            if (!open) setActivatingItem(null);
          }}
          onActivated={() => {
            setActivatingItem(null);
            onActivated();
          }}
        />
      ) : null}
    </>
  );
}
