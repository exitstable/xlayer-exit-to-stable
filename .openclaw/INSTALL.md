# Installing xlayer-exit-to-stable for OpenClaw

Enable `xlayer-exit-to-stable` in OpenClaw via native skill discovery.
Just clone, symlink, configure, and restart.

## Prerequisites

- Git
- Node.js 18+
- `onchainos` CLI available on `PATH`
- Agentic Wallet login for live X Layer execution
- OKX API credentials from [OKX OnchainOS Developer Portal](https://web3.okx.com/zh-hans/onchainos/dev-portal)

## Installation

1. **Clone the repository:**

   ```bash
   git clone https://github.com/<your-org-or-user>/xlayer-exit-to-stable ~/.openclaw/xlayer-exit-to-stable
   ```

2. **Create the skills symlink:**

   ```bash
   mkdir -p ~/.agents/skills
   ln -s ~/.openclaw/xlayer-exit-to-stable ~/.agents/skills/xlayer-exit-to-stable
   ```

   **Windows (PowerShell):**

   ```powershell
   New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.agents\skills"
   cmd /c mklink /J "$env:USERPROFILE\.agents\skills\xlayer-exit-to-stable" "$env:USERPROFILE\.openclaw\xlayer-exit-to-stable"
   ```

3. **Configure local environment variables:**

   ```bash
   cp ~/.openclaw/xlayer-exit-to-stable/.env.example ~/.openclaw/xlayer-exit-to-stable/.env
   ```

   Fill in:

   ```bash
   OKX_API_KEY=
   OKX_SECRET_KEY=
   OKX_PASSPHRASE=
   ```

   Optional: only configure these if you want to use the pure HTTP provider instead of the default CLI + Agentic Wallet path.

   ```bash
   ONCHAINOS_BALANCE_URL=
   ONCHAINOS_SECURITY_URL=
   ONCHAINOS_QUOTE_URL=
   ONCHAINOS_SIMULATION_URL=
   ONCHAINOS_EXECUTION_URL=
   ```

4. **Log in to Agentic Wallet:**

   ```bash
   onchainos wallet login your-email@example.com
   onchainos wallet status
   ```

5. **Restart OpenClaw** (quit and relaunch) to discover the skill.

## Verify

```bash
ls -la ~/.agents/skills/xlayer-exit-to-stable
```

You should see the skill files such as:

- `SKILL.md`
- `agents/openai.yaml`
- `src/`
- `examples/`

Then ask OpenClaw something like:

- `Check my X Layer wallet`
- `Use the balanced strategy`
- `Scan now`

If installation is working, the skill should start with strategy selection instead of jumping straight to execution.

## Available Workflow

This skill provides a guided X Layer de-risking flow:

- Choose a strategy: `conservative`, `balanced`, `aggressive`, or `custom`
- Tune exit size, target stablecoin, monitoring mode, gas reserve protection, and security checks
- Scan the wallet after the draft policy is ready
- Review a proposed stablecoin exit
- Confirm before execution through Agentic Wallet
- Receive a structured receipt with transaction proof

## Updating

```bash
cd ~/.openclaw/xlayer-exit-to-stable && git pull
```

If the repo path is symlinked into `~/.agents/skills`, updates are available after OpenClaw reloads the skill.

## Uninstalling

```bash
rm ~/.agents/skills/xlayer-exit-to-stable
```

Optionally delete the clone:

```bash
rm -rf ~/.openclaw/xlayer-exit-to-stable
```
