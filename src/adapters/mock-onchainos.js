function createPseudoHash(planId) {
  const seed = `${planId}-${Date.now()}`.replace(/[^a-zA-Z0-9]/g, "");
  return `0x${seed.toLowerCase().padEnd(64, "0").slice(0, 64)}`;
}

export class MockOnchainClient {
  async getCredentialContext() {
    return {
      credentialsRequired: false,
      credentialsConfigured: true,
      portalUrl: null
    };
  }

  async getWalletContext({ walletSnapshot } = {}) {
    return {
      walletConnected: Boolean(walletSnapshot?.walletAddress),
      walletAddress: walletSnapshot?.walletAddress ?? null,
      chain: walletSnapshot?.chain ?? "xlayer"
    };
  }

  async resolvePositions(walletSnapshot) {
    return walletSnapshot.positions;
  }

  async checkTokenSecurity({ securityScore }) {
    if (Number(securityScore) < 55) {
      return { status: "warning" };
    }
    return { status: "passed" };
  }

  async quoteSwap({ fromSymbol, fromAmount, fromPriceUsd, toSymbol, liquidityUsd }) {
    const liquidityFactor = Number(liquidityUsd) < 50000 ? 0.985 : 0.9925;
    const grossUsdValue = Number(fromAmount) * Number(fromPriceUsd);
    const estimatedOut = grossUsdValue * liquidityFactor;
    const priceImpactBps = Number(liquidityUsd) < 50000 ? 85 : 42;

    return {
      routeSummary: `${fromSymbol} -> ${toSymbol}`,
      estimatedOut,
      priceImpactBps
    };
  }

  async simulateSwap(plan) {
    return {
      planId: plan.planId,
      simulationStatus: "success",
      estimatedGas: "0.0002 OKB",
      estimatedOut: Number((plan.estimatedOut * 0.998).toFixed(2)),
      warnings: plan.guards.securityStatus === "warning" ? ["security score is below the preferred threshold"] : [],
      safeToExecute: true
    };
  }

  async executeSwap(plan) {
    return {
      planId: plan.planId,
      status: "confirmed",
      txHash: createPseudoHash(plan.planId),
      fromSymbol: plan.fromSymbol,
      fromAmount: plan.fromAmount,
      toSymbol: plan.toSymbol,
      actualOut: Number((plan.estimatedOut * 0.997).toFixed(2)),
      timestamp: new Date().toISOString()
    };
  }
}
