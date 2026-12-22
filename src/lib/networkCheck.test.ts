import { describe, expect, it } from "vitest";
import { findNetworkIssues, type NetworkSettings } from "./networkCheck.js";

const testnet: NetworkSettings = {
  stellarNetwork: "testnet",
  x402Network: "stellar:testnet",
  sorobanRpcUrl: "https://soroban-testnet.stellar.org",
  usdcSacContractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  facilitatorUrl: "https://www.x402.org/facilitator",
};
const mainnet: NetworkSettings = {
  stellarNetwork: "mainnet",
  x402Network: "stellar:pubnet",
  sorobanRpcUrl: "https://rpc.example.com",
  usdcSacContractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  facilitatorUrl: "https://payments.example.com/x402",
  facilitatorApiKey: "key",
};

describe("findNetworkIssues", () => {
  it("accepts complete settings for either network", () => {
    expect(findNetworkIssues(testnet)).toEqual([]);
    expect(findNetworkIssues(mainnet)).toEqual([]);
  });

  it.each([
    ["x402 network", { x402Network: "stellar:testnet" }, /NETWORK must be/],
    ["RPC", { sorobanRpcUrl: testnet.sorobanRpcUrl }, /SOROBAN_RPC_URL/],
    ["missing RPC", { sorobanRpcUrl: "" }, /SOROBAN_RPC_URL/],
    ["USDC contract", { usdcSacContractId: testnet.usdcSacContractId }, /USDC_CONTRACT_ID/],
    ["x402.org", { facilitatorUrl: testnet.facilitatorUrl }, /FACILITATOR_URL/],
    ["testnet service", { facilitatorUrl: "https://a.example/x402/testnet" }, /FACILITATOR_URL/],
  ])("refuses mainnet with a testnet %s", (_name, change, message) => {
    expect(findNetworkIssues({ ...mainnet, ...change }).join()).toMatch(message);
  });

  it("refuses real payments on a testnet server", () => {
    expect(findNetworkIssues({ ...testnet, x402Network: "stellar:pubnet" })).toHaveLength(1);
  });

  it("never sends the key without encryption", () => {
    expect(
      findNetworkIssues({ ...testnet, facilitatorApiKey: "k", facilitatorUrl: "http://a.example" }),
    ).toHaveLength(1);
  });
});
