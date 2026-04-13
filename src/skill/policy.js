export const DEFAULT_POLICY = {
  targetStable: "USDC",
  mode: "confirm_required",
  maxSingleAssetWeight: 0.4,
  concentrationWarningWeight: 0.25,
  concentrationCriticalWeight: 0.4,
  maxSingleTxUsd: 500,
  maxDailyExitUsd: 1000,
  maxSlippageBps: 100,
  requireSecurityCheck: true,
  minStableBalanceUsd: 50,
  mediumRiskMinScore: 45,
  highRiskMinScore: 75,
  recommendMinRiskScore: 75,
  autoExitMinRiskScore: 85,
  preferredExitPercent: 50,
  lowLiquidityUsdThreshold: 50000,
  criticalLiquidityUsdThreshold: 10000,
  securityWarningScore: 70,
  securityCriticalScore: 45,
  minRecommendedActionUsd: 0.05,
  volatileSymbols: [],
  blockedSymbols: [],
  protectedSymbols: [],
  allowAutoExit: false
};

export function mergePolicy(policy = {}) {
  return {
    ...DEFAULT_POLICY,
    ...policy,
    volatileSymbols: [...(DEFAULT_POLICY.volatileSymbols ?? []), ...(policy.volatileSymbols ?? [])],
    blockedSymbols: [...(DEFAULT_POLICY.blockedSymbols ?? []), ...(policy.blockedSymbols ?? [])],
    protectedSymbols: [...(DEFAULT_POLICY.protectedSymbols ?? []), ...(policy.protectedSymbols ?? [])]
  };
}
