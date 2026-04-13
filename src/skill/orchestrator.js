import {
  analyzePortfolioRisk,
  executeExit,
  generateExitReport,
  planExitToStable,
  simulateExit
} from "./engine.js";
import { mergePolicy } from "./policy.js";
import {
  createStrategyState as createDefaultStrategyState,
  listStrategyPresets,
  matchStrategyPreset
} from "./strategy-presets.js";
import { MockOnchainClient } from "../adapters/mock-onchainos.js";
import { HttpOnchainClient } from "../adapters/http-onchainos.js";
import { OnchainCliClient } from "../adapters/onchain-cli.js";

const VERSION = "1.1";
const MESSAGE_TYPE = "portfolio_risk_exit";

const AFFIRMATIVE_PATTERNS = [
  /\bconfirm\b/i,
  /\bgo ahead\b/i,
  /\bexecute\b/i,
  /\bproceed\b/i,
  /\bsell it\b/i,
  /\bswap to usdc\b/i,
  /\bdo it\b/i,
  /\byes\b/i,
  /确认/,
  /执行/,
  /卖掉/,
  /卖出/,
  /继续/
];

const NEGATIVE_PATTERNS = [
  /\bcancel\b/i,
  /\bskip\b/i,
  /\bdon't sell\b/i,
  /\bdo not sell\b/i,
  /\bnot now\b/i,
  /\bno thanks\b/i,
  /\breject\b/i,
  /\bstop\b/i,
  /取消/,
  /先不/,
  /不要卖/,
  /停止/
];

const ACTION_VERBS = ["sell", "swap", "exit", "convert", "de-risk", "derisk", "卖", "换成", "退出"];

const SCAN_PATTERNS = [
  /\bscan now\b/i,
  /\bcheck now\b/i,
  /\banalyze now\b/i,
  /\breview now\b/i,
  /\bcheck my wallet\b/i,
  /\bscan my wallet\b/i,
  /\buse defaults\b/i,
  /\blooks good\b/i,
  /\bcontinue\b/i,
  /\bproceed\b/i,
  /\bnext step\b/i,
  /开始扫描/,
  /现在扫描/,
  /检查钱包/,
  /扫描钱包/,
  /按这个扫描/,
  /用默认/,
  /就这样/,
  /下一步/
];

const HELP_PATTERNS = [
  /^\s*$/i,
  /\bhelp\b/i,
  /\bwhat can you do\b/i,
  /\bcapabilities\b/i,
  /\bhow do i use (this|the skill)\b/i,
  /\bwhat strategies\b/i,
  /你能做什么/,
  /怎么用/,
  /帮助/,
  /介绍一下/,
  /开始/,
  /有哪些策略/
];

function createClient(provider) {
  if (provider === "http") {
    return new HttpOnchainClient();
  }
  if (provider === "cli") {
    return new OnchainCliClient();
  }
  return new MockOnchainClient();
}

function normalizeText(message = "") {
  return String(message).trim().toLowerCase();
}

function hasActionVerb(message = "") {
  const text = normalizeText(message);
  return ACTION_VERBS.some((verb) => text.includes(verb));
}

function isAffirmativeMessage(message = "") {
  const text = normalizeText(message);
  return AFFIRMATIVE_PATTERNS.some((pattern) => pattern.test(text));
}

function isNegativeMessage(message = "") {
  const text = normalizeText(message);
  return NEGATIVE_PATTERNS.some((pattern) => pattern.test(text));
}

function isHelpMessage(message = "") {
  return HELP_PATTERNS.some((pattern) => pattern.test(String(message)));
}

function isScanMessage(message = "") {
  return SCAN_PATTERNS.some((pattern) => pattern.test(String(message)));
}

function omitSessionRuntime(session = {}) {
  const {
    wallet_connected: _walletConnected,
    wallet_address: _walletAddress,
    chain: _chain,
    pending_action_id: _pendingActionId,
    pending_plan_id: _pendingPlanId,
    pending_action: _pendingAction,
    pending_actions: _pendingActions,
    ...rest
  } = session;
  return rest;
}

function createEnvelope({
  status,
  session,
  assistant,
  analysis = null,
  action = null,
  receipt = null,
  error = null
}) {
  return {
    version: VERSION,
    status,
    message_type: MESSAGE_TYPE,
    session,
    assistant,
    analysis,
    action,
    receipt,
    error
  };
}

