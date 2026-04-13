import { mergePolicy } from "./policy.js";
import { buildRecommendedActions, scorePosition } from "./risk-rules.js";
import { MockOnchainClient } from "../adapters/mock-onchainos.js";

function assertWalletSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    throw new Error("A wallet snapshot object is required.");
  }

  if (!snapshot.walletAddress) {
    throw new Error("walletAddress is required.");
  }
}

function formatUsd(value) {
  return Number(value.toFixed(2));
}

function derivePortfolioRiskLevel(scoredPositions, policy) {
  const highestRisk = Math.max(...scoredPositions.map((position) => position.riskScore), 0);
  if (highestRisk >= policy.highRiskMinScore) {
    return "high";
  }
  if (highestRisk >= policy.mediumRiskMinScore) {
    return "medium";
  }
  return "low";
}

function getClient(client) {
  return client ?? new MockOnchainClient();
}

function selectExitCandidate(positions, recommendedActions, policy, symbol) {
  const eligible = positions
    .filter((position) => !position.isStable && position.symbol !== policy.targetStable)
    .filter((position) => !policy.protectedSymbols.includes(position.symbol))
    .filter((position) => !symbol || position.symbol === symbol);

  if (eligible.length === 0) {
    return null;
  }

  const recommendedSymbols = new Map(recommendedActions.map((action) => [action.symbol, action]));
  const triggered = eligible.filter((position) => recommendedSymbols.has(position.symbol));
  const pool = triggered.length > 0 ? triggered : eligible;

  return pool.sort((left, right) => {
    const leftAction = recommendedSymbols.get(left.symbol);
    const rightAction = recommendedSymbols.get(right.symbol);
    const leftRank = leftAction?.triggerLevel === "auto_exit" ? 2 : leftAction ? 1 : 0;
    const rightRank = rightAction?.triggerLevel === "auto_exit" ? 2 : rightAction ? 1 : 0;

    if (leftRank !== rightRank) {
      return rightRank - leftRank;
    }

    if (left.riskScore !== right.riskScore) {
      return right.riskScore - left.riskScore;
    }

    return right.valueUsd - left.valueUsd;
  })[0];
}

export async function analyzePortfolioRisk({ walletSnapshot, policy, client } = {}) {
  assertWalletSnapshot(walletSnapshot);
  const resolvedPolicy = mergePolicy(policy);
  const resolvedClient = getClient(client);
  const positions = await resolvedClient.resolvePositions(walletSnapshot);
  const totalValueUsd = positions.reduce((sum, position) => sum + Number(position.amount) * Number(position.priceUsd), 0);

  const scoredPositions = positions.map((position) => {
    const scored = scorePosition(position, totalValueUsd, resolvedPolicy);
    return {
      ...position,
      valueUsd: formatUsd(scored.valueUsd),
      portfolioWeight: Number(scored.portfolioWeight.toFixed(4)),
      riskScore: scored.riskScore,
      riskLevel: scored.riskLevel,
      reasons: scored.reasons
    };
  });

  const recommendedActions = buildRecommendedActions(scoredPositions, resolvedPolicy);

  return {
    walletAddress: walletSnapshot.walletAddress,
    chain: walletSnapshot.chain ?? "xlayer",
    targetStable: resolvedPolicy.targetStable,
    totalValueUsd: formatUsd(totalValueUsd),
    riskLevel: derivePortfolioRiskLevel(scoredPositions, resolvedPolicy),
    positions: scoredPositions,
    recommendedActions
  };
}

