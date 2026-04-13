import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { OKX_DEV_PORTAL_URL, hasOkxCredentials } from "../env.js";

const execFileAsync = promisify(execFile);

const CHAIN_TO_CHAIN_ID = {
  xlayer: "196"
};

const STABLE_SYMBOLS = new Set(["USDC", "USDT", "USD₮0", "XLAYER_USDT", "USDC.E"]);

function normalizeChain(chain) {
  return (chain ?? "xlayer").toLowerCase();
}

function getChainId(chain) {
  return CHAIN_TO_CHAIN_ID[normalizeChain(chain)] ?? String(chain);
}

function isHexAddress(value) {
  return /^0x[a-fA-F0-9]{40}$/.test(value ?? "");
}

function normalizeSymbol(symbol) {
  if (symbol === "USD₮0") {
    return "USDT";
  }
  return symbol;
}

function toMinimalUnits(amount, decimals) {
  const [wholePart, fractionPart = ""] = String(amount).split(".");
  const paddedFraction = `${fractionPart}${"0".repeat(decimals)}`.slice(0, decimals);
  const normalized = `${wholePart}${paddedFraction}`.replace(/^0+(?=\d)/, "");
  return normalized || "0";
}

function fromMinimalUnits(amount, decimals) {
  const raw = String(amount);
  if (decimals === 0) {
    return Number(raw);
  }

  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return Number(fraction ? `${whole}.${fraction}` : whole);
}

function parseOnchainOutput(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return {};
  }

  return JSON.parse(trimmed);
}

function ensureOk(result, commandDescription) {
  if (result?.ok === false) {
    throw new Error(result.error || `${commandDescription} failed.`);
  }

  return result?.data ?? result;
}

function deriveSecurityProfile(scan = {}) {
  let score = 100;
  const reasons = [];

  const penalties = [
    ["isRiskToken", 45, "risk token"],
    ["isHoneypot", 40, "honeypot"],
    ["isFakeLiquidity", 20, "fake liquidity"],
    ["isLowLiquidity", 15, "low liquidity"],
    ["isMintable", 10, "mintable supply"],
    ["isCounterfeit", 35, "counterfeit token"],
    ["isRubbishAirdrop", 25, "rubbish airdrop"],
    ["isAirdropScam", 25, "airdrop scam"],
    ["isPump", 12, "pump pattern"],
    ["isDumping", 12, "dumping signal"],
    ["isLiquidityRemoval", 18, "liquidity removal risk"],
    ["isHasFrozenAuth", 18, "freeze authority present"],
    ["isHasAssetEditAuth", 10, "asset edit authority present"],
    ["isVeryHighLpHolderProp", 10, "lp concentration risk"],
    ["isVeryLowLpBurn", 10, "low lp burn"]
  ];

  for (const [field, penalty, label] of penalties) {
    if (scan[field]) {
      score -= penalty;
      reasons.push(label);
    }
  }

  const status = score < 55 ? "warning" : "passed";
  return {
    status,
    score: Math.max(0, Math.min(100, score)),
    reasons
  };
}

export class OnchainCliClient {
  constructor(config = {}) {
    this.config = {
      binary: config.binary ?? "onchainos"
    };
    this.addressCache = new Map();
    this.tokenCache = new Map();
  }

  async getCredentialContext() {
    return {
      credentialsRequired: true,
      credentialsConfigured: hasOkxCredentials(),
      portalUrl: OKX_DEV_PORTAL_URL
    };
  }

  async run(args) {
    try {
      const { stdout } = await execFileAsync(this.config.binary, args, {
        cwd: process.cwd(),
        env: process.env,
        windowsHide: true,
        maxBuffer: 5 * 1024 * 1024
      });

      return parseOnchainOutput(stdout);
    } catch (error) {
      const stdout = error.stdout?.toString?.() ?? "";
      if (stdout.trim()) {
        return parseOnchainOutput(stdout);
      }

      throw new Error(error.stderr?.toString?.().trim() || error.message);
    }
  }

