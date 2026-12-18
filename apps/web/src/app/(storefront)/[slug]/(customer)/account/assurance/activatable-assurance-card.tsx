'use client';

import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-types';

export function ActivatableAssuranceCard({
  item,
  onActivate,
}: {
  item: ActivatableAssuranceItemDto;
  onActivate: (item: ActivatableAssuranceItemDto) => void;
}) {
  return (
    <Card className="border-emerald-200 bg-emerald-50/40">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">{item.name}</CardTitle>
            <CardDescription>
              Order #{item.orderNumber || item.orderId.slice(0, 8)} • Coverage ₦
              {item.price.toLocaleString('en-NG')}
            </CardDescription>
          </div>
          <Badge className="bg-emerald-600">Delivered</Badge>
        </div>
      </CardHeader>
      <CardFooter className="pt-2 flex flex-wrap justify-between items-center gap-3">
        <span className="text-xs text-muted-foreground">
          {item.imei
            ? `IMEI: ${item.imei}`
            : item.serialNumber
              ? `S/N: ${item.serialNumber}`
              : 'Supply device identifier during activation'}
        </span>
        <Button onClick={() => onActivate(item)}>
          <ShieldCheck className="mr-2 size-4" />
          Activate Protection
        </Button>
      </CardFooter>
    </Card>
  );
}
