import { OKX_DEV_PORTAL_URL, hasOkxCredentials } from "../env.js";

function assertUrl(name, value) {
  if (!value) {
    throw new Error(`${name} is required for HttpOnchainClient.`);
  }
}

async function postJson(url, payload, apiKey) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} calling ${url}`);
  }

  return response.json();
}

export class HttpOnchainClient {
  constructor(config = {}) {
    this.config = {
      balanceUrl: config.balanceUrl ?? process.env.ONCHAINOS_BALANCE_URL,
      securityUrl: config.securityUrl ?? process.env.ONCHAINOS_SECURITY_URL,
      quoteUrl: config.quoteUrl ?? process.env.ONCHAINOS_QUOTE_URL,
      simulationUrl: config.simulationUrl ?? process.env.ONCHAINOS_SIMULATION_URL,
      executionUrl: config.executionUrl ?? process.env.ONCHAINOS_EXECUTION_URL,
      apiKey: config.apiKey ?? process.env.OKX_API_KEY,
      secretKey: config.secretKey ?? process.env.OKX_SECRET_KEY,
      passphrase: config.passphrase ?? process.env.OKX_PASSPHRASE
    };
  }

  async getCredentialContext() {
    return {
      credentialsRequired: true,
      credentialsConfigured: hasOkxCredentials(),
      portalUrl: OKX_DEV_PORTAL_URL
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
    if (walletSnapshot.positions?.length) {
      return walletSnapshot.positions;
    }

    assertUrl("ONCHAINOS_BALANCE_URL", this.config.balanceUrl);
    const payload = await postJson(
      this.config.balanceUrl,
      {
        walletAddress: walletSnapshot.walletAddress,
        chain: walletSnapshot.chain ?? "xlayer"
      },
      this.config.apiKey
    );

    return payload.positions ?? [];
  }

  async checkTokenSecurity({ chain, symbol, securityScore }) {
    if (!this.config.securityUrl) {
      return Number(securityScore) < 55 ? { status: "warning" } : { status: "passed" };
    }

    const payload = await postJson(
      this.config.securityUrl,
      {
        chain,
        symbol
      },
      this.config.apiKey
    );

    return {
      status: payload.status ?? "passed"
    };
  }

  async quoteSwap({ chain, fromSymbol, fromAmount, fromPriceUsd, toSymbol, maxSlippageBps }) {
    assertUrl("ONCHAINOS_QUOTE_URL", this.config.quoteUrl);
    const payload = await postJson(
      this.config.quoteUrl,
      {
        chain,
        fromSymbol,
        fromAmount,
        fromPriceUsd,
        toSymbol,
        maxSlippageBps
      },
      this.config.apiKey
    );

    return {
      routeSummary: payload.routeSummary ?? `${fromSymbol} -> ${toSymbol}`,
      estimatedOut: Number(payload.estimatedOut),
      priceImpactBps: Number(payload.priceImpactBps ?? 0)
    };
  }

  async simulateSwap(plan) {
    assertUrl("ONCHAINOS_SIMULATION_URL", this.config.simulationUrl);
    const payload = await postJson(this.config.simulationUrl, plan, this.config.apiKey);

    return {
      planId: plan.planId,
      simulationStatus: payload.simulationStatus ?? "success",
      estimatedGas: payload.estimatedGas ?? "unknown",
      estimatedOut: Number(payload.estimatedOut ?? plan.estimatedOut),
      warnings: payload.warnings ?? [],
      safeToExecute: Boolean(payload.safeToExecute ?? true)
    };
  }

  async executeSwap(plan) {
    assertUrl("ONCHAINOS_EXECUTION_URL", this.config.executionUrl);
    const payload = await postJson(this.config.executionUrl, plan, this.config.apiKey);

    return {
      planId: plan.planId,
      status: payload.status ?? "submitted",
      txHash: payload.txHash,
      fromSymbol: plan.fromSymbol,
      fromAmount: plan.fromAmount,
      toSymbol: plan.toSymbol,
      actualOut: Number(payload.actualOut ?? plan.estimatedOut),
      timestamp: payload.timestamp ?? new Date().toISOString()
    };
  }
}