  async getActiveWalletAddress(chain = "xlayer") {
    const normalizedChain = normalizeChain(chain);
    if (this.addressCache.has(normalizedChain)) {
      return this.addressCache.get(normalizedChain);
    }

    const data = ensureOk(await this.run(["wallet", "addresses"]), "wallet addresses");
    const addresses = data?.[normalizedChain] ?? [];
    const address = addresses[0]?.address;
    if (!address) {
      throw new Error(`No active ${normalizedChain} address found in Agentic Wallet.`);
    }

    this.addressCache.set(normalizedChain, address);
    return address;
  }

  async getWalletContext({ walletSnapshot } = {}) {
    const chain = normalizeChain(walletSnapshot?.chain);

    try {
      ensureOk(await this.run(["wallet", "status"]), "wallet status");
      const walletAddress = await this.getActiveWalletAddress(chain);
      return {
        walletConnected: true,
        walletAddress,
        chain
      };
    } catch (error) {
      return {
        walletConnected: false,
        walletAddress: walletSnapshot?.walletAddress ?? null,
        chain,
        error: error.message
      };
    }
  }

  async resolveToken(query, chain = "xlayer") {
    const normalizedChain = normalizeChain(chain);
    const cacheKey = `${normalizedChain}:${query.toLowerCase()}`;
    if (this.tokenCache.has(cacheKey)) {
      return this.tokenCache.get(cacheKey);
    }

    const data = ensureOk(
      await this.run(["token", "search", "--query", query, "--chain", normalizedChain]),
      "token search"
    );
    const candidates = Array.isArray(data) ? data : [];
    const exact =
      candidates.find((candidate) => candidate.tokenContractAddress?.toLowerCase() === query.toLowerCase()) ??
      candidates.find((candidate) => candidate.tokenSymbol?.toLowerCase() === query.toLowerCase()) ??
      candidates[0];

    if (!exact) {
      throw new Error(`Unable to resolve token ${query} on ${normalizedChain}.`);
    }

    this.tokenCache.set(cacheKey, exact);
    return exact;
  }

  async resolvePositions(walletSnapshot) {
    const chain = normalizeChain(walletSnapshot.chain);
    const chainId = getChainId(chain);
    const activeAddress = await this.getActiveWalletAddress(chain);
    const requestedAddress = walletSnapshot.walletAddress ?? activeAddress;

    if (walletSnapshot.positions?.length && !walletSnapshot.forceRefresh) {
      return walletSnapshot.positions;
    }

    if (requestedAddress.toLowerCase() !== activeAddress.toLowerCase()) {
      throw new Error("Live CLI mode currently supports the active Agentic Wallet address only.");
    }

    let tokenAssets = [];
    try {
      const chainBalanceData = ensureOk(
        await this.run(["wallet", "balance", "--chain", chainId]),
        "wallet balance"
      );
      tokenAssets = chainBalanceData?.details?.[0]?.tokenAssets ?? [];
    } catch (error) {
      const balanceData = ensureOk(await this.run(["wallet", "balance", "--all"]), "wallet balance");
      tokenAssets = Object.values(balanceData?.details ?? {})
        .flatMap((accountBucket) => accountBucket?.data ?? [])
        .flatMap((entry) => entry?.tokenAssets ?? [])
        .filter((asset) => String(asset.chainIndex) === String(chainId));
    }
    const securityMap = await this.scanHeldTokens(tokenAssets, chain);

    const positions = [];
    for (const asset of tokenAssets) {
      const tokenMeta = asset.tokenAddress
        ? await this.resolveToken(asset.tokenAddress, chain)
        : {
            tokenContractAddress: "",
            tokenSymbol: asset.symbol,
            tokenName: asset.tokenName,
            decimal: asset.decimal,
            liquidity: "1000000000"
          };
      const security = securityMap.get(asset.tokenAddress.toLowerCase()) ?? {
        status: "passed",
        score: 100,
        reasons: []
      };
      const symbol = normalizeSymbol(asset.symbol);
      positions.push({
        symbol,
        address: asset.tokenAddress,
        amount: Number(asset.balance),
        rawBalance: asset.rawBalance,
        priceUsd: Number(asset.tokenPrice ?? tokenMeta.price ?? 0),
        liquidityUsd: Number(tokenMeta.liquidity ?? 100000),
        securityScore: security.score,
        isStable: STABLE_SYMBOLS.has(symbol),
        userFlags: security.reasons.includes("risk token") ? ["volatile"] : [],
        securityFlags: security.reasons,
        decimal: Number(asset.decimal ?? tokenMeta.decimal ?? 18),
        usdValue: Number(asset.usdValue ?? 0),
        tokenName: asset.tokenName
      });
    }

    return positions;
  }

