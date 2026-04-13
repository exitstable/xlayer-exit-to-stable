export const DEFAULT_STRATEGY_ID = "balanced";

const STRATEGY_PRESETS = {
  conservative: {
    id: "conservative",
    label: "Conservative",
    description: "Catch risk earlier, use smaller exits, and keep manual review on by default.",
    whenToUse: "Use this when you want earlier warnings and smaller de-risking moves.",
    policyDefaults: {
      targetStable: "USDC",
      preferredExitPercent: 35,
      maxSingleAssetWeight: 0.18,
      recommendMinRiskScore: 55,
      autoExitMinRiskScore: 75,
      requireSecurityCheck: true,
      allowAutoExit: false,
      protectGasReserve: true
    }
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    description: "Balanced defaults for most wallets: medium sensitivity and partial exits.",
    whenToUse: "Use this when you want a sensible default for demos and day-to-day monitoring.",
    policyDefaults: {
      targetStable: "USDC",
      preferredExitPercent: 50,
      maxSingleAssetWeight: 0.25,
      recommendMinRiskScore: 65,
      autoExitMinRiskScore: 80,
      requireSecurityCheck: true,
      allowAutoExit: false,
      protectGasReserve: true
    }
  },
  aggressive: {
    id: "aggressive",
    label: "Aggressive",
    description: "React only to stronger risk signals, but cut more size when triggered.",
    whenToUse: "Use this when you want fewer alerts but larger exits once the policy triggers.",
    policyDefaults: {
      targetStable: "USDC",
      preferredExitPercent: 70,
      maxSingleAssetWeight: 0.35,
      recommendMinRiskScore: 75,
      autoExitMinRiskScore: 88,
      requireSecurityCheck: true,
      allowAutoExit: true,
      protectGasReserve: true
    }
  },
  custom: {
    id: "custom",
    label: "Custom",
    description: "Start from balanced defaults, then tune the policy manually before scanning.",
    whenToUse: "Use this when you want to customize exit size, stablecoin target, or monitoring mode.",
    policyDefaults: {
      targetStable: "USDC",
      preferredExitPercent: 50,
      maxSingleAssetWeight: 0.25,
      recommendMinRiskScore: 65,
      autoExitMinRiskScore: 80,
      requireSecurityCheck: true,
      allowAutoExit: false,
      protectGasReserve: true
    }
  }
};

const STRATEGY_PATTERNS = [
  {
    id: "conservative",
    patterns: [/\bconservative\b/i, /保守/, /低风险/]
  },
  {
    id: "balanced",
    patterns: [/\bbalanced\b/i, /平衡/, /\bdefault\b/i, /默认/]
  },
  {
    id: "aggressive",
    patterns: [/\baggressive\b/i, /激进/, /高风险/]
  },
  {
    id: "custom",
    patterns: [/\bcustom\b/i, /自定义/, /自己调/]
  }
];

export function getStrategyPreset(strategyId = DEFAULT_STRATEGY_ID) {
  return STRATEGY_PRESETS[strategyId] ?? STRATEGY_PRESETS[DEFAULT_STRATEGY_ID];
}

export function listStrategyPresets() {
  return Object.values(STRATEGY_PRESETS).map((preset) => ({
    id: preset.id,
    label: preset.label,
    description: preset.description,
    when_to_use: preset.whenToUse,
    default_policy: {
      target_stable: preset.policyDefaults.targetStable,
      exit_percent: preset.policyDefaults.preferredExitPercent,
      max_single_asset_weight: preset.policyDefaults.maxSingleAssetWeight,
      recommend_min_risk_score: preset.policyDefaults.recommendMinRiskScore,
      auto_exit_min_risk_score: preset.policyDefaults.autoExitMinRiskScore,
      require_security_check: preset.policyDefaults.requireSecurityCheck,
      auto_monitoring: preset.policyDefaults.allowAutoExit,
      protect_gas_reserve: preset.policyDefaults.protectGasReserve
    }
  }));
}

export function createStrategyState(strategyId = DEFAULT_STRATEGY_ID) {
  const preset = getStrategyPreset(strategyId);

  return {
    preset_id: preset.id,
    preset_label: preset.label,
    preset_summary: preset.description,
    policy_draft: {
      ...preset.policyDefaults
    }
  };
}

export function matchStrategyPreset(message = "") {
  const text = String(message);
  const matched = STRATEGY_PATTERNS.find(({ patterns }) => patterns.some((pattern) => pattern.test(text)));
  if (!matched) {
    return null;
  }
  return getStrategyPreset(matched.id);
}
