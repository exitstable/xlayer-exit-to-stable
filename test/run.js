import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  analyzePortfolioRisk,
  planExitToStable,
  simulateExit,
  executeExit,
  generateExitReport,
  handleSkillTurn,
  MockOnchainClient
} from "../src/index.js";

async function loadJson(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
}

class ConversationClient extends MockOnchainClient {
  constructor({
    walletConnected = true,
    walletAddress = "0xabc1230000000000000000000000000000000000",
    chain = "xlayer",
    credentialsRequired = false,
    credentialsConfigured = true,
    portalUrl = "https://web3.okx.com/zh-hans/onchainos/dev-portal",
    simulateResult = null,
    executeResult = null
  } = {}) {
    super();
    this.walletContext = {
      walletConnected,
      walletAddress,
      chain
    };
    this.credentialContext = {
      credentialsRequired,
      credentialsConfigured,
      portalUrl
    };
    this.simulateResult = simulateResult;
    this.executeResult = executeResult;
    this.executeCalls = 0;
  }

  async getWalletContext() {
    return this.walletContext;
  }

  async getCredentialContext() {
    return this.credentialContext;
  }

  async simulateSwap(plan) {
    if (this.simulateResult) {
      return {
        planId: plan.planId,
        ...this.simulateResult
      };
    }
    return super.simulateSwap(plan);
  }

  async executeSwap(plan) {
    this.executeCalls += 1;
    if (this.executeResult) {
      return {
        planId: plan.planId,
        fromSymbol: plan.fromSymbol,
        fromAmount: plan.fromAmount,
        toSymbol: plan.toSymbol,
        actualOut: plan.estimatedOut,
        timestamp: new Date().toISOString(),
        ...this.executeResult
      };
    }
    return super.executeSwap(plan);
  }
}