function buildCapabilityHints(walletConnected) {
  return {
    capabilities: [
      "Guide the user through strategy selection before scanning the wallet.",
      "Let the user tune exit size, target stablecoin, monitoring mode, and gas reserve protection.",
      "Analyze an X Layer wallet and identify risky positions.",
      "Explain why a token is risky using concentration, volatility, security, and liquidity checks.",
      "Prepare a guarded exit plan into a stablecoin such as USDC or USDT.",
      "Simulate the transaction before execution.",
      "Wait for confirmation, then execute through Agentic Wallet and return a receipt."
    ],
    example_prompts: walletConnected
      ? [
          "Check my X Layer wallet.",
          "Use the balanced strategy.",
          "Set exit percent to 40%.",
          "Turn on auto monitoring.",
          "Scan now.",
          "Confirm the exit."
        ]
      : [
          "What can you do?",
          "How do I use this skill?",
          "Log me into Agentic Wallet.",
          "Check my X Layer wallet."
        ],
    workflow: walletConnected
      ? [
          "Ask me to check your wallet.",
          "Choose a strategy: conservative, balanced, aggressive, or custom.",
          "Tune the draft policy if you want to change exit size or monitoring behavior.",
          "Tell me to scan the wallet.",
          "I will show the proposed exit and wait for confirmation before I execute."
        ]
      : [
          "Log in to Agentic Wallet.",
          "Ask me to check your wallet.",
          "Choose a strategy and tune it.",
          "Tell me to scan the wallet.",
          "Confirm only after you are comfortable with the proposed exit."
        ]
  };
}

async function resolveCredentialContext(client) {
  if (typeof client.getCredentialContext === "function") {
    return client.getCredentialContext();
  }

  return {
    credentialsRequired: false,
    credentialsConfigured: true,
    portalUrl: null
  };
}

function createSessionState({ session = {}, walletContext, pendingAction = null, pendingActions = null }) {
  const base = omitSessionRuntime(session);
  const actions = Array.isArray(pendingActions)
    ? pendingActions
    : pendingAction
      ? [pendingAction]
      : [];

  return {
    ...base,
    wallet_connected: Boolean(walletContext.walletConnected),
    wallet_address: walletContext.walletAddress ?? null,
    chain: walletContext.chain ?? "xlayer",
    pending_action_id: actions.length === 1 ? actions[0].action_id : null,
    pending_plan_id: actions.length === 1 ? actions[0].plan_id : null,
    ...(actions.length === 1 ? { pending_action: actions[0] } : {}),
    ...(actions.length > 1 ? { pending_actions: actions } : {})
  };
}

function normalizeWalletSnapshot(walletSnapshot = {}, walletContext = {}) {
  return {
    ...walletSnapshot,
    walletAddress: walletSnapshot.walletAddress ?? walletContext.walletAddress ?? null,
    chain: walletSnapshot.chain ?? walletContext.chain ?? "xlayer",
    positions: walletSnapshot.positions ?? []
  };
}

function getPendingActions(session = {}) {
  if (Array.isArray(session.pending_actions) && session.pending_actions.length > 0) {
    return session.pending_actions;
  }
  if (session.pending_action) {
    return [session.pending_action];
  }
  return [];
}

function getStrategyState(session = {}) {
  return session.strategy_state ?? null;
}

function withSessionOverrides(session = {}, overrides = {}) {
  return {
    ...session,
    ...overrides
  };
}

function clampPercent(value) {
  return Math.max(1, Math.min(100, value));
}

function clampWeight(value) {
  return Math.max(0.05, Math.min(1, value));
}

function describeMonitoring(allowAutoExit) {
  return allowAutoExit ? "armed auto monitoring" : "manual confirmation";
}

function describeSecurityCheck(requireSecurityCheck) {
  return requireSecurityCheck ? "security checks on" : "security checks off";
}

function describeGasReserve(protectGasReserve) {
  return protectGasReserve ? "OKB gas reserve protected" : "OKB gas reserve can be used";
}

function serializePolicyDraft(strategyState) {
  const draft = strategyState?.policy_draft ?? {};
  return {
    preset_id: strategyState?.preset_id ?? null,
    preset_label: strategyState?.preset_label ?? null,
    target_stable: draft.targetStable ?? "USDC",
    exit_percent: draft.preferredExitPercent ?? null,
    max_single_asset_weight: draft.maxSingleAssetWeight ?? null,
    recommend_min_risk_score: draft.recommendMinRiskScore ?? null,
    auto_exit_min_risk_score: draft.autoExitMinRiskScore ?? null,
    require_security_check: Boolean(draft.requireSecurityCheck),
    auto_monitoring: Boolean(draft.allowAutoExit),
    protect_gas_reserve: draft.protectGasReserve !== false
  };
}

function createStrategyActionPayload(selectedStrategyId = null) {
  return {
    kind: "strategy_selection",
    selected_strategy_id: selectedStrategyId,
    suggested_strategy_id: selectedStrategyId ?? "balanced",
    strategies: listStrategyPresets()
  };
}

function createTuningControls() {
  return [
    {
      field: "preferredExitPercent",
      label: "Exit size",
      description: "How much of the risky position to sell once a plan is generated.",
      example_prompt: "Set exit percent to 40%."
    },
    {
      field: "targetStable",
      label: "Target stablecoin",
      description: "Which stablecoin the exit should route into.",
      example_prompt: "Use USDT instead of USDC."
    },
    {
      field: "allowAutoExit",
      label: "Monitoring mode",
      description:
        "Whether the policy should be flagged as auto-monitoring capable for future checks. Conversational execution still requires confirmation.",
      example_prompt: "Turn on auto monitoring."
    },
    {
      field: "protectGasReserve",
      label: "Gas reserve protection",
      description: "Whether OKB should stay protected as a gas reserve instead of being used as an exit source.",
      example_prompt: "Keep OKB protected for gas."
    },
    {
      field: "requireSecurityCheck",
      label: "Security checks",
      description: "Require token and transaction safety checks before allowing execution.",
      example_prompt: "Keep security checks on."
    }
  ];
}

