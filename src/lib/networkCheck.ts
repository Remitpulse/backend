export interface NetworkSettings {
  stellarNetwork: "testnet" | "mainnet";
  x402Network: string;
  sorobanRpcUrl: string;
  usdcSacContractId: string;
  facilitatorUrl: string;
  facilitatorApiKey?: string;
}

const MAINNET_USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

/**
 * Lists reasons the server must not start. Real money is involved on mainnet, so
 * a half-switched configuration is an error rather than a warning.
 */
export function findNetworkIssues(s: NetworkSettings): string[] {
  const issues: string[] = [];

  if (s.facilitatorApiKey && !s.facilitatorUrl.startsWith("https://")) {
    issues.push("FACILITATOR_API_KEY is set, so FACILITATOR_URL must use https.");
  }

  if (s.stellarNetwork !== "mainnet") {
    if (s.x402Network === "stellar:pubnet") {
      issues.push("NETWORK is stellar:pubnet but STELLAR_NETWORK is testnet.");
    }
    return issues;
  }

  if (s.x402Network !== "stellar:pubnet") {
    issues.push("STELLAR_NETWORK is mainnet, so NETWORK must be stellar:pubnet.");
  }
  if (!s.sorobanRpcUrl || /testnet|futurenet/i.test(s.sorobanRpcUrl)) {
    issues.push("SOROBAN_RPC_URL must be set to a mainnet RPC provider.");
  }
  if (s.usdcSacContractId !== MAINNET_USDC) {
    issues.push("USDC_CONTRACT_ID is not the mainnet USDC contract.");
  }
  if (/(^|\.)x402\.org(\/|$)/i.test(s.facilitatorUrl.replace(/^https?:\/\//i, "")) || /testnet/i.test(s.facilitatorUrl)) {
    issues.push("FACILITATOR_URL points to a testnet payment service. Set a mainnet one.");
  }
  return issues;
}
