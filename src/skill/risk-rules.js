function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function deriveRiskLevel(score, policy) {
  if (score >= policy.highRiskMinScore) {
    return "high";
  }
  if (score >= policy.mediumRiskMinScore) {
    return "medium";
  }
  return "low";
}

export function scorePosition(position, portfolioValueUsd, policy) {
  const valueUsd = Number(position.usdValue ?? Number(position.amount) * Number(position.priceUsd));
  const portfolioWeight = portfolioValueUsd > 0 ? valueUsd / portfolioValueUsd : 0;
  const reasons = [];
  let score = 0;

  if (position.isStable || position.symbol === policy.targetStable) {
    return {
      symbol: position.symbol,
      valueUsd,
      portfolioWeight,
      riskScore: 0,
      riskLevel: "low",
      reasons
    };
  }

  if (policy.protectedSymbols.includes(position.symbol)) {
    return {
      symbol: position.symbol,
      valueUsd,
      portfolioWeight,
      riskScore: 10,
      riskLevel: "low",
      reasons: ["protected reserve asset"]
    };
  }

  const concentrationWarningWeight = Math.min(
    policy.concentrationWarningWeight ?? policy.maxSingleAssetWeight,
    policy.concentrationCriticalWeight ?? policy.maxSingleAssetWeight
  );
  const concentrationCriticalWeight = Math.max(
    concentrationWarningWeight,
    policy.concentrationCriticalWeight ?? policy.maxSingleAssetWeight
  );

  if (portfolioWeight > concentrationCriticalWeight) {
    const overage = clamp(
      (portfolioWeight - concentrationCriticalWeight) / Math.max(concentrationCriticalWeight, 0.01),
      0,
      1
    );
    score += 45 + overage * 20;
    reasons.push("critical concentration");
  } else if (portfolioWeight > concentrationWarningWeight) {
    const overage = clamp(
      (portfolioWeight - concentrationWarningWeight) / Math.max(concentrationWarningWeight, 0.01),
      0,
      1
    );
    score += 25 + overage * 15;
    reasons.push("high concentration");
  }

  if (policy.volatileSymbols.includes(position.symbol) || position.userFlags?.includes("volatile")) {
    score += 22;
    reasons.push("marked volatile");
  }

  if (Number(position.securityScore) < policy.securityCriticalScore) {
    const securityPenalty =
      25 +
      clamp(
        (policy.securityCriticalScore - Number(position.securityScore)) / Math.max(policy.securityCriticalScore, 1),
        0,
        1
      ) *
        10;
    score += securityPenalty;
    reasons.push("critical security score");
  } else if (Number(position.securityScore) < policy.securityWarningScore) {
    const securityPenalty =
      10 +
      clamp(
        (policy.securityWarningScore - Number(position.securityScore)) / Math.max(policy.securityWarningScore, 1),
        0,
        1
      ) *
        15;
    score += securityPenalty;
    reasons.push("low security score");
  }

  if (Number(position.liquidityUsd) < policy.criticalLiquidityUsdThreshold) {
    const liquidityPenalty =
      22 +
      clamp(
        (policy.criticalLiquidityUsdThreshold - Number(position.liquidityUsd)) /
          Math.max(policy.criticalLiquidityUsdThreshold, 1),
        0,
        1
      ) *
        10;
    score += liquidityPenalty;
    reasons.push("very thin liquidity");
  } else if (Number(position.liquidityUsd) < policy.lowLiquidityUsdThreshold) {
    const liquidityPenalty =
      8 +
      clamp(
        (policy.lowLiquidityUsdThreshold - Number(position.liquidityUsd)) /
          Math.max(policy.lowLiquidityUsdThreshold, 1),
        0,
        1
      ) *
        12;
    score += liquidityPenalty;
    reasons.push("thin liquidity");
  }

  if (policy.blockedSymbols.includes(position.symbol)) {
    score = Math.max(score, 95);
    reasons.push("blocked by policy");
  }

  const riskScore = Math.round(clamp(score, 0, 100));

  return {
    symbol: position.symbol,
    valueUsd,
    portfolioWeight,
    riskScore,
    riskLevel: deriveRiskLevel(riskScore, policy),
    reasons
  };
}

export function buildRecommendedActions(scoredPositions, policy) {
  const recommended = scoredPositions
    .filter(
      (position) =>
        !policy.protectedSymbols.includes(position.symbol) &&
        (position.riskScore >= policy.recommendMinRiskScore ||
          policy.blockedSymbols.includes(position.symbol) ||
          position.reasons.includes("critical concentration"))
    )
    .map((position) => {
      const targetWeight = Math.max((policy.maxSingleAssetWeight ?? 0.4) * 0.75, 0.15);
      const desiredValueUsd =
        position.portfolioWeight > targetWeight
          ? position.valueUsd * (1 - targetWeight / Math.max(position.portfolioWeight, 0.0001))
          : position.valueUsd * (policy.preferredExitPercent / 100);
      const amountUsd = Number(Math.max(desiredValueUsd, policy.minRecommendedActionUsd).toFixed(2));

      return {
        action: "exit_to_stable",
        symbol: position.symbol,
        amountUsd,
        targetStable: policy.targetStable,
        triggerLevel: position.riskScore >= policy.autoExitMinRiskScore ? "auto_exit" : "review",
        autoExecutable: policy.allowAutoExit && position.riskScore >= policy.autoExitMinRiskScore,
        reasons: position.reasons
      };
    });

  return recommended;
}