function buildPolicyPreviewText(strategyState) {
  const preview = serializePolicyDraft(strategyState);
  return `${strategyState.preset_label} strategy: exit ${preview.exit_percent}% to ${preview.target_stable}, ${describeMonitoring(preview.auto_monitoring)}, ${describeGasReserve(preview.protect_gas_reserve)}, ${describeSecurityCheck(preview.require_security_check)}.`;
}

function buildStrategyAssistant(walletConnected) {
  const hints = buildCapabilityHints(walletConnected);
  return {
    summary: "Choose an exit strategy before I scan the wallet.",
    recommended_reply:
      "Pick conservative, balanced, aggressive, or custom. I will let you tune the policy before I inspect your X Layer holdings.",
    next_prompt:
      'Reply with "use balanced strategy", "use conservative strategy", "use aggressive strategy", or "custom strategy".',
    ...hints
  };
}

function buildPolicyTuningAssistant({ strategyState, adjustmentsApplied = [], note = null, walletConnected }) {
  const hints = buildCapabilityHints(walletConnected);
  const previewText = buildPolicyPreviewText(strategyState);
  const adjustmentsText =
    adjustmentsApplied.length > 0 ? ` Updated: ${adjustmentsApplied.join("; ")}.` : "";
  const noteText = note ? ` ${note}` : "";

  return {
    summary: `${strategyState.preset_label} strategy selected. Tune it before I scan the wallet.`,
    recommended_reply: `${previewText}${adjustmentsText}${noteText}`,
    next_prompt:
      'Say "scan now" when you are ready, or adjust with "set exit percent to 40%", "use USDT", "turn on auto monitoring", or "switch to aggressive strategy".',
    ...hints
  };
}

function createLoginRequiredEnvelope({ session, walletContext }) {
  const hints = buildCapabilityHints(false);
  return createEnvelope({
    status: "LOGIN_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, { workflow_stage: "login_required" }),
      walletContext
    }),
    assistant: {
      summary: "Agentic Wallet login is required.",
      recommended_reply:
        "I need your Agentic Wallet connected before I can inspect your X Layer holdings or prepare a stablecoin exit.",
      next_prompt: "Log in to Agentic Wallet, then ask me to check your X Layer wallet again.",
      ...hints
    }
  });
}

function createCredentialsRequiredEnvelope({ session, walletContext, credentialContext }) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  const portalUrl = credentialContext.portalUrl;

  return createEnvelope({
    status: "CREDENTIALS_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, { workflow_stage: "credentials_required" }),
      walletContext
    }),
    assistant: {
      summary: "OKX API credentials are required before this skill can run live checks.",
      recommended_reply:
        "I can see your Agentic Wallet, but I still need OKX API credentials to call the OnchainOS risk, quote, and simulation services for this skill.",
      next_prompt: portalUrl
        ? `Create an API key at ${portalUrl}, then add OKX_API_KEY, OKX_SECRET_KEY, and OKX_PASSPHRASE to your local .env file before asking me to check the wallet again.`
        : "Create an OKX API key, add OKX_API_KEY, OKX_SECRET_KEY, and OKX_PASSPHRASE to your local .env file, then ask me to check the wallet again.",
      ...hints
    },
    error: {
      code: "CREDENTIALS_REQUIRED",
      message: "Missing OKX API credentials for live OnchainOS access.",
      details: {
        required_env: ["OKX_API_KEY", "OKX_SECRET_KEY", "OKX_PASSPHRASE"],
        portal_url: portalUrl
      }
    }
  });
}

function createWelcomeEnvelope({ session, walletContext, strategyState = null }) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  const hasStrategy = Boolean(strategyState);
  return createEnvelope({
    status: "NO_ACTION_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: hasStrategy ? "policy_tuning" : "strategy_selection",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext
    }),
    assistant: {
      summary: "I can monitor your X Layer wallet and help you exit risky tokens into stablecoins.",
      recommended_reply: hasStrategy
        ? `Your current draft is ready. ${buildPolicyPreviewText(strategyState)}`
        : "I will guide you through strategy selection, parameter tuning, wallet scanning, and final confirmation before any sell is executed.",
      next_prompt: hasStrategy
        ? 'Say "scan now" to inspect the wallet, or adjust with "set exit percent to 40%".'
        : 'Start with "use balanced strategy" or ask me to "check my wallet" and I will show the strategy options first.',
      ...hints
    },
    action: hasStrategy
      ? {
          kind: "policy_tuning",
          selected_strategy: {
            id: strategyState.preset_id,
            label: strategyState.preset_label,
            description: strategyState.preset_summary
          },
          policy_preview: serializePolicyDraft(strategyState),
          tuning_controls: createTuningControls(),
          scan_ready: true
        }
      : createStrategyActionPayload()
  });
}

