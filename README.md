# @bagsfm/bags-cli

[![npm version](https://badge.fury.io/js/@bagsfm%2Fbags-cli.svg)](https://badge.fury.io/js/@bagsfm%2Fbags-cli)
[![npm downloads](https://img.shields.io/npm/dm/@bagsfm/bags-cli.svg)](https://www.npmjs.com/package/@bagsfm/bags-cli)
[![license](https://img.shields.io/npm/l/@bagsfm/bags-cli.svg)](https://github.com/bagsfm/bags-cli/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Solana](https://img.shields.io/badge/Solana-9945FF?logo=solana&logoColor=white)](https://solana.com/)

CLI for Bags authentication, trading, launches, fees, and configuration.

## Install

Use Node.js 22.13+ on the 22.x line or 23.5 and newer.

```bash
npm i -g @bagsfm/bags-cli
```

Or run without global install:

```bash
npx @bagsfm/bags-cli --help
```

After installation, use:

```bash
bags --help
```

## Quick Start

Run the setup wizard to configure RPC, import your wallet, and authenticate in one step:

```bash
bags setup
```

Or pass flags for non-interactive use:

```bash
bags setup --rpc-url https://my-rpc.example.com --private-key <base58_or_int_array>
```

The wizard accepts private keys as **base58** or **int array** format (auto-detected).

Once set up, verify everything is working:

```bash
bags auth status
bags wallet balance
```

## Command Groups

- `bags setup` - first-run wizard (RPC, wallet import, auth)
- `bags auth` - agent wallet signature authentication and credential storage
- `bags wallet` - local keypair management
- `bags fees` - list and claim fees, plus fee analytics endpoints
- `bags trade` - get quotes and execute swaps
- `bags launch` - full token launch workflow
- `bags config` - fee share config creation/update/admin transfer
- `bags partner` - partner config and claim flows
- `bags pool` - pool lookup endpoints
- `bags dexscreener` - check/create/pay Dexscreener orders
- `bags settings` - CLI defaults (`rpcUrl`, commitment, output mode)

## Interactive + Flags

Commands are interactive by default and every prompt can be overridden with flags.  
For example:

```bash
bags trade quote \
  --input-mint So11111111111111111111111111111111111111112 \
  --output-mint <TOKEN_MINT> \
  --amount 1000000 \
  --slippage-mode auto
```

## Launch a token

Check available protocols and review the request before confirming.

```bash
bags launch options
bags launch create --protocol raydium --name "My Token" --symbol COIN \
  --description "My token" --image-url https://example.com/coin.png \
  --initial-buy 10000000 --fee-claimers '[{"platform":"twitter","username":"creator","bps":5000}]'
```

Replace the image URL and handle. The launcher receives any unallocated basis points. Use `--partner` or `--partner-ref-code` for partner fees.

Meteora is the default protocol. For a custom pair, pass `--quote-mint` and a supported `--mode` ID. The initial buy uses raw quote units, or lamports for SOL. With `--skip-confirm`, omitting it means no initial buy.

If interrupted, check the mint before resuming. Repeat the same command with `--token-mint <reserved-mint>` to continue an unfinished launch.

## Configuration Files

Stored under `~/.config/bags/`:

- `keypair.json`
- `credentials.json`
- `config.json`

The CLI writes these files with restrictive permissions (`0600`).

## Build From Source

```bash
npm install
npm run typecheck
npm run build
node dist/index.js --help
```
