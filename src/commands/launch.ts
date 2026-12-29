import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  ApiError,
  deriveBagsFeeShareV2PartnerConfigPda,
  WRAPPED_SOL_MINT,
  type LaunchClaimerPlatform,
  type LaunchFeeClaimerParam,
  type LaunchParams,
  type LaunchPayoutPlatform,
  type LaunchProtocol,
} from "@bagsfm/bags-sdk";
import { PublicKey } from "@solana/web3.js";
import { Command } from "commander";
import { wrapAction } from "../lib/command.js";
import { printData } from "../lib/output.js";
import { flagOrPrompt, optionalFlagOrPrompt, promptConfirm, promptOneOf } from "../lib/prompt.js";
import { getSdkContext } from "../lib/sdk.js";
import { getLocalSigner } from "../lib/signer.js";
import { signAndSend } from "../lib/tx.js";
import chalk from "chalk";
import { confirm, input, select } from "@inquirer/prompts";
import { shortAddress } from "../utils/format.js";

type Platform = LaunchClaimerPlatform | LaunchPayoutPlatform;
const TOTAL_BPS = 10000;

type FeeClaimerInput = {
  provider?: Platform;
  platform?: Platform;
  username?: string;
  wallet?: string;
  bps: number;
};

type LaunchCreateOptions = {
  name?: string;
  symbol?: string;
  description?: string;
  imageUrl?: string;
  image?: string;
  twitter?: string;
  website?: string;
  telegram?: string;
  protocol?: LaunchProtocol;
  mode?: string;
  quoteMint?: string;
  metadataUri?: string;
  initialBuy?: string | number;
  feeClaimers?: string | FeeClaimerInput[];
  partnerRefCode?: string;
  manager?: string;
  tokenMint?: string;
  tipWallet?: string;
  tipLamports?: string | number;
  partner?: string;
  partnerConfig?: string;
  skipConfirm?: boolean;
};

type FeedOptions = { limit?: number };
type MintOptions = { mint?: string };
type ClaimVaultOptions = { kind?: string; wallet?: string; quoteMint?: string; skipConfirm?: boolean };
type VaultClaimablesOptions = { wallet?: string };
type GetLaunchBulkOptions = { mints?: string };
type GetLaunchOptions = { mint?: string };
type DammV2LaunchesOptions = { limit?: number; quoteMint?: string; cursor?: string };

function parseFeeClaimers(raw: string | FeeClaimerInput[], launcher: PublicKey): LaunchFeeClaimerParam[] {
  const entries: FeeClaimerInput[] = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(entries)) throw new Error("--fee-claimers must be a JSON array.");
  let remaining = TOTAL_BPS;
  const claimers = entries.map((entry): LaunchFeeClaimerParam => {
    if (!Number.isInteger(entry?.bps) || entry.bps <= 0 || entry.bps > remaining) {
      throw new Error("Fee shares must be positive integers totaling at most 10000 bps.");
    }
    remaining -= entry.bps;
    const { wallet, username, bps, provider, platform = provider } = entry;
    if (wallet && !platform && !username) return { wallet: new PublicKey(wallet), bps };
    if (!wallet && username && platform && (!provider || provider === platform)) {
      return { platform, username, bps };
    }
    throw new Error("Each fee claimer needs a wallet or a platform and username.");
  });
  if (remaining) {
    const creator = claimers.find((c) => "wallet" in c && c.wallet.equals(launcher));
    if (creator) creator.bps += remaining;
    else claimers.unshift({ wallet: launcher, bps: remaining });
  }
  return claimers;
}

function rawAmount(value: string | number, flag: string): string {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`--${flag} must be a non-negative safe integer.`);
  }
  return String(Number(value));
}

async function imageFile(path: string): Promise<File> {
  const types: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
  };
  const type = types[extname(path).toLowerCase()];
  if (!type) throw new Error("Use a PNG, JPEG, GIF or WebP image.");
  return new File([await readFile(path)], basename(path), { type });
}

function formatClaimerLabel(claimer: FeeClaimerInput): string {
  return claimer.wallet
    ? `wallet:${shortAddress(claimer.wallet)}`
    : `${claimer.provider}:${claimer.username}`;
}

