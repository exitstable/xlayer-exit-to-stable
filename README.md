# X Layer Exit-to-Stable

`xlayer-exit-to-stable` is a Skill Arena MVP that gives an agent a safe, explainable "de-risk my wallet" capability on X Layer.

Instead of behaving like a generic trading bot, the skill focuses on one narrow but useful workflow:

1. Let the user choose an exit strategy.
2. Let the user tune key policy parameters.
3. Scan the wallet with the chosen draft.
4. Recommend a de-risking action only after the scan.
5. Simulate the action.
6. Wait for final confirmation.
7. Execute it through an Agentic Wallet-compatible adapter and return a machine-readable receipt.

## Project Summary

X Layer Exit-to-Stable is a natural-language risk-control skill for agentic wallets on X Layer. It now follows a product-style guided flow: the user first chooses a strategy, then tunes a few parameters like exit size or monitoring mode, then scans the wallet, reviews the proposed exit, and only then confirms execution through `Agentic Wallet`. The project is designed for `Skill Arena`: it is not just a UI demo, but a reusable skill/runtime that other agents can install and call conversationally.

## Architecture Overview

```mermaid
flowchart TD
    A["User natural-language request"] --> B["handleSkillTurn"]
    B --> C["Wallet context check"]
    C -->|not logged in| D["LOGIN_REQUIRED"]
    C -->|missing OKX credentials| E["CREDENTIALS_REQUIRED"]
    C -->|ready| F["STRATEGY_REQUIRED"]
    F --> G["POLICY_TUNING_REQUIRED"]
    G --> H["Portfolio analysis engine"]
    H --> I["Risk scoring + policy triggers"]
    I -->|no trigger| J["NO_ACTION_REQUIRED"]
    I -->|triggered| K["Plan + simulation"]
    K --> L["ACTION_REQUIRED"]
    L --> M["User confirmation"]
    M -->|cancel| J
    M -->|confirm| N["Agentic Wallet execution"]
    N --> O["Receipt + tx proof"]
```

Core layers:

- `src/skill/orchestrator.js`: natural-language state machine and unified JSON envelope
- `src/skill/engine.js`: risk analysis, exit planning, simulation, execution, and reporting
- `src/adapters/onchain-cli.js`: live X Layer path through local `onchainos` + logged-in `Agentic Wallet`
- `src/adapters/http-onchainos.js`: explicit HTTP integration path for service-based deployments
- `src/adapters/mock-onchainos.js`: deterministic local demo path for development and tests

## Why This Fits Build X

- Built for `X Layer`
- Designed around `Agentic Wallet`
- Structured to integrate with `OnchainOS` modules such as Wallet, Security, DEX, and Onchain Gateway
- Produces a real on-chain action loop instead of a passive dashboard

## Current MVP Scope

This MVP deliberately keeps scope tight so it can be finished within a hackathon:

- Supports token holdings from a wallet snapshot JSON
- Adds a guided strategy-selection and policy-tuning layer before any scan
- Scores concentration, security, liquidity, and user-defined volatility risk
- Plans a partial or full exit into one target stablecoin
- Includes a mock adapter for local demos
- Exposes a CLI that mirrors the Skill interface

The real OnchainOS execution layer is intentionally abstracted behind an adapter so the project can be demoed locally now and wired to production APIs next.

## Prerequisites

Before using this skill in a real X Layer workflow, make sure the host environment has:

- A logged-in `Agentic Wallet`
- Local OKX API credentials in `.env`
- Optional `ONCHAINOS_*` endpoint URLs only if you want to use the pure HTTP provider instead of the CLI + Agentic Wallet path

Required environment variables:

```bash
OKX_API_KEY=
OKX_SECRET_KEY=
OKX_PASSPHRASE=
```

Apply for your OKX API key here:

