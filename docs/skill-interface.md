# Skill Interface

This project implements the following agent-facing functions.

## `handleSkillTurn(input)`

This is the primary conversational entrypoint.

It accepts:

- `message`: the latest natural-language user input
- `session`: the prior session object returned by the skill
- `policy`: optional risk policy overrides
- `provider` or `client`: the execution backend
- `walletSnapshot`: an optional wallet snapshot

It always returns one unified envelope with:

- `version`
- `status`
- `message_type`
- `session`
- `assistant`
- `analysis`
- `action`
- `receipt`
- `error`

The `assistant` object can also include:

- `capabilities`: a list of plain-language abilities
- `example_prompts`: natural-language examples the user can type
- `workflow`: short step-by-step usage guidance for first-run onboarding

Supported statuses:

- `LOGIN_REQUIRED`
- `CREDENTIALS_REQUIRED`
- `STRATEGY_REQUIRED`
- `POLICY_TUNING_REQUIRED`
- `NO_ACTION_REQUIRED`
- `ACTION_REQUIRED`
- `EXECUTION_COMPLETE`
- `EXECUTION_BLOCKED`
- `ERROR`

## `analyzePortfolioRisk(input)`

Scores each token position and returns:

- portfolio summary
- per-position risk score and reasons
- recommended exit actions
- `triggerLevel` and `autoExecutable` when a position crosses the auto-exit policy

## `planExitToStable(input)`

Builds a guarded execution plan with:

- source token and amount
- target stablecoin
- estimated output
- price impact
- policy checks

## `simulateExit(input)`

Runs the execution plan through the adapter and returns:

- simulation status
- estimated gas
- estimated output
- warnings

## `executeExit(input)`

Executes the plan through the configured adapter and returns:

- transaction hash
- actual output
- execution timestamp

## `generateExitReport(input)`

Creates a report suitable for:

- README screenshots
- demo scripts
- structured audit logs

## Input Shape

The engine accepts a wallet snapshot in this form:

```json
{
  "walletAddress": "0x1234",
  "chain": "xlayer",
  "positions": [
    {
      "symbol": "TOKENA",
      "address": "0xaaaa",
      "amount": 1200,
      "priceUsd": 0.8,
      "liquidityUsd": 30000,
      "securityScore": 42,
      "isStable": false,
      "userFlags": ["volatile"]
    }
  ]
}
```

## Policy Shape

```json
{
  "targetStable": "USDC",
  "mode": "confirm_required",
  "maxSingleAssetWeight": 0.4,
  "concentrationWarningWeight": 0.25,
  "concentrationCriticalWeight": 0.4,
  "maxSingleTxUsd": 500,
  "maxDailyExitUsd": 1000,
  "maxSlippageBps": 100,
  "requireSecurityCheck": true,
  "minStableBalanceUsd": 50,
  "mediumRiskMinScore": 45,
  "highRiskMinScore": 75,
  "recommendMinRiskScore": 75,
  "autoExitMinRiskScore": 85,
  "preferredExitPercent": 50,
  "lowLiquidityUsdThreshold": 50000,
  "criticalLiquidityUsdThreshold": 10000,
  "securityWarningScore": 70,
  "securityCriticalScore": 45,
  "volatileSymbols": ["TOKENA"],
  "protectedSymbols": ["OKB"]
}
```

## Guided Workflow

The conversational entrypoint now follows this V1 product flow:

1. `STRATEGY_REQUIRED`
2. `POLICY_TUNING_REQUIRED`
3. `NO_ACTION_REQUIRED` or `ACTION_REQUIRED` after `scan now`
4. `EXECUTION_COMPLETE` after confirmation

The `action` payload changes by status:

- `STRATEGY_REQUIRED`
  - `action.kind = "strategy_selection"`
  - `action.strategies` lists conservative, balanced, aggressive, and custom presets
- `POLICY_TUNING_REQUIRED`
  - `action.kind = "policy_tuning"`
  - `action.selected_strategy` identifies the chosen preset
  - `action.policy_preview` shows the current draft policy
  - `action.tuning_controls` lists the tunable parameters
- `ACTION_REQUIRED`
  - `action.kind = "exit_execution"`
  - Includes the proposed exit plan, simulation preview, and the current policy snapshot

## Envelope Shape

```json
{
  "version": "1.1",
  "status": "POLICY_TUNING_REQUIRED",
  "message_type": "portfolio_risk_exit",
  "session": {
    "wallet_connected": true,
    "wallet_address": "0x1234",
    "chain": "xlayer",
    "workflow_stage": "policy_tuning",
    "strategy_state": {
      "preset_id": "balanced",
      "preset_label": "Balanced",
      "preset_summary": "Balanced defaults for most wallets: medium sensitivity and partial exits.",
      "policy_draft": {
        "targetStable": "USDC",
        "preferredExitPercent": 50,
        "maxSingleAssetWeight": 0.25,
        "recommendMinRiskScore": 65,
        "autoExitMinRiskScore": 80,
        "requireSecurityCheck": true,
        "allowAutoExit": false,
        "protectGasReserve": true
      }
    }
  },
  "assistant": {
    "summary": "Balanced strategy selected. Tune it before I scan the wallet.",
    "recommended_reply": "Balanced strategy: exit 50% to USDC, manual confirmation, OKB gas reserve protected, security checks on.",
    "next_prompt": "Say \"scan now\" when you are ready, or adjust with \"set exit percent to 40%\".",
    "capabilities": [],
    "example_prompts": [],
    "workflow": []
  },
  "analysis": null,
  "action": {
    "kind": "policy_tuning",
    "selected_strategy": {
      "id": "balanced",
      "label": "Balanced",
      "description": "Balanced defaults for most wallets: medium sensitivity and partial exits."
    },
    "policy_preview": {
      "preset_id": "balanced",
      "preset_label": "Balanced",
      "target_stable": "USDC",
      "exit_percent": 50,
      "max_single_asset_weight": 0.25,
      "recommend_min_risk_score": 65,
      "auto_exit_min_risk_score": 80,
      "require_security_check": true,
      "auto_monitoring": false,
      "protect_gas_reserve": true
    },
    "tuning_controls": []
  },
  "receipt": null,
  "error": null
}
```
