import { readFile } from "node:fs/promises";
import process from "node:process";
import {
  HttpOnchainClient,
  OnchainCliClient,
  analyzePortfolioRisk,
  planExitToStable,
  simulateExit,
  executeExit,
  generateExitReport,
  handleSkillTurn
} from "./index.js";
import { hasLiveOnchainConfig, loadDotEnv } from "./env.js";

async function loadJson(filePath) {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw);
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function parseFlag(name) {
  return process.argv.includes(name);
}

function parseOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index === process.argv.length - 1) {
    return fallback;
  }
  return process.argv[index + 1];
}

async function main() {
  loadDotEnv();

  const [, , command, walletPath, policyPath] = process.argv;

  if (!command) {
    throw new Error("Usage: node src/cli.js <analyze|plan|simulate|execute|turn> <wallet-json> [policy-json]");
  }

  const walletSnapshot = walletPath ? await loadJson(walletPath) : {};
  const policy = policyPath ? await loadJson(policyPath) : undefined;
  const provider = parseOption("--provider");
  const client =
    provider === "http"
      ? new HttpOnchainClient()
      : provider === "cli" || parseFlag("--live")
        ? new OnchainCliClient()
        : hasLiveOnchainConfig()
          ? new HttpOnchainClient()
          : undefined;

  if (command === "turn") {
    const message = parseOption("--message", "");
    const sessionPath = parseOption("--session-file");
    const session = sessionPath ? await loadJson(sessionPath) : {};
    printJson(await handleSkillTurn({ message, session, policy, walletSnapshot, client, provider }));
    return;
  }

  if (!walletPath) {
    throw new Error("Usage: node src/cli.js <analyze|plan|simulate|execute|turn> <wallet-json> [policy-json]");
  }

  if (command === "analyze") {
    printJson(await analyzePortfolioRisk({ walletSnapshot, policy, client }));
    return;
  }

  const symbol = parseOption("--symbol");
  const exitPercent = Number(parseOption("--exit-percent", "50"));
  const plan = await planExitToStable({ walletSnapshot, policy, symbol, exitPercent, client });

  if (command === "plan") {
    printJson(plan);
    return;
  }

  const simulation = await simulateExit({ plan, client });
  if (command === "simulate") {
    printJson({ plan, simulation });
    return;
  }

  if (command === "execute") {
    const execution = await executeExit({
      plan,
      policy,
      client,
      force: parseFlag("--force")
    });
    const analysis = await analyzePortfolioRisk({ walletSnapshot, policy, client });
    const report = await generateExitReport({ analysis, plan, simulation, execution });
    printJson({ plan, simulation, execution, report });
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
