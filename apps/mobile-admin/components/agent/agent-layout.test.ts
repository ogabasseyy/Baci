import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentStore } from '@/stores/agent-store';
import {
  AGENT_SEARCH_BAR_CLEARANCE,
  getAgentSearchBarClearance,
  isMerchantAgentPilotEnabled,
} from './agent-layout';

describe('agent-layout', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    useAgentStore.setState({ eligibleMerchantId: null });
  });

  it('returns 0 clearance when pilot flag is disabled or merchant is ineligible', () => {
    vi.stubEnv('EXPO_PUBLIC_ENABLE_MERCHANT_AGENT', 'false');
    useAgentStore.setState({ eligibleMerchantId: 'm-1' });
    expect(isMerchantAgentPilotEnabled()).toBe(false);
    expect(getAgentSearchBarClearance()).toBe(0);

    vi.stubEnv('EXPO_PUBLIC_ENABLE_MERCHANT_AGENT', 'true');
    useAgentStore.setState({ eligibleMerchantId: null });
    expect(getAgentSearchBarClearance()).toBe(0);
  });

  it('returns AGENT_SEARCH_BAR_CLEARANCE when pilot is enabled and merchant is eligible', () => {
    vi.stubEnv('EXPO_PUBLIC_ENABLE_MERCHANT_AGENT', 'true');
    useAgentStore.setState({ eligibleMerchantId: 'm-1' });
    expect(isMerchantAgentPilotEnabled()).toBe(true);
    expect(getAgentSearchBarClearance()).toBe(AGENT_SEARCH_BAR_CLEARANCE);
  });
});