  async scanHeldTokens(tokenAssets, chain = "xlayer") {
    const addresses = tokenAssets
      .map((asset) => asset.tokenAddress)
      .filter(Boolean)
      .map((tokenAddress) => `${getChainId(chain)}:${tokenAddress}`);

    if (addresses.length === 0) {
      return new Map();
    }

    const data = ensureOk(
      await this.run(["security", "token-scan", "--tokens", addresses.join(",")]),
      "security token-scan"
    );

    const map = new Map();
    for (const item of data ?? []) {
      map.set(item.tokenAddress.toLowerCase(), deriveSecurityProfile(item));
    }

    return map;
  }

  async checkTokenSecurity({ chain = "xlayer", tokenAddress, securityScore }) {
    if (!tokenAddress) {
      return Number(securityScore) < 55 ? { status: "warning", score: securityScore, reasons: [] } : { status: "passed", score: securityScore, reasons: [] };
    }

    const data = ensureOk(
      await this.run([
        "security",
        "token-scan",
        "--tokens",
        `${getChainId(chain)}:${tokenAddress}`
      ]),
      "security token-scan"
    );
    const first = Array.isArray(data) ? data[0] : null;
    return deriveSecurityProfile(first ?? {});
  }

  async quoteSwap({
    chain = "xlayer",
    fromAddress,
    fromAmount,
    fromDecimals,
    toAddress,
    toSymbol
  }) {
    const resolvedTo = toAddress ? await this.resolveToken(toAddress, chain) : await this.resolveToken(toSymbol, chain);
    const amountMinimal = toMinimalUnits(fromAmount, Number(fromDecimals ?? resolvedTo.decimal ?? 18));
    const data = ensureOk(
      await this.run([
        "swap",
        "quote",
        "--from",
        fromAddress,
        "--to",
        resolvedTo.tokenContractAddress,
        "--amount",
        amountMinimal,
        "--chain",
        normalizeChain(chain)
      ]),
      "swap quote"
    );

    const quote = Array.isArray(data) ? data[0] : data;
    const toDecimals = Number(quote?.toToken?.decimal ?? resolvedTo.decimal ?? 18);

    return {
      routeSummary: (quote?.dexRouterList ?? [])
        .map((route) => route.dexProtocol?.dexName)
        .filter(Boolean)
        .join(" -> "),
      estimatedOut: fromMinimalUnits(quote?.toTokenAmount ?? "0", toDecimals),
      priceImpactBps: Math.round(Math.abs(Number(quote?.priceImpactPercent ?? "0")) * 100),
      toTokenAddress: quote?.toToken?.tokenContractAddress ?? resolvedTo.tokenContractAddress,
      toTokenSymbol: quote?.toToken?.tokenSymbol ?? resolvedTo.tokenSymbol,
      toTokenDecimals: toDecimals,
      fromAmountMinimal: amountMinimal,
      rawQuote: quote
    };
  }

  async buildSwapBundle(plan) {
    const chain = normalizeChain(plan.chain);
    const data = ensureOk(
      await this.run([
        "swap",
        "swap",
        "--from",
        plan.fromTokenAddress,
        "--to",
        plan.toTokenAddress,
        "--amount",
        plan.fromAmountMinimal,
        "--chain",
        chain,
        "--wallet",
        plan.walletAddress
      ]),
      "swap swap"
    );

    return Array.isArray(data) ? data[0] : data;
  }