function printClaimerSummary(claimers: FeeClaimerInput[]): void {
  const usedBps = claimers.reduce((s, c) => s + c.bps, 0);
  console.log(chalk.dim("\n  Fee claimers:"));
  claimers.forEach((c, i) => {
    const label = formatClaimerLabel(c);
    console.log(`    ${i + 1}. ${label.padEnd(28)} ${(c.bps / 100).toFixed(2)}%`);
  });
  console.log(chalk.dim(`  Creator keeps: ${((TOTAL_BPS - usedBps) / 100).toFixed(2)}%\n`));
}

async function buildFeeClaimersInteractive(
  platforms: Platform[],
  maxClaimers: number,
  launcher: string,
): Promise<FeeClaimerInput[]> {
  const claimers: FeeClaimerInput[] = [];
  let usedBps = 0;

  while (claimers.length < maxClaimers && usedBps < TOTAL_BPS) {
    const remaining = TOTAL_BPS - usedBps;
    const assignRemainder = claimers.length + 1 === maxClaimers && !claimers.some((c) => c.wallet === launcher);
    const add = await confirm({
      message: assignRemainder
        ? `One slot left. Give all remaining ${remaining} bps to another claimer? Choose No to keep them for the creator.`
        : claimers.length
          ? "Add another fee claimer?"
          : "Share fees with others?",
      default: claimers.length > 0 && !assignRemainder,
    });
    if (!add) break;

    console.log(chalk.dim(`\n  Adding fee claimer ${claimers.length + 1}/${maxClaimers} (${remaining} BPS remaining)`));

    const type = await select({
      message: "Claimer type:",
      choices: [
        { name: "Social media account", value: "social" as const },
        { name: "Direct wallet address", value: "wallet" as const },
      ],
    });

    let claimer: Omit<FeeClaimerInput, "bps">;

    if (type === "social") {
      const provider = await select({
        message: "Platform:",
        choices: platforms.map((p) => ({ name: p, value: p })),
      });
      const username = await input({ message: "Username:" });
      if (!username.trim()) {
        throw new Error("Username is required.");
      }
      claimer = { provider, username: username.trim() };
    } else {
      const wallet = await input({ message: "Wallet address:" });
      if (!wallet.trim()) {
        throw new Error("Wallet address is required.");
      }
      claimer = { wallet: new PublicKey(wallet.trim()).toBase58() };
    }

    const bps = assignRemainder ? remaining : await inputBps(remaining);
    claimers.push({ ...claimer, bps });
    usedBps += bps;
    printClaimerSummary(claimers);
  }

  return claimers;
}

async function inputBps(remaining: number): Promise<number> {
  const raw = await input({
    message: `Basis points (1-${remaining}, e.g. 3000 = 30%):`,
    validate: (val) => {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1 || n > remaining) {
        return `Enter a whole number between 1 and ${remaining}.`;
      }
      return true;
    },
  });
  return Number(raw);
}

