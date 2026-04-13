---
name: xlayer-exit-to-stable
description: Analyze an X Layer wallet, detect risky holdings, propose guarded exits into stablecoins, confirm with the user in natural language, and execute through Agentic Wallet. Use when Codex needs to run a conversational on-chain risk workflow with login detection, action confirmation, structured receipts, or X Layer de-risking via OnchainOS.
---

# X Layer Exit-to-Stable

Use `handleSkillTurn` from `src/skill/orchestrator.js` as the primary entrypoint.

Pass:

- the latest natural-language user message
- the prior `session` object returned by the skill, if any
- a policy object when you want non-default thresholds
- a provider or client that can reach Agentic Wallet and OnchainOS
- a wallet snapshot when you already have one

Follow this workflow:

1. Call `handleSkillTurn`.
2. Read the returned `status`.
3. Speak to the user using `assistant.summary`, `assistant.recommended_reply`, and `assistant.next_prompt`.
4. On first run or when the user asks what the skill can do, use `assistant.capabilities`, `assistant.example_prompts`, and `assistant.workflow` to introduce the skill.
5. If the status is `STRATEGY_REQUIRED`, ask the user to choose a preset before scanning.
6. If the status is `POLICY_TUNING_REQUIRED`, let the user adjust the draft policy or say `scan now`.
7. Preserve and pass back the returned `session` object on the next turn.
8. Do not call low-level execution helpers before the user confirms the proposed action.

Use the low-level engine functions only for debugging, deterministic re-entry, or tests:

- `analyzePortfolioRisk`
- `planExitToStable`
- `simulateExit`
- `executeExit`
- `generateExitReport`

Treat these statuses as the control surface:

- `LOGIN_REQUIRED`: ask the user to log in to Agentic Wallet before proceeding
- `CREDENTIALS_REQUIRED`: ask the user to create an OKX API key at https://web3.okx.com/zh-hans/onchainos/dev-portal and configure `OKX_API_KEY`, `OKX_SECRET_KEY`, and `OKX_PASSPHRASE`
- `STRATEGY_REQUIRED`: present the available strategies and wait for the user to choose one
- `POLICY_TUNING_REQUIRED`: show the draft policy, allow adjustments, and wait for `scan now`
- `NO_ACTION_REQUIRED`: tell the user no position currently needs a stablecoin exit
- `ACTION_REQUIRED`: present the proposed exit and wait for a natural-language confirmation
- `EXECUTION_COMPLETE`: show the receipt and tx hash
- `EXECUTION_BLOCKED`: explain why the exit cannot run safely yet
- `ERROR`: report the issue and ask the user to retry

Prefer the CLI `turn` command for local debugging:

```bash
node ./src/cli.js turn ./examples/live-wallet.json ./examples/demo-policy.json --message "check my wallet" --provider cli
```
