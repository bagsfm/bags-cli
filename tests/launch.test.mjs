import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Keypair } from "@solana/web3.js";

test("a noninteractive launch preserves the mint, partner and creator's remainder", (t) => {
  const home = mkdtempSync(join(tmpdir(), "bags-launch-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".config", "bags");
  const signer = Keypair.generate();
  const wallet = signer.publicKey.toBase58();
  const mint = Keypair.generate().publicKey.toBase58();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "credentials.json"), JSON.stringify({ apiKey: "test", walletAddress: wallet }));
  writeFileSync(join(dir, "keypair.json"), JSON.stringify([...signer.secretKey]));

  const args = [
    "--import", "./tests/launch-fixture.mjs", "dist/index.js", "--json", "launch", "create",
    "--skip-confirm", "--protocol", "raydium", "--token-mint", mint,
    "--name", "Test", "--symbol", "TEST", "--metadata-uri", "https://example.org/token.json",
    "--fee-claimers", '[{"provider":"twitter","username":"creator","bps":3000}]', "--partner-ref-code", "test",
  ];
  const result = spawnSync(process.execPath, args, { encoding: "utf8", env: { HOME: home }, timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  const request = JSON.parse(readFileSync(join(home, "request.json"), "utf8"));
  assert.equal(request.tokenMint, mint);
  assert.equal(request.initialBuyAmount, "0");
  assert.deepEqual(request.partner, { refCode: "test" });
  assert.deepEqual(request.feeClaimers, [{ wallet, bps: 7000 }, { platform: "twitter", username: "creator", bps: 3000 }]);
  assert.equal(JSON.parse(result.stdout).signature, "launch-signature");
});
