import { BagsSDK, WRAPPED_SOL_MINT } from "@bagsfm/bags-sdk";
import { Connection } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { Socket } from "node:net";

Socket.prototype.connect = () => { throw new Error("Unexpected network access in launch test"); };
const sdk = new BagsSDK("test", new Connection("http://localhost:8899"));
const launch = Object.getPrototypeOf(sdk.tokenLaunch);
launch.getLaunchOptions = async () => ({
  transactionFormat: "v1",
  launchProtocols: [{
    launchProtocol: "raydium", enabled: true, maxFeeClaimers: 100,
    quoteTokens: [{ mint: WRAPPED_SOL_MINT.toBase58(), modes: [] }], modes: [],
  }],
  feeClaimerPlatforms: ["twitter"],
  payoutPlatforms: [],
});
launch.launch = async (request) => {
  writeFileSync(join(homedir(), "request.json"), JSON.stringify(request));
  return { launch: { tokenMint: request.tokenMint.toBase58() }, feeShare: {} };
};
launch.signAndSendLaunch = async () => ["config-signature", "launch-signature"];
