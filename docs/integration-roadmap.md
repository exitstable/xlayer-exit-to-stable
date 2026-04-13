# Integration Roadmap

The current MVP ships with a mock adapter so the Skill loop can be demonstrated without external credentials.

## Next Integration Step

Replace `MockOnchainClient` with `HttpOnchainClient` and wire these responsibilities:

- `resolvePositions`
  Use Agentic Wallet or Wallet API balance endpoints for the X Layer wallet snapshot.
- `checkTokenSecurity`
  Call the Security module before allowing execution.
- `quoteSwap`
  Call a DEX quote endpoint for the chosen route into the target stablecoin.
- `simulateSwap`
  Use Onchain Gateway or the transaction execution layer for a preflight simulation.
- `executeSwap`
  Submit the signed transaction through the Agentic Wallet / Gateway path.

## Recommended Demo Progression

1. Local mock demo
2. Read-only live wallet analysis
3. Live quote + simulation
4. Full live execution with a low-value test position on X Layer

## Current Local Requirements

- `.env` with `OKX_API_KEY`, `OKX_SECRET_KEY`, and `OKX_PASSPHRASE`
- `Agentic Wallet` logged in locally for any real execution path
- Mapped live URLs for quote, simulation, and execution

Until those live URLs are filled, the CLI will keep working through the mock adapter.

## Available Live Paths

- `OnchainCliClient`
  Uses the local `onchainos` binary, current login session, and Agentic Wallet. Best fit for the current hackathon MVP.
- `HttpOnchainClient`
  Uses explicit HTTP endpoints from `.env`. Best when you want a pure service integration without depending on the local CLI.

## API Boundary

The engine does not assume a specific HTTP response format from OKX services. The adapter converts provider responses into the project's internal shape. That keeps the risk logic stable while the integration layer evolves.