- [OKX OnchainOS Developer Portal](https://web3.okx.com/zh-hans/onchainos/dev-portal)

If the skill detects that the wallet is connected but these credentials are missing, it now returns `CREDENTIALS_REQUIRED` and tells the user where to create the API key.

## Deployment / Demo

Current live paths:

- Local installable Codex skill via root [`SKILL.md`](./SKILL.md)
- Local CLI live demo against X Layer via `onchainos` + `Agentic Wallet`

Current proof endpoints:

- Agentic Wallet address: `0x3846874a6b18cDbdfa3579F00C46c32Ac65D938C`
- Real X Layer swap tx: `0x00e6bae78a84fe1236685899737f290403a3fbf6a2aa43a29e5f47e8f8a5e0c9`

## Project Structure

```text
src/
  adapters/
  skill/
  cli.js
  index.js
examples/
test/
```

## Skill Interface

The core exported functions are:

```js
handleSkillTurn(input);
analyzePortfolioRisk(input);
planExitToStable(input);
simulateExit(input);
executeExit(input);
generateExitReport(input);
```

See [docs/skill-interface.md](./docs/skill-interface.md) for the full contract.
See [docs/integration-roadmap.md](./docs/integration-roadmap.md) for the live adapter wiring plan.

## Quick Start

Run the built-in example flow:

```bash
npm run analyze
npm run plan
npm run simulate
npm run execute
npm run turn
```

Run tests:

```bash
npm test
```

If you later add live endpoints and credentials into `.env`, you can force the HTTP adapter path with:

```bash
node ./src/cli.js simulate ./examples/sample-wallet.json ./examples/sample-policy.json --live
```

To use the logged-in local `onchainos` CLI + `Agentic Wallet` path instead of the mock adapter:

```bash
node ./src/cli.js analyze ./examples/live-wallet.json ./examples/sample-policy.json --provider cli
node ./src/cli.js simulate ./examples/live-wallet.json ./examples/sample-policy.json --provider cli
```

`examples/live-wallet.json` is intentionally a public-safe template. In CLI live mode, the skill resolves the currently logged-in `Agentic Wallet` address at runtime, so the example file does not need to contain a real wallet address.

For hackathon demos, use the aggressive auto-exit policy preset:

```bash
node ./src/cli.js analyze ./examples/live-wallet.json ./examples/demo-policy.json --provider cli
node ./src/cli.js plan ./examples/live-wallet.json ./examples/demo-policy.json --provider cli
node ./src/cli.js simulate ./examples/live-wallet.json ./examples/demo-policy.json --provider cli
node ./src/cli.js turn ./examples/live-wallet.json ./examples/demo-policy.json --message "check my wallet" --provider cli
```

For multi-turn debugging, the conversational CLI also accepts a prior session file:

```bash
node ./src/cli.js turn ./examples/live-wallet.json ./examples/demo-policy.json --message "use balanced strategy" --session-file .\\session.json --provider cli
```

The demo preset does three useful things:

- treats `OKB` as a protected gas reserve instead of an exit candidate
- marks `XDOG` as a volatile token
- lowers the recommendation and auto-exit thresholds so the agent produces a visible on-chain action during a short demo

## OnchainOS / Uniswap Usage

Current integration path:

- `OnchainOS Wallet`
  - Detect wallet login state
  - Resolve active X Layer address
  - Read wallet balances
  - Execute approval and swap calls through `Agentic Wallet`
- `OnchainOS Security`
  - Token risk scan for held assets
  - Transaction scan before execution
- `OnchainOS DEX`
  - Quote the exit route into `USDC`
  - Build approval and swap payloads
- `OnchainOS Onchain Gateway`
  - Simulate the swap before execution

Concrete live command path used by the current MVP:

- `onchainos wallet status`
- `onchainos wallet addresses`
- `onchainos wallet balance --chain 196`
- `onchainos security token-scan`
- `onchainos security tx-scan`
- `onchainos swap quote`
- `onchainos swap approve`
- `onchainos swap swap`
- `onchainos gateway simulate`
- `onchainos wallet contract-call`

Uniswap status:

- This MVP does **not** currently depend on Uniswap AI Skills.
- The live implementation is focused on the `OnchainOS + Agentic Wallet` path to keep the Skill Arena scope tight and executable within the hackathon cycle.

## Example Output

The sample wallet in [`examples/sample-wallet.json`](./examples/sample-wallet.json) includes one concentrated volatile asset. The default policy identifies that exposure, plans a partial exit to `USDC`, and produces an execution report with a synthetic transaction hash.

The natural-language orchestration layer returns one unified envelope with statuses such as:

- `LOGIN_REQUIRED`
- `CREDENTIALS_REQUIRED`
- `STRATEGY_REQUIRED`
- `POLICY_TUNING_REQUIRED`
- `NO_ACTION_REQUIRED`
- `ACTION_REQUIRED`
- `EXECUTION_COMPLETE`
- `EXECUTION_BLOCKED`
- `ERROR`

The outer agent should speak to the user using the returned `assistant.summary`, `assistant.recommended_reply`, and `assistant.next_prompt`, while carrying the returned `session` object across turns.
It also returns `assistant.capabilities`, `assistant.example_prompts`, and `assistant.workflow` so the agent can introduce the skill naturally the first time a user opens it.

If the user asks a help-style question like `what can you do`, `help`, `你能做什么`, or `怎么用`, the skill returns a welcome-style response instead of jumping straight into execution planning.

## How It Works

Operational flow:

1. The user asks the agent to inspect a wallet or explain what the skill can do.
2. The skill checks `Agentic Wallet` login state.
3. The skill checks whether `OKX_API_KEY`, `OKX_SECRET_KEY`, and `OKX_PASSPHRASE` are configured for live OnchainOS access.
4. The skill asks the user to choose a strategy: conservative, balanced, aggressive, or custom.
5. The skill opens a tunable draft policy so the user can adjust exit size, target stablecoin, monitoring mode, gas reserve protection, or security checks.
6. Only after the user says `scan now`, the skill resolves wallet positions on X Layer.
7. The engine scores each token using concentration, volatility, liquidity, and security signals.
8. If no token crosses policy, the skill returns `NO_ACTION_REQUIRED`.
9. If a token crosses policy, the skill prepares a plan and simulation preview, then returns `ACTION_REQUIRED`.
10. The outer agent presents the proposal in natural language and waits for final confirmation.
11. After confirmation, the skill executes through `Agentic Wallet` and returns a structured receipt with tx proof.

Conversation control states:

- `LOGIN_REQUIRED`
- `CREDENTIALS_REQUIRED`
- `STRATEGY_REQUIRED`
- `POLICY_TUNING_REQUIRED`
- `NO_ACTION_REQUIRED`
- `ACTION_REQUIRED`
- `EXECUTION_COMPLETE`
- `EXECUTION_BLOCKED`
- `ERROR`

## Real Integration Plan

To connect this to the hackathon stack, replace or extend the mock adapter with an adapter that wires these phases into:

- `Agentic Wallet` for balances, signing, and transaction history
- `Security` for pre-trade risk checks
- `DEX` for quote and swap planning
- `Onchain Gateway` for simulation and broadcast

The project already includes `HttpOnchainClient`, which reads `.env` and switches on once the required live configuration exists.
It also includes `OnchainCliClient`, which uses the local `onchainos` CLI plus your logged-in `Agentic Wallet` for the hackathon-style live path.
The root [`SKILL.md`](./SKILL.md) and [`agents/openai.yaml`](./agents/openai.yaml) package the repo as an installable Codex skill.

## Positioning In X Layer

This project is positioned as **agentic wallet risk middleware for X Layer**, not as a generic trading bot.

Why that matters in the X Layer ecosystem:

- It gives X Layer agents a safe operational primitive: “de-risk my wallet into stablecoins”
- It showcases a real `Agentic Wallet + OnchainOS + X Layer` execution loop
- It fits the emerging need for AI-native wallet safety, treasury controls, and automated onchain operations
- It is reusable by other builders who want natural-language risk controls inside their own X Layer agents

## Demo Narrative

1. Paste or load a wallet snapshot.
2. Ask the agent to check the wallet and choose a strategy.
3. Tune the draft with a message like `set exit percent to 40%`.
4. Tell the agent to scan the wallet.
5. Review the proposed sell plan.
6. Confirm the trade and show the report.
