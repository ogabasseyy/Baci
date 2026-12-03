'use client';

import { CardContent } from '@/components/ui/card';
import type { DomainVerificationRecord } from '@/schemas/cloudflare-saas';

interface DomainCardDnsRecordsProps {
  records: DomainVerificationRecord[];
}

export function DomainCardDnsRecords({ records }: DomainCardDnsRecordsProps) {
  if (records.length === 0) {
    return null;
  }

  return (
    <CardContent className="pt-0">
      <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-xs">
        <p className="font-medium text-foreground">
          Required DNS records to complete verification:
        </p>
        {records.map((record) => (
          <div
            key={`${record.type}-${record.name}-${record.value}`}
            className="grid gap-1 rounded border bg-background p-2 font-mono"
          >
            <div>
              <span className="font-semibold">{record.type}</span>{' '}
              <span className="break-all">{record.name}</span>
            </div>
            <div className="break-all text-muted-foreground">
              {record.value}
            </div>
          </div>
        ))}
      </div>
    </CardContent>
  );
}
