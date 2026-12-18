'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type {
  AssuranceLifecycleKpis,
  AssuranceLifecycleStage,
} from '@/services/assurance-lifecycle-types';

export type AssuranceFilterKey = 'all' | AssuranceLifecycleStage;

interface AssuranceKpiCardsProps {
  kpis: AssuranceLifecycleKpis;
  activeFilter: AssuranceFilterKey;
  onSelectFilter: (filter: AssuranceFilterKey) => void;
}

const KPI_CARDS: Array<{
  key: AssuranceFilterKey;
  label: string;
  field: keyof AssuranceLifecycleKpis;
  hint: string;
}> = [
  {
    key: 'needs_activation',
    label: 'Needs Activation',
    field: 'needsActivation',
    hint: 'Paid & delivered, no policy yet',
  },
  {
    key: 'pending_inspection',
    label: 'Pending Video Check',
    field: 'pendingInspection',
    hint: 'Awaiting / retake video verification',
  },
  {
    key: 'active_claims',
    label: 'Active Claims',
    field: 'activeClaims',
    hint: 'Submitted, offer sent, or in review',
  },
  {
    key: 'expiring_soon',
    label: 'Expiring <= 30d',
    field: 'expiringSoon',
    hint: 'Active policies nearing renewal',
  },
  {
    key: 'active_protected',
    label: 'Active Policies',
    field: 'activePolicies',
    hint: 'Live protected & verified devices',
  },
];

const SECONDARY_FILTERS: Array<{ key: AssuranceFilterKey; label: string }> = [
  { key: 'all', label: 'All Records' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'needs_attention', label: 'Needs Attention' },
  { key: 'expired', label: 'Expired' },
];

export function AssuranceKpiCards({
  kpis,
  activeFilter,
  onSelectFilter,
}: AssuranceKpiCardsProps) {
  return (
    <section aria-label="Assurance lifecycle summary" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {KPI_CARDS.map((card) => {
          const isSelected = activeFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => onSelectFilter(isSelected ? 'all' : card.key)}
              aria-pressed={isSelected}
              className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
            >
              <Card
                className={
                  isSelected
                    ? 'border-primary bg-primary/5 transition-colors'
                    : 'transition-colors hover:border-primary/50'
                }
              >
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {card.label}
                  </p>
                  <p className="mt-1 text-2xl font-bold text-foreground">
                    {kpis[card.field]}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {card.hint}
                  </p>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {SECONDARY_FILTERS.map((filter) => {
          const count =
            filter.key === 'in_transit'
              ? kpis.inTransit
              : filter.key === 'needs_attention'
                ? kpis.needsAttention
                : null;
          return (
            <Button
              key={filter.key}
              type="button"
              size="sm"
              variant={activeFilter === filter.key ? 'default' : 'outline'}
              onClick={() => onSelectFilter(filter.key)}
            >
              {filter.label}
              {count !== null && count > 0 && (
                <Badge variant="secondary" className="ml-2">
                  {count}
                </Badge>
              )}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