function createStrategyRequiredEnvelope({ session, walletContext, selectedStrategyId = null }) {
  return createEnvelope({
    status: "STRATEGY_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, { workflow_stage: "strategy_selection" }),
      walletContext
    }),
    assistant: buildStrategyAssistant(Boolean(walletContext.walletConnected)),
    action: createStrategyActionPayload(selectedStrategyId)
  });
}

function createPolicyTuningEnvelope({
  session,
  walletContext,
  strategyState,
  adjustmentsApplied = [],
  note = null
}) {
  return createEnvelope({
    status: "POLICY_TUNING_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: "policy_tuning",
        strategy_state: strategyState
      }),
      walletContext
    }),
    assistant: buildPolicyTuningAssistant({
      strategyState,
      adjustmentsApplied,
      note,
      walletConnected: Boolean(walletContext.walletConnected)
    }),
    action: {
      kind: "policy_tuning",
      selected_strategy: {
        id: strategyState.preset_id,
        label: strategyState.preset_label,
        description: strategyState.preset_summary
      },
      policy_preview: serializePolicyDraft(strategyState),
      tuning_controls: createTuningControls(),
      adjustments_applied: adjustmentsApplied,
      scan_ready: true
    }
  });
}

function createNoActionEnvelope({
  session,
  walletContext,
  analysis,
  summary,
  recommendedReply,
  nextPrompt,
  strategyState = null
}) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  return createEnvelope({
    status: "NO_ACTION_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: strategyState ? "policy_tuning" : "strategy_selection",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext
    }),
    assistant: {
      summary,
      recommended_reply: recommendedReply,
      next_prompt: nextPrompt,
      ...hints
    },
    analysis,
    action: strategyState
      ? {
          kind: "policy_tuning",
          selected_strategy: {
            id: strategyState.preset_id,
            label: strategyState.preset_label,
            description: strategyState.preset_summary
          },
          policy_preview: serializePolicyDraft(strategyState),
          tuning_controls: createTuningControls(),
          scan_ready: true
        }
      : null
  });
}

function serializeAction(pendingAction) {
  if (!pendingAction) {
    return null;
  }

  const { plan, simulation } = pendingAction;
  return {
    kind: "exit_execution",
    action_id: pendingAction.action_id,
    plan_id: pendingAction.plan_id,
    requires_confirmation: pendingAction.requires_confirmation,
    trigger_level: pendingAction.trigger_level,
    auto_executable: pendingAction.auto_executable,
    symbol: pendingAction.symbol,
    target_stable: pendingAction.target_stable,
    exit_percent: pendingAction.exit_percent,
    from_amount: plan.fromAmount,
    from_value_usd: plan.fromValueUsd,
    estimated_out: plan.estimatedOut,
    estimated_price_impact_bps: plan.estimatedPriceImpactBps,
    route_summary: plan.routeSummary,
    risk_score: plan.riskScore,
    reasons: plan.reasons,
    guards: plan.guards,
    policy_preview: pendingAction.policy_preview ?? null,
    simulation: {
      simulation_status: simulation.simulationStatus,
      safe_to_execute: simulation.safeToExecute,
      estimated_gas: simulation.estimatedGas,
      warnings: simulation.warnings ?? [],
      requires_approval: Boolean(simulation.requiresApproval)
    }
  };
}

function createActionRequiredEnvelope({ session, walletContext, pendingAction, analysis, assistant, strategyState }) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  return createEnvelope({
    status: "ACTION_REQUIRED",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: "action_confirmation",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext,
      pendingAction
    }),
    assistant: {
      ...assistant,
      ...hints
    },
    analysis,
    action: serializeAction(pendingAction)
  });
}

function createReceipt({ pendingAction, execution, report }) {
  return {
    action_id: pendingAction.action_id,
    plan_id: pendingAction.plan_id,
    tx_hash: execution.txHash,
    status: execution.status,
    from_symbol: execution.fromSymbol,
    from_amount: execution.fromAmount,
    to_symbol: execution.toSymbol,
    actual_out: execution.actualOut,
    executed_at: execution.timestamp,
    report
  };
}

function createBlockedEnvelope({ session, walletContext, pendingAction, analysis, message, details, strategyState }) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  return createEnvelope({
    status: "EXECUTION_BLOCKED",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: "policy_tuning",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext
    }),
    assistant: {
      summary: "The exit is currently blocked.",
      recommended_reply: message,
      next_prompt:
        'Review the warnings, top up gas or adjust the strategy, then say "scan now" to refresh the plan.',
      ...hints
    },
    analysis,
    action: serializeAction(pendingAction),
    error: {
      code: "EXECUTION_BLOCKED",
      message,
      details
    }
  });
}

function createErrorEnvelope({ session, walletContext, message, details, strategyState = null }) {
  const hints = buildCapabilityHints(Boolean(walletContext.walletConnected));
  return createEnvelope({
    status: "ERROR",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: strategyState ? "policy_tuning" : "strategy_selection",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext
    }),
    assistant: {
      summary: "The skill could not complete this turn.",
      recommended_reply: message,
      next_prompt:
        strategyState
          ? 'Adjust the strategy or say "scan now" to retry from the current draft.'
          : "Try again, or ask me to show the strategy options first.",
      ...hints
    },
    error: {
      code: "SKILL_ERROR",
      message,
      details
    }
  });
}