export function registerLaunchCommands(program: Command): void {
  const launch = program.command("launch").description("Token launch flows");

  launch
    .command("options")
    .description("List enabled protocols, quotes, modes and fee recipients")
    .action(
      wrapAction(async () => {
        const { sdk } = await getSdkContext();
        console.log(JSON.stringify(await sdk.tokenLaunch.getLaunchOptions(), null, 2));
      }),
    );

  launch
    .command("create")
    .description("Create and launch a token")
    .option("--protocol <meteora|raydium>", "Launch protocol", "meteora")
    .option("--mode <id>", "Meteora mode ID from launch options")
    .option("--quote-mint <address>", "Meteora quote mint (default SOL)")
    .option("--token-mint <address>", "Resume a reserved launch with the same inputs")
    .option("--name <name>", "Token name")
    .option("--symbol <symbol>", "Token symbol")
    .option("--description <description>", "Token description")
    .option("--image-url <url>", "Image URL")
    .option("--metadata-uri <url>", "Existing metadata URI instead of an image")
    .option("--image <path>", "Image file path")
    .option("--twitter <url>", "Twitter URL")
    .option("--website <url>", "Website URL")
    .option("--telegram <url>", "Telegram URL")
    .option("--initial-buy <amount>", "Raw quote units (lamports for SOL)")
    .option("--manager <address>", "Fee share manager")
    .option("--tip-wallet <address>", "Tip recipient")
    .option("--tip-lamports <amount>", "Tip in lamports")
    .option("--fee-claimers <json>", "JSON fee splits in bps (launcher receives the remainder)")
    .option("--partner <pubkey>", "Partner wallet")
    .option("--partner-ref-code <code>", "Partner referral code or @username")
    .option("--partner-config <pubkey>", "Check an existing partner PDA against --partner")
    .option("--skip-confirm", "Skip final confirmation")
    .action(
      wrapAction(async (command, options: LaunchCreateOptions) => {
        const [major, minor] = process.versions.node.split(".").map(Number);
        if (major < 22 || (major === 22 && minor < 13) || (major === 23 && minor < 5)) {
          throw new Error("Use Node.js 22.13+ on the 22.x line or 23.5 and newer.");
        }
        const { sdk } = await getSdkContext();
        const { keypair } = await getLocalSigner();
        const wallet = keypair.publicKey;
        const available = await sdk.tokenLaunch.getLaunchOptions();
        const protocol = available.launchProtocols.find((p) => p.launchProtocol === options.protocol);
        if (!protocol?.enabled || available.transactionFormat !== "v1") {
          throw new Error("Launch protocol unavailable. Check bags launch options.");
        }
        if (protocol.launchProtocol === "raydium" && (options.mode || options.quoteMint)) {
          throw new Error("--mode and --quote-mint are Meteora only.");
        }
        const quoteMint = options.quoteMint ? new PublicKey(options.quoteMint) : WRAPPED_SOL_MINT;
        const quote = protocol.quoteTokens.find((q) => q.mint === quoteMint.toBase58());
        const mode =
          protocol.launchProtocol === "meteora"
            ? (options.mode ?? protocol.modes.find((m) => m.default)?.id)
            : undefined;
        if (!quote || (protocol.launchProtocol === "meteora" && (!mode || !quote.modes.includes(mode)))) {
          throw new Error("Choose a supported quote and --mode from bags launch options.");
        }
        const partner = options.partner ? new PublicKey(options.partner) : undefined;
        if (partner && options.partnerRefCode) throw new Error("Choose --partner or --partner-ref-code.");
        if (
          options.partnerConfig &&
          (!partner || !deriveBagsFeeShareV2PartnerConfigPda(partner).equals(new PublicKey(options.partnerConfig)))
        ) {
          throw new Error("--partner-config must match --partner.");
        }
        if (!!options.tipWallet !== (options.tipLamports !== undefined)) {
          throw new Error("Supply --tip-wallet and --tip-lamports together.");
        }

        const interactive = process.stdin.isTTY && options.skipConfirm !== true;
        if (
          !interactive &&
          (!options.name ||
            !options.symbol ||
            (!options.description && !options.metadataUri) ||
            !(options.image || options.imageUrl || options.metadataUri))
        ) {
          throw new Error(
            "Provide --name, --symbol and either --metadata-uri or --description with --image or --image-url.",
          );
        }
        const name = await flagOrPrompt(options.name, "Token name:");
        const symbol = (await flagOrPrompt(options.symbol, "Token symbol:")).toUpperCase().replace(/^\$/, "");
        const source = await promptOneOf(
          { imageUrl: options.imageUrl, image: options.image, metadataUri: options.metadataUri },
          { imageUrl: "Image URL", image: "Image file path", metadataUri: "Metadata URI" },
          { imageUrl: "Image URL:", image: "Image file path:", metadataUri: "Metadata URI:" },
        );
        const description =
          source.key === "metadataUri"
            ? options.description
            : await flagOrPrompt(options.description, "Token description:");
        const isSol = quoteMint.equals(WRAPPED_SOL_MINT);
        const buy =
          options.initialBuy ??
          (interactive
            ? await input({ message: "Initial buy (raw quote units):", default: isSol ? "10000000" : "0" })
            : "0");
        const recipients =
          options.feeClaimers ??
          (interactive
            ? await buildFeeClaimersInteractive(available.feeClaimerPlatforms, protocol.maxFeeClaimers, wallet.toBase58())
            : []);
        const feeClaimers = parseFeeClaimers(recipients, wallet);
        if (feeClaimers.length > protocol.maxFeeClaimers)
          throw new Error("Too many fee claimers including the creator.");

        const payouts: Platform[] = available.payoutPlatforms;
        const socials: Platform[] = available.feeClaimerPlatforms;
        for (const claimer of feeClaimers) {
          if ("wallet" in claimer || socials.includes(claimer.platform)) continue;
          if (!payouts.includes(claimer.platform)) throw new Error(`Unknown platform: ${claimer.platform}`);
          if (!protocol.payout || !isSol || feeClaimers.length !== 1) {
            throw new Error("Cash payouts require a single 10000 bps recipient on Meteora with SOL.");
          }
        }

        const params: LaunchParams = {
          launchProtocol: protocol.launchProtocol,
          wallet,
          mode,
          feeClaimers,
          quoteMint: options.quoteMint ? quoteMint : undefined,
          initialBuyAmount: rawAmount(buy, "initial-buy"),
          tokenMint: options.tokenMint ? new PublicKey(options.tokenMint) : undefined,
          manager: options.manager ? new PublicKey(options.manager) : undefined,
          partner: partner
            ? { wallet: partner }
            : options.partnerRefCode
              ? { refCode: options.partnerRefCode }
              : undefined,
          tip: options.tipWallet
            ? {
                wallet: new PublicKey(options.tipWallet),
                lamports: Number(rawAmount(options.tipLamports!, "tip-lamports")),
              }
            : undefined,
          image: source.key === "image" ? await imageFile(source.value) : undefined,
          token: {
            name,
            symbol,
            description,
            imageUrl: source.key === "imageUrl" ? source.value : undefined,
            metadataUri: source.key === "metadataUri" ? source.value : undefined,
            twitter: interactive
              ? await optionalFlagOrPrompt(options.twitter, "Twitter URL (optional):")
              : options.twitter,
            website: interactive
              ? await optionalFlagOrPrompt(options.website, "Website URL (optional):")
              : options.website,
            telegram: interactive
              ? await optionalFlagOrPrompt(options.telegram, "Telegram URL (optional):")
              : options.telegram,
          },
        };

        if (options.skipConfirm !== true) {
          const summary = JSON.stringify({ ...params, image: options.image }, null, 2);
          if (
            !(await promptConfirm(
              `Launch ${name} (${symbol})? Review the request (amounts in raw units):\n${summary}\nProceed?`,
            ))
          )
            return;
        }

        let mint = options.tokenMint;
        try {
          const plan = await sdk.tokenLaunch.launch(params);
          if (mint && plan.launch.tokenMint !== mint) throw new Error("Resume mint mismatch.");
          mint = plan.launch.tokenMint;
          console.error(`Reserved mint: ${mint}`);
          const signatures = await sdk.tokenLaunch.signAndSendLaunch(plan, keypair);
          await printData(command, {
            tokenMint: mint,
            metadataUrl: plan.launch.metadataUri,
            configKey: plan.feeShare.config,
            signature: signatures.at(-1),
            signatures,
          });
        } catch (error) {
          if (error instanceof ApiError) mint ??= error.data?.tokenMint;
          if (mint)
            console.error(`Check the launch status before retrying with the same inputs and --token-mint ${mint}.`);
          throw error;
        }
      }),
    );

  launch
    .command("feed")
    .description("Get token launch feed")
    .option("--limit <n>", "Number of items", Number)
    .action(
      wrapAction(async (command, options: FeedOptions) => {
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).state.getTokenLaunchFeed({ limit: options.limit ?? 20 });
        await printData(command, result);
      }),
    );

  launch
    .command("damm-v2-launches")
    .description("Get confirmed DAMM v2 direct launches")
    .option("--limit <n>", "Number of items", Number)
    .option("--quote-mint <address>", "Filter by quote mint")
    .option("--cursor <id>", "Pagination cursor from a previous response's nextCursor")
    .action(
      wrapAction(async (command, options: DammV2LaunchesOptions) => {
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).tokenLaunch.getDammV2Launches({
          limit: options.limit,
          quoteMint: options.quoteMint ? new PublicKey(options.quoteMint) : undefined,
          cursor: options.cursor,
        });
        await printData(command, result);
      }),
    );

  launch
    .command("creators")
    .description("Get creators for a token mint")
    .option("--mint <address>", "Token mint")
    .action(
      wrapAction(async (command, options: MintOptions) => {
        const mint = new PublicKey(await flagOrPrompt(options.mint, "Token mint:"));
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).state.getTokenCreators(mint);
        await printData(command, result);
      }),
    );

  launch
    .command("get")
    .description("Get a token launch by mint")
    .option("--mint <address>", "Token mint")
    .action(
      wrapAction(async (command, options: GetLaunchOptions) => {
        const mint = new PublicKey(await flagOrPrompt(options.mint, "Token mint:"));
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).tokenLaunch.getTokenLaunch(mint);
        await printData(command, result);
      }),
    );

  launch
    .command("get-bulk")
    .description("Get token launches for up to 100 mints")
    .option("--mints <addresses>", "Comma-separated token mints (1-100, unique)")
    .action(
      wrapAction(async (command, options: GetLaunchBulkOptions) => {
        const mintsInput = await flagOrPrompt(options.mints, "Token mints (comma-separated):");
        const mints = mintsInput
          .split(",")
          .map((mint) => mint.trim())
          .filter(Boolean)
          .map((mint) => new PublicKey(mint));
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).tokenLaunch.getTokenLaunchesBulk(mints);
        await printData(command, result);
      }),
    );

  launch
    .command("damm-v2-supported-quote-tokens")
    .description("Legacy DAMM v2 quotes (use launch options for new tokens)")
    .action(
      wrapAction(async (command) => {
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).tokenLaunch.getDammV2SupportedQuoteTokens();
        await printData(command, result);
      }),
    );

  launch
    .command("damm-v2-vault-claimables")
    .description("Get partner/deployer DAMM v2 vault balances for a wallet")
    .option("--wallet <address>", "Partner/deployer wallet")
    .action(
      wrapAction(async (command, options: VaultClaimablesOptions) => {
        const wallet = new PublicKey(await flagOrPrompt(options.wallet, "Wallet:"));
        const { sdk } = await getSdkContext();
        const result = await (sdk as any).tokenLaunch.getDammV2VaultClaimables(wallet);
        await printData(command, result);
      }),
    );

  launch
    .command("damm-v2-create-transaction", { hidden: true })
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() => {
      throw new Error("Direct DAMM v2 launches were retired. Use bags launch create --protocol meteora for a bonding curve.");
    });

  launch
    .command("damm-v2-claim-vault")
    .description("Claim a partner/deployer DAMM v2 vault to the local wallet")
    .option("--kind <partner|deployer>", "Which aggregate vault to sweep")
    .option("--quote-mint <address>", "Quote mint of the vault to sweep")
    .option("--skip-confirm", "Skip confirmation")
    .action(
      wrapAction(async (command, options: ClaimVaultOptions) => {
        const { sdk, connection } = await getSdkContext();
        const { keypair, commitment } = await getLocalSigner();

        const kindInput = await flagOrPrompt(options.kind, "Vault kind (partner/deployer):");
        if (kindInput !== "partner" && kindInput !== "deployer") {
          throw new Error("Kind must be 'partner' or 'deployer'.");
        }
        const quoteMint = new PublicKey(await flagOrPrompt(options.quoteMint, "Quote mint:"));

        if (!options.skipConfirm) {
          const ok = await promptConfirm(`Claim ${kindInput} vault for ${keypair.publicKey.toBase58()} (quote mint ${quoteMint.toBase58()})?`);
          if (!ok) return;
        }

        const { transaction, claimable } = await (sdk as any).tokenLaunch.claimDammV2Vault({
          kind: kindInput,
          wallet: keypair.publicKey,
          quoteMint,
        });
        const signature = await signAndSend(connection, commitment, transaction, keypair);
        await printData(command, { signature, claimable });
      }),
    );
}
