import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

export const OKX_DEV_PORTAL_URL = "https://web3.okx.com/zh-hans/onchainos/dev-portal";

function stripQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}

export function loadDotEnv(dotEnvPath = ".env") {
  const resolvedPath = path.resolve(process.cwd(), dotEnvPath);
  if (!existsSync(resolvedPath)) {
    return;
  }

  const file = readFileSync(resolvedPath, "utf8");
  for (const line of file.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const rawValue = trimmed.slice(separatorIndex + 1).trim();
    if (!key || process.env[key]) {
      continue;
    }

    process.env[key] = stripQuotes(rawValue);
  }
}

export function hasOkxCredentials() {
  return Boolean(
    process.env.OKX_API_KEY &&
      process.env.OKX_SECRET_KEY &&
      process.env.OKX_PASSPHRASE
  );
}

export function hasLiveOnchainConfig() {
  return Boolean(
    hasOkxCredentials() &&
      process.env.ONCHAINOS_QUOTE_URL &&
      process.env.ONCHAINOS_SIMULATION_URL &&
      process.env.ONCHAINOS_EXECUTION_URL
  );
}