function messageMentionsAction(message, pendingAction) {
  const text = normalizeText(message);
  if (!text || !pendingAction) {
    return false;
  }

  return [pendingAction.symbol, pendingAction.target_stable, pendingAction.action_id, pendingAction.plan_id]
    .filter(Boolean)
    .some((value) => text.includes(String(value).toLowerCase()));
}

function selectPendingActionFromMessage(message, pendingActions) {
  if (pendingActions.length <= 1) {
    return pendingActions[0] ?? null;
  }

  const matches = pendingActions.filter((pendingAction) => messageMentionsAction(message, pendingAction));
  if (matches.length === 1) {
    return matches[0];
  }
  return null;
}

function listPendingSymbols(pendingActions) {
  return pendingActions.map((pendingAction) => pendingAction.symbol).join(" or ");
}

async function resolveWalletContext(client, walletSnapshot) {
  if (typeof client.getWalletContext === "function") {
    return client.getWalletContext({ walletSnapshot });
  }

  return {
    walletConnected: Boolean(walletSnapshot?.walletAddress),
    walletAddress: walletSnapshot?.walletAddress ?? null,
    chain: walletSnapshot?.chain ?? "xlayer"
  };
}

function buildActionAssistant(pendingAction, strategyState) {
  const action = serializeAction(pendingAction);
  const exitPercentText = action.exit_percent ? `${action.exit_percent}%` : "part of";
  const strategyLabel = strategyState?.preset_label ?? "current";
  return {
    summary: `${pendingAction.symbol} has crossed your ${strategyLabel.toLowerCase()} exit policy.`,
    recommended_reply: `Using your ${strategyLabel} strategy, I found a high-risk ${pendingAction.symbol} position. I can sell ${exitPercentText} into ${pendingAction.target_stable} after simulation. You can confirm, cancel, or adjust the strategy and scan again first.`,
    next_prompt:
      'Reply with "confirm" to execute, "cancel" to skip, or change the draft with "set exit percent to 40%" before rescanning.'
  };
}

function buildClarificationAssistant(pendingActions) {
  const symbols = listPendingSymbols(pendingActions);
  return {
    summary: "I need to know which proposed exit you want to execute.",
    recommended_reply: `I have more than one pending exit action. Tell me which one to run: ${symbols}.`,
    next_prompt: `Reply with "sell ${symbols.split(" or ")[0]}" or name one of the pending tokens explicitly.`
  };
}

function createPendingAction({ analysis, plan, simulation, strategyState }) {
  const recommendation = analysis.recommendedActions.find((item) => item.symbol === plan.fromSymbol);
  const position = analysis.positions.find((item) => item.symbol === plan.fromSymbol);
  const exitPercent =
    position?.valueUsd > 0 ? Math.max(1, Math.round((plan.fromValueUsd / position.valueUsd) * 100)) : null;

  return {
    action_id: `act_${plan.planId}`,
    plan_id: plan.planId,
    requires_confirmation: true,
    trigger_level: recommendation?.triggerLevel ?? "review",
    auto_executable: Boolean(recommendation?.autoExecutable ?? false),
    symbol: plan.fromSymbol,
    target_stable: plan.toSymbol,
    exit_percent: exitPercent,
    policy_preview: strategyState ? serializePolicyDraft(strategyState) : null,
    analysis,
    plan,
    simulation
  };
}

function buildEffectivePolicy(basePolicy = {}, strategyState = null) {
  const mergedBase = mergePolicy(basePolicy);
  if (!strategyState) {
    return mergedBase;
  }

  const draft = strategyState.policy_draft ?? {};
  const protectedSymbols = draft.protectGasReserve
    ? Array.from(new Set([...(mergedBase.protectedSymbols ?? []), "OKB"]))
    : (mergedBase.protectedSymbols ?? []).filter((symbol) => symbol !== "OKB");

  return mergePolicy({
    ...mergedBase,
    targetStable: draft.targetStable ?? mergedBase.targetStable,
    preferredExitPercent: draft.preferredExitPercent ?? mergedBase.preferredExitPercent,
    recommendMinRiskScore: draft.recommendMinRiskScore ?? mergedBase.recommendMinRiskScore,
    autoExitMinRiskScore: draft.autoExitMinRiskScore ?? mergedBase.autoExitMinRiskScore,
    maxSingleAssetWeight: draft.maxSingleAssetWeight ?? mergedBase.maxSingleAssetWeight,
    requireSecurityCheck: draft.requireSecurityCheck ?? mergedBase.requireSecurityCheck,
    allowAutoExit: draft.allowAutoExit ?? mergedBase.allowAutoExit,
    mode: draft.allowAutoExit ? "auto_exit" : "confirm_required",
    protectedSymbols
  });
}