export async function planExitToStable({ walletSnapshot, policy, symbol, exitPercent, client } = {}) {
  const analysis = await analyzePortfolioRisk({ walletSnapshot, policy, client });
  const resolvedPolicy = mergePolicy(policy);
  const resolvedClient = getClient(client);
  const riskyPosition = selectExitCandidate(
    analysis.positions,
    analysis.recommendedActions,
    resolvedPolicy,
    symbol
  );

  if (!riskyPosition) {
    throw new Error("No eligible risky position was found to exit.");
  }

  const requestedPercent = exitPercent ?? resolvedPolicy.preferredExitPercent;
  const boundedPercent = Math.max(1, Math.min(requestedPercent, 100));
  const maxValueUsd = Math.min(riskyPosition.valueUsd * (boundedPercent / 100), resolvedPolicy.maxSingleTxUsd);
  const fromAmount = maxValueUsd / riskyPosition.priceUsd;
  const quote = await resolvedClient.quoteSwap({
    chain: analysis.chain,
    fromSymbol: riskyPosition.symbol,
    fromAddress: riskyPosition.address,
    fromAmount,
    fromPriceUsd: riskyPosition.priceUsd,
    fromDecimals: riskyPosition.decimal,
    toSymbol: resolvedPolicy.targetStable,
    toAddress: resolvedPolicy.targetStableAddress,
    maxSlippageBps: resolvedPolicy.maxSlippageBps,
    liquidityUsd: riskyPosition.liquidityUsd
  });

  const securityCheck = resolvedPolicy.requireSecurityCheck
    ? await resolvedClient.checkTokenSecurity({
        chain: analysis.chain,
        symbol: riskyPosition.symbol,
        securityScore: riskyPosition.securityScore,
        tokenAddress: riskyPosition.address
      })
    : { status: "skipped" };

  return {
    planId: `${riskyPosition.symbol.toLowerCase()}-${Date.now()}`,
    status: "ready_for_simulation",
    walletAddress: analysis.walletAddress,
    chain: analysis.chain,
    targetStable: resolvedPolicy.targetStable,
    fromSymbol: riskyPosition.symbol,
    fromTokenAddress: riskyPosition.address,
    fromTokenDecimals: riskyPosition.decimal,
    fromAmount: Number(fromAmount.toFixed(6)),
    fromAmountMinimal: quote.fromAmountMinimal,
    fromValueUsd: formatUsd(maxValueUsd),
    toSymbol: resolvedPolicy.targetStable,
    toTokenAddress: quote.toTokenAddress,
    toTokenDecimals: quote.toTokenDecimals,
    estimatedOut: formatUsd(quote.estimatedOut),
    estimatedPriceImpactBps: quote.priceImpactBps,
    routeSummary: quote.routeSummary,
    riskScore: riskyPosition.riskScore,
    reasons: riskyPosition.reasons,
    guards: {
      maxSlippageBps: resolvedPolicy.maxSlippageBps,
      maxSingleTxUsd: resolvedPolicy.maxSingleTxUsd,
      requireSecurityCheck: resolvedPolicy.requireSecurityCheck,
      securityStatus: securityCheck.status
    }
  };
}

export async function simulateExit({ plan, client } = {}) {
  if (!plan) {
    throw new Error("plan is required.");
  }

  const resolvedClient = getClient(client);
  return resolvedClient.simulateSwap(plan);
}

export async function executeExit({ plan, policy, client, force = false } = {}) {
  if (!plan) {
    throw new Error("plan is required.");
  }

  const resolvedPolicy = mergePolicy(policy);
  if (resolvedPolicy.mode === "recommend") {
    throw new Error("Execution is disabled while policy mode is recommend.");
  }

  if (resolvedPolicy.mode === "confirm_required" && !force) {
    throw new Error("Execution requires explicit confirmation. Re-run with force=true.");
  }

  const resolvedClient = getClient(client);
  return resolvedClient.executeSwap(plan);
}

export async function generateExitReport({ analysis, plan, simulation, execution } = {}) {
  if (!analysis || !plan) {
    throw new Error("analysis and plan are required to build a report.");
  }

  const beforeRisk = analysis.riskLevel;
  const afterRisk = beforeRisk === "high" ? "medium" : "low";

  return {
    summary: `Exited ${plan.fromSymbol} into ${plan.toSymbol} because the position hit the policy trigger at ${plan.riskScore}/100 risk.`,
    walletAddress: analysis.walletAddress,
    chain: analysis.chain,
    beforeAfter: {
      beforeRiskLevel: beforeRisk,
      afterRiskLevel: afterRisk
    },
    position: {
      fromSymbol: plan.fromSymbol,
      fromAmount: plan.fromAmount,
      toSymbol: plan.toSymbol,
      estimatedOut: plan.estimatedOut
    },
    simulation,
    execution,
    proof: execution
      ? {
          txHash: execution.txHash,
          explorerHint: `xlayer:${execution.txHash}`
        }
      : null
  };
}