async function run() {
  const walletSnapshot = await loadJson("../examples/sample-wallet.json");
  const policy = await loadJson("../examples/sample-policy.json");

  const analysis = await analyzePortfolioRisk({ walletSnapshot, policy });
  assert.equal(analysis.riskLevel, "high");
  assert.equal(analysis.recommendedActions.length, 1);
  assert.equal(analysis.recommendedActions[0].symbol, "TOKENA");

  const plan = await planExitToStable({ walletSnapshot, policy });
  assert.equal(plan.toSymbol, "USDC");
  assert.equal(plan.fromSymbol, "TOKENA");
  assert.equal(plan.guards.securityStatus, "warning");
  assert.ok(plan.estimatedOut < plan.fromValueUsd);

  const simulation = await simulateExit({ plan });
  assert.equal(simulation.simulationStatus, "success");
  assert.equal(simulation.safeToExecute, true);

  const execution = await executeExit({ plan, policy, force: true });
  assert.equal(execution.status, "confirmed");
  assert.match(execution.txHash, /^0x[a-z0-9]{64}$/);

  const report = await generateExitReport({ analysis, plan, simulation, execution });
  assert.match(report.summary, /Exited TOKENA into USDC/);

  const loginRequired = await handleSkillTurn({
    message: "check my wallet",
    walletSnapshot,
    policy,
    client: new ConversationClient({ walletConnected: false, walletAddress: null })
  });
  assert.equal(loginRequired.status, "LOGIN_REQUIRED");
  assert.equal(loginRequired.session.wallet_connected, false);
  assert.ok(Array.isArray(loginRequired.assistant.capabilities));

  const credentialsRequired = await handleSkillTurn({
    message: "check my wallet",
    walletSnapshot,
    policy,
    client: new ConversationClient({
      walletAddress: walletSnapshot.walletAddress,
      credentialsRequired: true,
      credentialsConfigured: false
    })
  });
  assert.equal(credentialsRequired.status, "CREDENTIALS_REQUIRED");
  assert.match(credentialsRequired.assistant.next_prompt, /dev-portal/i);

  const welcome = await handleSkillTurn({
    message: "what can you do",
    walletSnapshot,
    policy,
    client: new ConversationClient({
      walletAddress: walletSnapshot.walletAddress,
      credentialsRequired: false,
      credentialsConfigured: true
    })
  });
  assert.equal(welcome.status, "NO_ACTION_REQUIRED");
  assert.equal(welcome.action.kind, "strategy_selection");
  assert.ok(Array.isArray(welcome.assistant.example_prompts));

  const strategyRequired = await handleSkillTurn({
    message: "check my wallet",
    walletSnapshot,
    policy,
    client: new ConversationClient({ walletAddress: walletSnapshot.walletAddress })
  });
  assert.equal(strategyRequired.status, "STRATEGY_REQUIRED");
  assert.equal(strategyRequired.action.kind, "strategy_selection");

  const tuningRequired = await handleSkillTurn({
    message: "use balanced strategy",
    walletSnapshot,
    policy,
    session: strategyRequired.session,
    client: new ConversationClient({ walletAddress: walletSnapshot.walletAddress })
  });
  assert.equal(tuningRequired.status, "POLICY_TUNING_REQUIRED");
  assert.equal(tuningRequired.action.policy_preview.exit_percent, 50);
  assert.equal(tuningRequired.session.strategy_state.preset_id, "balanced");

  const tunedDraft = await handleSkillTurn({
    message: "set exit percent to 40% and use USDT and turn on auto monitoring",
    walletSnapshot,
    policy,
    session: tuningRequired.session,
    client: new ConversationClient({ walletAddress: walletSnapshot.walletAddress })
  });
  assert.equal(tunedDraft.status, "POLICY_TUNING_REQUIRED");
  assert.equal(tunedDraft.action.policy_preview.exit_percent, 40);
  assert.equal(tunedDraft.action.policy_preview.target_stable, "USDT");
  assert.equal(tunedDraft.action.policy_preview.auto_monitoring, true);

  const noActionWallet = {
    walletAddress: "0xdef4560000000000000000000000000000000000",
    chain: "xlayer",
    positions: [
      {
        symbol: "USDC",
        address: "0xusdc",
        amount: 100,
        priceUsd: 1,
        liquidityUsd: 1000000,
        securityScore: 95,
        isStable: true,
        userFlags: []
      }
    ]
  };
  const noAction = await handleSkillTurn({
    message: "scan now",
    walletSnapshot: noActionWallet,
    policy,
    session: tuningRequired.session,
    client: new ConversationClient({ walletAddress: noActionWallet.walletAddress })
  });
  assert.equal(noAction.status, "NO_ACTION_REQUIRED");
  assert.equal(noAction.session.strategy_state.preset_id, "balanced");

  const actionClient = new ConversationClient({ walletAddress: walletSnapshot.walletAddress });
  const riskyStrategy = await handleSkillTurn({
    message: "use balanced strategy",
    walletSnapshot,
    policy,
    session: strategyRequired.session,
    client: actionClient
  });
  const actionRequired = await handleSkillTurn({
    message: "scan now",
    walletSnapshot,
    policy,
    session: riskyStrategy.session,
    client: actionClient
  });
  assert.equal(actionRequired.status, "ACTION_REQUIRED");
  assert.equal(actionRequired.session.pending_action.symbol, "TOKENA");
  assert.equal(actionClient.executeCalls, 0);

  const retunedFromAction = await handleSkillTurn({
    message: "set exit percent to 30%",
    walletSnapshot,
    policy,
    session: actionRequired.session,
    client: actionClient
  });
  assert.equal(retunedFromAction.status, "POLICY_TUNING_REQUIRED");
  assert.equal(retunedFromAction.action.policy_preview.exit_percent, 30);

  const rescannedAction = await handleSkillTurn({
    message: "scan now",
    walletSnapshot,
    policy,
    session: retunedFromAction.session,
    client: actionClient
  });
  assert.equal(rescannedAction.status, "ACTION_REQUIRED");
  assert.equal(rescannedAction.action.exit_percent, 30);

  const confirmed = await handleSkillTurn({
    message: "confirm",
    walletSnapshot,
    policy,
    session: rescannedAction.session,
    client: actionClient
  });
  assert.equal(confirmed.status, "EXECUTION_COMPLETE");
  assert.match(confirmed.receipt.tx_hash, /^0x[a-z0-9]{64}$/);
  assert.equal(actionClient.executeCalls, 1);

  const cancelClient = new ConversationClient({ walletAddress: walletSnapshot.walletAddress });
  const cancelStrategy = await handleSkillTurn({
    message: "use balanced strategy",
    walletSnapshot,
    policy,
    session: strategyRequired.session,
    client: cancelClient
  });
  const pendingForCancel = await handleSkillTurn({
    message: "scan now",
    walletSnapshot,
    policy,
    session: cancelStrategy.session,
    client: cancelClient
  });
  const canceled = await handleSkillTurn({
    message: "cancel",
    walletSnapshot,
    policy,
    session: pendingForCancel.session,
    client: cancelClient
  });
  assert.equal(canceled.status, "NO_ACTION_REQUIRED");
  assert.equal(cancelClient.executeCalls, 0);

  const ambiguous = await handleSkillTurn({
    message: "execute",
    walletSnapshot,
    policy,
    session: {
      strategy_state: cancelStrategy.session.strategy_state,
      pending_actions: [
        {
          action_id: "act_tokena",
          plan_id: "plan_tokena",
          symbol: "TOKENA",
          target_stable: "USDC",
          analysis,
          plan,
          simulation
        },
        {
          action_id: "act_tokenb",
          plan_id: "plan_tokenb",
          symbol: "TOKENB",
          target_stable: "USDC",
          analysis,
          plan: {
            ...plan,
            planId: "plan_tokenb",
            fromSymbol: "TOKENB"
          },
          simulation
        }
      ]
    },
    client: new ConversationClient({ walletAddress: walletSnapshot.walletAddress })
  });
  assert.equal(ambiguous.status, "ACTION_REQUIRED");
  assert.match(ambiguous.assistant.summary, /need to know which proposed exit/i);

  const blockedStrategy = await handleSkillTurn({
    message: "use balanced strategy",
    walletSnapshot,
    policy,
    session: strategyRequired.session,
    client: new ConversationClient({
      walletAddress: walletSnapshot.walletAddress,
      simulateResult: {
        simulationStatus: "failed",
        estimatedGas: "0.0002 OKB",
        estimatedOut: 10,
        warnings: ["slippage too high"],
        safeToExecute: false
      }
    })
  });
  const blocked = await handleSkillTurn({
    message: "scan now",
    walletSnapshot,
    policy,
    session: blockedStrategy.session,
    client: new ConversationClient({
      walletAddress: walletSnapshot.walletAddress,
      simulateResult: {
        simulationStatus: "failed",
        estimatedGas: "0.0002 OKB",
        estimatedOut: 10,
        warnings: ["slippage too high"],
        safeToExecute: false
      }
    })
  });
  assert.equal(blocked.status, "EXECUTION_BLOCKED");

  process.stdout.write("All checks passed.\n");
}

run().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