  async buildApproval(plan) {
    const chain = normalizeChain(plan.chain);
    const data = ensureOk(
      await this.run([
        "swap",
        "approve",
        "--token",
        plan.fromTokenAddress,
        "--amount",
        plan.fromAmountMinimal,
        "--chain",
        chain
      ]),
      "swap approve"
    );

    return Array.isArray(data) ? data[0] : data;
  }

  async simulateSwap(plan) {
    const bundle = await this.buildSwapBundle(plan);
    const tx = bundle.tx;
    const chain = normalizeChain(plan.chain);

    const [txScanData, simulationData] = await Promise.all([
      ensureOk(
        await this.run([
          "security",
          "tx-scan",
          "--from",
          tx.from,
          "--to",
          tx.to,
          "--chain",
          chain,
          "--data",
          tx.data,
          "--gas",
          tx.gas
        ]),
        "security tx-scan"
      ),
      ensureOk(
        await this.run([
          "gateway",
          "simulate",
          "--from",
          tx.from,
          "--to",
          tx.to,
          "--chain",
          chain,
          "--data",
          tx.data
        ]),
        "gateway simulate"
      )
    ]);

    const txScan = Array.isArray(txScanData) ? txScanData[0] : txScanData;
    const revertReason =
      simulationData?.simulator?.revertReason ??
      txScan?.simulator?.revertReason ??
      txScan?.failReason ??
      null;
    const requiresApproval =
      typeof revertReason === "string" &&
      revertReason.toLowerCase().includes("insufficient allowance");
    const warnings = [
      ...(txScan?.risks ?? []),
      ...(simulationData?.warnings ?? []),
      ...(revertReason && !requiresApproval ? [revertReason] : []),
      ...(requiresApproval ? ["approval required before swap"] : [])
    ];

    let approval = null;
    if (requiresApproval) {
      approval = await this.buildApproval(plan);
    }

    return {
      planId: plan.planId,
      simulationStatus: revertReason && !requiresApproval ? "failed" : "success",
      estimatedGas: tx.gas ?? bundle.routerResult?.estimateGasFee ?? "unknown",
      estimatedOut: plan.estimatedOut,
      warnings,
      safeToExecute: !revertReason || requiresApproval,
      requiresApproval,
      approval,
      tx,
      txScan,
      gatewaySimulation: simulationData
    };
  }

  async executeSwap(plan) {
    const chainId = getChainId(plan.chain);
    const swapBundle = await this.buildSwapBundle(plan);
    const swapTx = swapBundle.tx;
    let approvalResult = null;

    if (plan.fromTokenAddress && isHexAddress(plan.fromTokenAddress)) {
      const approval = await this.buildApproval(plan);
      approvalResult = ensureOk(
        await this.run([
          "wallet",
          "contract-call",
          "--to",
          plan.fromTokenAddress,
          "--chain",
          chainId,
          "--input-data",
          approval.data,
          "--gas-limit",
          approval.gasLimit,
          "--from",
          plan.walletAddress
        ]),
        "wallet contract-call approve"
      );
    }

    const executionData = ensureOk(
      await this.run([
        "wallet",
        "contract-call",
        "--to",
        swapTx.to,
        "--chain",
        chainId,
        "--input-data",
        swapTx.data,
        "--gas-limit",
        swapTx.gas,
        "--from",
        plan.walletAddress
      ]),
      "wallet contract-call swap"
    );

    const txHash =
      executionData?.txHash ??
      executionData?.transactionHash ??
      executionData?.orderId ??
      executionData?.hash ??
      null;

    return {
      planId: plan.planId,
      status: txHash ? "submitted" : "submitted_unknown",
      txHash,
      fromSymbol: plan.fromSymbol,
      fromAmount: plan.fromAmount,
      toSymbol: plan.toSymbol,
      actualOut: plan.estimatedOut,
      timestamp: new Date().toISOString(),
      approvalResult,
      executionData
    };
  }
}