function parseTuningMessage(message = "") {
  const text = String(message);
  const updates = {};
  const adjustmentsApplied = [];

  const exitPercentMatch =
    text.match(/(?:exit|sell|reduce|set)\s*(?:size|percent)?\s*(?:to)?\s*(\d{1,3})\s*(?:%|percent|％)/i) ??
    text.match(/(\d{1,3})\s*(?:%|％)/);
  if (exitPercentMatch) {
    const value = clampPercent(Number(exitPercentMatch[1]));
    updates.preferredExitPercent = value;
    adjustmentsApplied.push(`exit size ${value}%`);
  }

  if (/\busdt\b/i.test(text)) {
    updates.targetStable = "USDT";
    adjustmentsApplied.push("target stable USDT");
  } else if (/\busdc\b/i.test(text)) {
    updates.targetStable = "USDC";
    adjustmentsApplied.push("target stable USDC");
  }

  if (
    /\bturn on auto monitoring\b/i.test(text) ||
    /\bauto monitoring on\b/i.test(text) ||
    /\bauto exit on\b/i.test(text) ||
    /\barm auto\b/i.test(text) ||
    /自动监测/.test(text) ||
    /自动监控/.test(text) ||
    /自动退出/.test(text)
  ) {
    updates.allowAutoExit = true;
    adjustmentsApplied.push("auto monitoring enabled");
  } else if (
    /\bturn off auto monitoring\b/i.test(text) ||
    /\bmanual review\b/i.test(text) ||
    /\bauto monitoring off\b/i.test(text) ||
    /\bauto exit off\b/i.test(text) ||
    /关闭自动监测/.test(text) ||
    /关闭自动监控/.test(text) ||
    /手动确认/.test(text)
  ) {
    updates.allowAutoExit = false;
    adjustmentsApplied.push("manual confirmation mode");
  }

  if (
    /\bprotect okb\b/i.test(text) ||
    /\bkeep okb\b/i.test(text) ||
    /\bprotect gas\b/i.test(text) ||
    /\bkeep gas\b/i.test(text) ||
    /保护okb/.test(text) ||
    /保留okb/.test(text) ||
    /保留gas/.test(text)
  ) {
    updates.protectGasReserve = true;
    adjustmentsApplied.push("OKB gas reserve protected");
  } else if (
    /\buse okb too\b/i.test(text) ||
    /\bdisable gas reserve\b/i.test(text) ||
    /\bdon't protect okb\b/i.test(text) ||
    /不要保护okb/.test(text) ||
    /取消保护okb/.test(text)
  ) {
    updates.protectGasReserve = false;
    adjustmentsApplied.push("OKB can be used if it becomes risky");
  }

  if (
    /\bsecurity checks on\b/i.test(text) ||
    /\bstrict security\b/i.test(text) ||
    /\brequire security\b/i.test(text) ||
    /开启安全检查/.test(text) ||
    /严格安全/.test(text)
  ) {
    updates.requireSecurityCheck = true;
    adjustmentsApplied.push("security checks enabled");
  } else if (
    /\bsecurity checks off\b/i.test(text) ||
    /\bdisable security\b/i.test(text) ||
    /\bskip security\b/i.test(text) ||
    /关闭安全检查/.test(text) ||
    /跳过安全检查/.test(text)
  ) {
    updates.requireSecurityCheck = false;
    adjustmentsApplied.push("security checks disabled");
  }

  const concentrationMatch =
    text.match(/(?:max|single asset weight|concentration)\s*(?:to)?\s*(\d{1,3})\s*(?:%|percent|％)/i) ??
    text.match(/集中度\s*(?:到)?\s*(\d{1,3})\s*(?:%|％)/);
  if (concentrationMatch) {
    const value = clampWeight(Number(concentrationMatch[1]) / 100);
    updates.maxSingleAssetWeight = value;
    adjustmentsApplied.push(`single-asset cap ${Math.round(value * 100)}%`);
  }

  const recommendScoreMatch =
    text.match(/(?:recommend|review)\s*(?:risk)?\s*(?:score|threshold)?\s*(?:to)?\s*(\d{1,3})/i) ??
    text.match(/提醒阈值\s*(?:到)?\s*(\d{1,3})/);
  if (recommendScoreMatch) {
    const value = Math.max(1, Math.min(100, Number(recommendScoreMatch[1])));
    updates.recommendMinRiskScore = value;
    adjustmentsApplied.push(`review threshold ${value}`);
  }

  const autoExitScoreMatch =
    text.match(/(?:auto exit|auto)\s*(?:risk)?\s*(?:score|threshold)?\s*(?:to)?\s*(\d{1,3})/i) ??
    text.match(/自动退出阈值\s*(?:到)?\s*(\d{1,3})/);
  if (autoExitScoreMatch) {
    const value = Math.max(1, Math.min(100, Number(autoExitScoreMatch[1])));
    updates.autoExitMinRiskScore = value;
    adjustmentsApplied.push(`auto-exit threshold ${value}`);
  }

  return {
    hasUpdates: adjustmentsApplied.length > 0,
    updates,
    adjustmentsApplied
  };
}

function applyStrategySelection(currentState, selectedPreset) {
  if (!selectedPreset) {
    return currentState;
  }
  return createDefaultStrategyState(selectedPreset.id);
}

