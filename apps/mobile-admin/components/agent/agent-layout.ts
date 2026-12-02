// Matches AdminFloatingTabBar geometry (`BAR_HORIZONTAL_MARGIN = 12`,
// `BAR_HEIGHT = 62`, `paddingBottom = bottomInset + 8`).
export const AGENT_BAR_HORIZONTAL_MARGIN = 12;
export const AGENT_BAR_HEIGHT = 46;
export const AGENT_BAR_GAP_ABOVE_TAB_PILL = 8;
export const AGENT_TAB_PILL_TOP_FROM_INSET = 62 + 8;

// Vertical clearance added to floating FABs (FeedbackLauncher, CreateOrderFab,
// Products "+") while the pilot search bar is visible above the floating pill.
export const AGENT_SEARCH_BAR_CLEARANCE = 56;

export function isMerchantAgentPilotEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ENABLE_MERCHANT_AGENT === 'true';
}

export function getAgentSearchBarClearance(): number {
  return isMerchantAgentPilotEnabled() ? AGENT_SEARCH_BAR_CLEARANCE : 0;
}
