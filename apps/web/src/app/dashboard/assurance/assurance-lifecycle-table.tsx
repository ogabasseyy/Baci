'use client';

import { AlertTriangle, ExternalLink, MessageCircle, Send } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  AssuranceEdgeFlag,
  AssuranceLifecycleRow,
  AssuranceLifecycleStage,
} from '@/services/assurance-lifecycle-types';

interface AssuranceLifecycleTableProps {
  rows: AssuranceLifecycleRow[];
  sendingKey: string | null;
  onSendReminder: (row: AssuranceLifecycleRow) => void;
}

const STAGE_LABEL: Record<AssuranceLifecycleStage, string> = {
  needs_activation: 'Needs Activation',
  in_transit: 'In Transit',
  pending_inspection: 'Pending Video Check',
  active_claims: 'Active Claim',
  expiring_soon: 'Expiring Soon',
  active_protected: 'Active Protected',
  needs_attention: 'Needs Attention',
  expired: 'Expired',
};

const FLAG_LABEL: Record<AssuranceEdgeFlag, string> = {
  refunded_with_active_policy: 'Refunded/Cancelled Order w/ Active Policy',
  stale_unactivated_14d: '14+ Days Delivered Unactivated',
  failed_activation: 'Activation Failed',
  inspection_retake_needed: 'Video Retake Needed',
  processing_stuck: 'Processing Stuck (>24h)',
};

function normalizeWhatsAppDigits(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

function canTriggerReminder(row: AssuranceLifecycleRow): boolean {
  return Boolean(
    (row.stage === 'needs_activation' && row.orderId && row.orderItemId) ||
      ((row.stage === 'pending_inspection' || row.stage === 'expiring_soon') &&
        row.policyId)
  );
}

export function AssuranceLifecycleTable({
  rows,
  sendingKey,
  onSendReminder,
}: AssuranceLifecycleTableProps) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
        No Ogabassey Assurance records match the selected filter.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">Customer</th>
            <th className="px-4 py-3 font-medium">Device & Order</th>
            <th className="px-4 py-3 font-medium">Policy & Expiry</th>
            <th className="px-4 py-3 font-medium">Stage & Video Check</th>
            <th className="px-4 py-3 font-medium">Micro-Events</th>
            <th className="px-4 py-3 font-medium text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => {
            const waDigits = normalizeWhatsAppDigits(row.customerPhone);
            const showReminderBtn = canTriggerReminder(row);
            return (
              <tr key={row.rowKey} className="align-top hover:bg-muted/20">
                <td className="px-4 py-3">
                  <p className="font-medium text-foreground">
                    {row.customerName}
                  </p>
                  {row.customerEmail && (
                    <p className="text-xs text-muted-foreground">
                      {row.customerEmail}
                    </p>
                  )}
                  {row.customerPhone && (
                    <p className="text-xs text-muted-foreground">
                      {row.customerPhone}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium text-foreground">
                    {row.deviceLabel}
                  </p>
                  {row.orderNumber && (
                    <p className="text-xs text-muted-foreground">
                      Order #{row.orderNumber}
                      {row.daysSinceDelivery !== null
                        ? ` · ${row.daysSinceDelivery}d since delivery`
                        : ''}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <p className="font-mono text-xs text-foreground">
                    {row.policyNumber || 'Not issued yet'}
                  </p>
                  {row.policyExpiryDate && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Expires {row.policyExpiryDate.slice(0, 10)}
                      {row.daysRemaining !== null
                        ? ` (${row.daysRemaining}d left)`
                        : ''}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 space-y-1.5">
                  <Badge variant="outline">{STAGE_LABEL[row.stage]}</Badge>
                  {row.inspectionStatus && (
                    <p className="text-xs text-muted-foreground">
                      Video check: {row.inspectionStatus}
                    </p>
                  )}
                  {row.claimStage && (
                    <p className="text-xs text-muted-foreground">
                      Claim: {row.claimStage}
                    </p>
                  )}
                  {row.failureReason && (
                    <p className="text-xs text-destructive">
                      {row.failureReason}
                    </p>
                  )}
                  {row.edgeFlags.map((flag) => (
                    <div
                      key={flag}
                      className="flex items-center gap-1 text-xs text-destructive"
                    >
                      <AlertTriangle className="size-3 shrink-0" />
                      <span>{FLAG_LABEL[flag]}</span>
                    </div>
                  ))}
                </td>
                <td className="px-4 py-3">
                  {row.reminders.length === 0 ? (
                    <span className="text-xs text-muted-foreground">
                      None yet
                    </span>
                  ) : (
                    <ul className="space-y-1">
                      {row.reminders.slice(0, 3).map((chip) => (
                        <li key={chip.id} className="text-xs">
                          <Badge variant="secondary" className="font-normal">
                            {chip.eventType.replace(/_/g, ' ')}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {showReminderBtn && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={sendingKey === row.rowKey}
                        onClick={() => onSendReminder(row)}
                      >
                        <Send className="mr-1.5 size-3.5" />
                        {sendingKey === row.rowKey
                          ? 'Sending...'
                          : 'Send Reminder'}
                      </Button>
                    )}
                    {waDigits && (
                      <Button asChild size="sm" variant="ghost">
                        <a
                          href={`https://wa.me/${waDigits}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`WhatsApp ${row.customerName}`}
                        >
                          <MessageCircle className="size-4" />
                        </a>
                      </Button>
                    )}
                    {row.certificateUrl && (
                      <Button asChild size="sm" variant="ghost">
                        <a
                          href={row.certificateUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Cert
                          <ExternalLink className="ml-1 size-3" />
                        </a>
                      </Button>
                    )}
                    {row.orderId && (
                      <Button asChild size="sm" variant="ghost">
                        <Link
                          href={`/dashboard/orders/${row.orderId}` as Route}
                        >
                          Order
                        </Link>
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