function applyStrategyTuning(strategyState, tuningResult) {
  if (!strategyState || !tuningResult.hasUpdates) {
    return strategyState;
  }
  return {
    ...strategyState,
    policy_draft: {
      ...strategyState.policy_draft,
      ...tuningResult.updates
    }
  };
}

async function proposeAction({ session, walletContext, walletSnapshot, policy, client, strategyState }) {
  const effectivePolicy = buildEffectivePolicy(policy, strategyState);
  const analysis = await analyzePortfolioRisk({ walletSnapshot, policy: effectivePolicy, client });
  if ((analysis.recommendedActions?.length ?? 0) === 0) {
    return createNoActionEnvelope({
      session,
      walletContext,
      analysis,
      strategyState,
      summary: `No position has crossed your ${strategyState?.preset_label?.toLowerCase() ?? "current"} exit policy.`,
      recommendedReply:
        "I scanned the wallet with your current strategy and nothing needs a stablecoin exit right now.",
      nextPrompt:
        'You can adjust the draft or ask me to scan again later. For example: "set exit percent to 40%" or "scan again tomorrow".'
    });
  }

  const plan = await planExitToStable({
    walletSnapshot,
    policy: effectivePolicy,
    client
  });
  const simulation = await simulateExit({ plan, client });
  const pendingAction = createPendingAction({ analysis, plan, simulation, strategyState });

  if (simulation.simulationStatus !== "success" || !simulation.safeToExecute) {
    return createBlockedEnvelope({
      session,
      walletContext,
      pendingAction,
      analysis,
      strategyState,
      message: `I found a risky ${plan.fromSymbol} position, but the exit cannot be executed safely yet.`,
      details: {
        warnings: simulation.warnings ?? [],
        simulation_status: simulation.simulationStatus
      }
    });
  }

  return createActionRequiredEnvelope({
    session,
    walletContext,
    pendingAction,
    analysis,
    assistant: buildActionAssistant(pendingAction, strategyState),
    strategyState
  });
}

async function executePendingAction({ session, walletContext, pendingAction, policy, client, strategyState }) {
  const effectivePolicy = buildEffectivePolicy(policy, strategyState);
  const simulation = pendingAction.simulation ?? (await simulateExit({ plan: pendingAction.plan, client }));
  if (simulation.simulationStatus !== "success" || !simulation.safeToExecute) {
    return createBlockedEnvelope({
      session,
      walletContext,
      pendingAction: {
        ...pendingAction,
        simulation
      },
      analysis: pendingAction.analysis,
      strategyState,
      message: `The planned ${pendingAction.symbol} exit is blocked and cannot be executed yet.`,
      details: {
        warnings: simulation.warnings ?? [],
        simulation_status: simulation.simulationStatus
      }
    });
  }

  const execution = await executeExit({
    plan: pendingAction.plan,
    policy: effectivePolicy,
    client,
    force: true
  });
  const report = await generateExitReport({
    analysis: pendingAction.analysis,
    plan: pendingAction.plan,
    simulation,
    execution
  });

  return createEnvelope({
    status: "EXECUTION_COMPLETE",
    session: createSessionState({
      session: withSessionOverrides(session, {
        workflow_stage: "policy_tuning",
        ...(strategyState ? { strategy_state: strategyState } : {})
      }),
      walletContext
    }),
    assistant: {
      summary: `Sold ${pendingAction.symbol} into ${pendingAction.target_stable}.`,
      recommended_reply: `I executed the ${pendingAction.symbol} exit on X Layer and generated a receipt with the transaction hash.`,
      next_prompt: 'Ask me to "scan now" if you want another risk review with the same strategy.',
      ...buildCapabilityHints(Boolean(walletContext.walletConnected))
    },
    analysis: pendingAction.analysis,
    receipt: createReceipt({
      pendingAction,
      execution,
      report
    }),
    action: {
      kind: "execution_receipt",
      policy_preview: strategyState ? serializePolicyDraft(strategyState) : null
    }
  });
}

