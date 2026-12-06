import type {
  ApprovalProposalOutput,
  ExecuteApprovalResponse,
} from '@baci/shared/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  Text,
  View,
} from 'react-native';
import {
  invalidateMerchantAgentOrderQueries,
  invalidateMerchantAgentProductQueries,
} from '@/hooks/agent/invalidate-agent-queries';
import { useTheme } from '@/hooks/useTheme';
import { apiClient, NetworkError } from '@/lib/api-client';
import { agentCardStyles as styles } from './agent-card-styles';

interface ActionConfirmCardProps {
  proposal: ApprovalProposalOutput;
  merchantId: string;
  onRefreshProposal: (prompt: string) => void;
}

export function ActionConfirmCard({
  proposal,
  merchantId,
  onRefreshProposal,
}: ActionConfirmCardProps) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  // Deterministic per-approval UUID key guarantees retries reuse the same key across remounts.
  const idempotencyKey = proposal.approvalId;

  const [phase, setPhase] = useState<
    | 'pending'
    | 'submitting'
    | 'executed'
    | 'rejected'
    | 'stale'
    | 'delivery_uncertain'
    | 'manual_share_only'
    | 'error'
  >('pending');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(null);

  const accentColor =
    proposal.severity === 'destructive'
      ? colors.error
      : proposal.severity === 'warning'
        ? colors.warning
        : colors.primary;

  const handleApprove = async () => {
    if (phase === 'submitting' || phase === 'executed') return;
    setPhase('submitting');
    setStatusMessage(null);

    try {
      const response = await apiClient<ExecuteApprovalResponse>(
        `/api/merchant/agent/approvals/${proposal.approvalId}/execute`,
        {
          method: 'POST',
          headers: { 'x-merchant-id': merchantId },
          body: JSON.stringify({ idempotencyKey }),
        }
      );

      if (response.whatsappShareUrl) {
        setWhatsappUrl(response.whatsappShareUrl);
      }

      if (response.outcome === 'executed' || response.outcome === 'replayed') {
        setPhase('executed');
        setStatusMessage(
          response.outcome === 'replayed'
            ? 'Already applied cleanly.'
            : 'Confirmed and applied.'
        );
        if (proposal.toolName === 'adjustProductStockOrPrice') {
          invalidateMerchantAgentProductQueries(queryClient, proposal.targetId);
        } else {
          invalidateMerchantAgentOrderQueries(queryClient, proposal.targetId);
        }
        return;
      }

      if (response.outcome === 'delivery_uncertain') {
        setPhase('delivery_uncertain');
        setStatusMessage(
          response.message ||
            'Email delivery is uncertain. Do not resend automatically; share via WhatsApp if needed.'
        );
        return;
      }

      if (response.outcome === 'stale' || response.outcome === 'expired') {
        setPhase('stale');
        setStatusMessage(
          response.message || 'Record changed or approval expired.'
        );
        return;
      }

      setPhase('error');
      setStatusMessage(response.message || 'Could not apply this change.');
    } catch (err) {
      if (err instanceof NetworkError) {
        const body =
          err.data && typeof err.data === 'object'
            ? (err.data as Partial<ExecuteApprovalResponse>)
            : null;
        if (
          body?.errorCode === 'WHATSAPP_MANUAL_SHARE_ONLY' &&
          typeof body.whatsappShareUrl === 'string'
        ) {
          setWhatsappUrl(body.whatsappShareUrl);
          setPhase('manual_share_only');
          setStatusMessage(
            body.message ||
              'No customer email on file. Share the payment link via WhatsApp below.'
          );
          return;
        }
        if (err.statusCode === 409 || err.statusCode === 410) {
          setPhase('stale');
          setStatusMessage(err.message);
          return;
        }
      }
      setPhase('error');
      setStatusMessage(
        err instanceof Error
          ? err.message
          : 'Network error. You can safely retry.'
      );
    }
  };

  const handleReject = async () => {
    if (phase === 'submitting' || phase === 'executed') return;
    setPhase('submitting');
    try {
      await apiClient(
        `/api/merchant/agent/approvals/${proposal.approvalId}/reject`,
        {
          method: 'POST',
          headers: { 'x-merchant-id': merchantId },
          body: JSON.stringify({}),
        }
      );
      setPhase('rejected');
      setStatusMessage('Cancelled — no changes were made.');
    } catch (err) {
      setPhase('error');
      setStatusMessage(
        err instanceof Error
          ? err.message
          : 'Could not cancel approval. Tap Cancel to retry.'
      );
    }
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: accentColor },
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>
        {proposal.title}
      </Text>
      <Text style={[styles.summary, { color: colors.textSecondary }]}>
        {proposal.summary}
      </Text>

      <View
        style={[
          styles.diffBox,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        {proposal.diff.map((field) => (
          <View key={field.label} style={styles.diffRow}>
            <Text style={[styles.diffLabel, { color: colors.textSecondary }]}>
              {field.label}
            </Text>
            <Text style={[styles.diffValues, { color: colors.text }]}>
              {field.before} → {field.after}
            </Text>
          </View>
        ))}
      </View>

      {(proposal.warnings ?? []).map((warning) => (
        <Text key={warning} style={[styles.warning, { color: colors.warning }]}>
          {warning}
        </Text>
      ))}

      {statusMessage && (
        <Text
          style={[
            styles.statusText,
            {
              color:
                phase === 'executed'
                  ? colors.success
                  : phase === 'stale' ||
                      phase === 'delivery_uncertain' ||
                      phase === 'manual_share_only'
                    ? colors.warning
                    : phase === 'error'
                      ? colors.error
                      : colors.textSecondary,
            },
          ]}
        >
          {statusMessage}
        </Text>
      )}

      {(phase === 'pending' || phase === 'error') && (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void handleApprove()}
            style={[styles.primaryBtn, { backgroundColor: accentColor }]}
          >
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              {phase === 'error' ? 'Retry Approve' : 'Approve & Apply'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void handleReject()}
            style={[styles.secondaryBtn, { backgroundColor: colors.inputBg }]}
          >
            <Text style={[styles.secondaryText, { color: colors.text }]}>
              Cancel
            </Text>
          </Pressable>
        </View>
      )}

      {phase === 'submitting' && (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={accentColor} size="small" />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Applying verified change...
          </Text>
        </View>
      )}

      {phase === 'stale' && (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            onRefreshProposal(
              `Refresh ${proposal.targetLabel} (${proposal.targetId}) and propose again`
            )
          }
          style={[
            styles.secondaryBtn,
            { backgroundColor: colors.primaryLight },
          ]}
        >
          <Text style={[styles.secondaryText, { color: colors.primary }]}>
            Refresh & Re-Propose
          </Text>
        </Pressable>
      )}

      {whatsappUrl &&
        (phase === 'executed' ||
          phase === 'delivery_uncertain' ||
          phase === 'manual_share_only') && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void Linking.openURL(whatsappUrl)}
            style={[
              styles.secondaryBtn,
              { backgroundColor: colors.successLight },
            ]}
          >
            <Text style={[styles.secondaryText, { color: colors.success }]}>
              Share Payment Link on WhatsApp
            </Text>
          </Pressable>
        )}
    </View>
  );
}
