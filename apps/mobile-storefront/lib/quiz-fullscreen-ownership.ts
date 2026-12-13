/** Coordinates fullscreen quiz ads before a native presentation starts. */
let rewardedFlowActive = false;
let breakdownOwner: symbol | null = null;
let interstitialFlowActive = false;

export function setQuizRewardedFlowActive(active: boolean): void {
  rewardedFlowActive = active;
}

export function isQuizRewardedFlowActive(): boolean {
  return rewardedFlowActive || breakdownOwner !== null;
}

export function claimQuizRewardedBreakdownFlow(): (() => void) | null {
  if (isQuizRewardedFlowActive() || isQuizInterstitialFlowActive()) return null;
  const owner = Symbol();
  breakdownOwner = owner;
  return () => {
    if (breakdownOwner === owner) breakdownOwner = null;
  };
}

export function setQuizInterstitialFlowActive(active: boolean): void {
  interstitialFlowActive = active;
}

export function isQuizInterstitialFlowActive(): boolean {
  return interstitialFlowActive;
}

export function resetQuizFullscreenOwnershipForTests(): void {
  rewardedFlowActive = false;
  breakdownOwner = null;
  interstitialFlowActive = false;
}