export async function handleSkillTurn({
  message = "",
  session = {},
  policy,
  provider,
  client,
  walletSnapshot = {}
} = {}) {
  const resolvedClient = client ?? createClient(provider);
  const walletContext = await resolveWalletContext(resolvedClient, walletSnapshot);
  if (!walletContext.walletConnected) {
    return createLoginRequiredEnvelope({ session, walletContext });
  }

  const credentialContext = await resolveCredentialContext(resolvedClient);
  if (credentialContext.credentialsRequired && !credentialContext.credentialsConfigured) {
    return createCredentialsRequiredEnvelope({ session, walletContext, credentialContext });
  }

  const selectedPreset = matchStrategyPreset(message);
  const existingStrategyState = getStrategyState(session);
  let strategyState = applyStrategySelection(existingStrategyState, selectedPreset);
  const tuningResult = strategyState ? parseTuningMessage(message) : { hasUpdates: false, updates: {}, adjustmentsApplied: [] };
  if (strategyState && tuningResult.hasUpdates) {
    strategyState = applyStrategyTuning(strategyState, tuningResult);
  }

  const sessionWithStrategy = strategyState
    ? withSessionOverrides(session, { strategy_state: strategyState })
    : session;

  if (isHelpMessage(message) && getPendingActions(session).length === 0) {
    return createWelcomeEnvelope({
      session: sessionWithStrategy,
      walletContext,
      strategyState
    });
  }

  const normalizedWalletSnapshot = normalizeWalletSnapshot(walletSnapshot, walletContext);
  const pendingActions = getPendingActions(session);
  const hasPendingActions = pendingActions.length > 0;
  const negative = isNegativeMessage(message);
  const affirmative = isAffirmativeMessage(message);
  const actionVerb = hasActionVerb(message);
  const scanRequested = isScanMessage(message) || (strategyState && selectedPreset && affirmative);

  if (hasPendingActions) {
    if (selectedPreset || tuningResult.hasUpdates) {
      return createPolicyTuningEnvelope({
        session: sessionWithStrategy,
        walletContext,
        strategyState,
        adjustmentsApplied: tuningResult.adjustmentsApplied,
        note: 'I updated the draft. Say "scan now" when you want me to refresh the plan.'
      });
    }

    if (negative) {
      return createNoActionEnvelope({
        session: sessionWithStrategy,
        walletContext,
        analysis: pendingActions[0].analysis ?? null,
        strategyState,
        summary: "The pending exit has been canceled.",
        recommendedReply: `Okay, I will not execute the pending ${pendingActions[0].symbol} exit.`,
        nextPrompt: 'Say "scan now" if you want me to refresh the wallet using the current strategy.'
      });
    }

    if (scanRequested) {
      try {
        return await proposeAction({
          session: sessionWithStrategy,
          walletContext,
          walletSnapshot: normalizedWalletSnapshot,
          policy,
          client: resolvedClient,
          strategyState
        });
      } catch (error) {
        return createErrorEnvelope({
          session: sessionWithStrategy,
          walletContext,
          strategyState,
          message: "I could not re-scan the wallet with the updated strategy.",
          details: {
            reason: error.message
          }
        });
      }
    }

    const selectedPendingAction = selectPendingActionFromMessage(message, pendingActions);
    const canExecuteSinglePending =
      pendingActions.length === 1 &&
      (affirmative || actionVerb || messageMentionsAction(message, pendingActions[0]));
    const canExecuteSelectedPending = pendingActions.length > 1 && selectedPendingAction && (affirmative || actionVerb);

    if (canExecuteSinglePending) {
      return executePendingAction({
        session: sessionWithStrategy,
        walletContext,
        pendingAction: pendingActions[0],
        policy,
        client: resolvedClient,
        strategyState
      });
    }

    if (canExecuteSelectedPending) {
      return executePendingAction({
        session: sessionWithStrategy,
        walletContext,
        pendingAction: selectedPendingAction,
        policy,
        client: resolvedClient,
        strategyState
      });
    }

    if (pendingActions.length > 1 && affirmative) {
      return createEnvelope({
        status: "ACTION_REQUIRED",
        session: createSessionState({
          session: withSessionOverrides(sessionWithStrategy, {
            workflow_stage: "action_confirmation"
          }),
          walletContext,
          pendingActions
        }),
        assistant: {
          ...buildClarificationAssistant(pendingActions),
          ...buildCapabilityHints(Boolean(walletContext.walletConnected))
        },
        analysis: null,
        action: {
          kind: "exit_execution",
          candidates: pendingActions.map((pendingAction) => serializeAction(pendingAction))
        }
      });
    }

    return createActionRequiredEnvelope({
      session: sessionWithStrategy,
      walletContext,
      pendingAction: pendingActions[0],
      analysis: pendingActions[0].analysis,
      assistant: buildActionAssistant(pendingActions[0], strategyState),
      strategyState
    });
  }

  if (!strategyState) {
    return createStrategyRequiredEnvelope({ session, walletContext });
  }

  if (selectedPreset || tuningResult.hasUpdates) {
    if (scanRequested) {
      try {
        return await proposeAction({
          session: sessionWithStrategy,
          walletContext,
          walletSnapshot: normalizedWalletSnapshot,
          policy,
          client: resolvedClient,
          strategyState
        });
      } catch (error) {
        return createErrorEnvelope({
          session: sessionWithStrategy,
          walletContext,
          strategyState,
          message: "I could not analyze the wallet with the updated draft.",
          details: {
            reason: error.message
          }
        });
      }
    }

    return createPolicyTuningEnvelope({
      session: sessionWithStrategy,
      walletContext,
      strategyState,
      adjustmentsApplied: tuningResult.adjustmentsApplied
    });
  }

  if (!scanRequested) {
    return createPolicyTuningEnvelope({
      session: sessionWithStrategy,
      walletContext,
      strategyState
    });
  }

  try {
    return await proposeAction({
      session: sessionWithStrategy,
      walletContext,
      walletSnapshot: normalizedWalletSnapshot,
      policy,
      client: resolvedClient,
      strategyState
    });
  } catch (error) {
    return createErrorEnvelope({
      session: sessionWithStrategy,
      walletContext,
      strategyState,
      message: "I could not analyze the wallet or prepare a safe exit plan.",
      details: {
        reason: error.message
      }
    });
  }
}
