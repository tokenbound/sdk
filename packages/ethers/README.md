# @tokenbound/ethers

Ethers v5 / v6 compatibility layer for the [Tokenbound](https://tokenbound.org) ERC-6551 SDK.

`@tokenbound/sdk` is viem-first. This package adapts it to idiomatic ethers
`Signer` objects, so ethers apps keep working without pulling ethers into the
dependency graph of viem consumers.

```text
@tokenbound/ethers
        ↓
   @tokenbound/sdk
```

All ERC-6551 protocol logic (address derivation, calldata encoding, bytecode
deconstruction) is reused from `@tokenbound/sdk` — nothing is reimplemented here.

## Installation

```bash
npm install @tokenbound/ethers ethers viem
```

<details>
<summary>pnpm / yarn / bun</summary>

```bash
pnpm add @tokenbound/ethers ethers viem
```

```bash
yarn add @tokenbound/ethers ethers viem
```

```bash
bun add @tokenbound/ethers ethers viem
```

</details>

`ethers` and `viem` are peer dependencies. Both ethers v5 and v6 are supported;
the version in use is detected automatically.

Reads (deployment checks, bytecode, `isValidSigner`, ENS) go through the
Provider your signer is already connected to — this package does not build a
second RPC client. **Your signer must be connected to a Provider**; a bare
`new Wallet(privateKey)` can sign but not read.

## Usage

The API mirrors `@tokenbound/sdk`'s `TokenboundClient`, so migrating from
`@tokenbound/sdk` means changing the import and passing a `chain`:

```ts
import { TokenboundClient } from "@tokenbound/ethers"
import { mainnet } from "viem/chains"

const tokenboundClient = new TokenboundClient({
  signer,        // an ethers v5 or v6 Signer
  chain: mainnet,
})

const account = tokenboundClient.getAccount({
  tokenContract: "0x…",
  tokenId: "1",
})

const { txHash } = await tokenboundClient.createAccount({
  tokenContract: "0x…",
  tokenId: "1",
})

await tokenboundClient.transferETH({
  account,
  recipientAddress: "0x…",
  amount: 0.1,
})
```

### Supported methods

`getAccount`, `prepareCreateAccount`, `createAccount`, `prepareExecution`,
`execute`, `prepareExecuteBatch`, `executeBatch`, `prepareLock`, `lock`,
`checkLock`, `prepareExecuteCall` / `executeCall` (legacy V2), `isValidSigner`,
`checkAccountDeployment`, `deconstructBytecode`, `getNFT`, `transferNFT`,
`transferETH`, `transferERC20`, `signMessage`.

`data` must be `0x`-prefixed hex, or `""` for none. Anything else throws before a
transaction is sent.

### Batch calls

`executeBatch` runs several calls from an account in one transaction, in order.
If one reverts, they all do. `prepareExecuteBatch` returns the transaction
without sending it.

```ts
await tokenboundClient.executeBatch({
  account,
  calls: [
    { to: tokenAddress, value: 0n, data: approveData },
    { to: marketAddress, value: 0n, data: buyData },
  ],
})
```

Batches need a V3 account and run on the client's own chain.

### Locking an account

`lock` freezes an account until a time you choose, for example while its NFT is
listed for sale. `checkLock` reports whether it's locked, and until when.
`prepareLock` returns the transaction without sending it.

```ts
await tokenboundClient.lock({
  account,
  lockedUntil: new Date("2027-03-01"),
})

const { isLocked, lockedUntil } = await tokenboundClient.checkLock({ account })
// lockedUntil is a Date while the account is locked, otherwise null
```

- **A lock can't be lifted early.** While locked, the account can't execute,
  change its permissions or overrides, or be locked again, so the end time
  can't be moved either way.
- **It doesn't stop signing.** The owner can still sign for the account, and
  `isValidSigner` still returns `true`. Overrides set before the lock keep
  running.
- `lockedUntil` must be in the future, and at most 365 days after the
  transaction lands. Only the account's owner can lock it.

Locks need a V3 account.

### Execution operations

`execute`, `prepareExecution` and each call in a batch take an optional
`operation`. **Leave it unset.** The default, `CALL`, is right for almost
everything.

| `operation` | What it does | Use it for |
| --- | --- | --- |
| `CALL` (default) | Calls `to` with `data` and `value`. | Transfers, contract calls: nearly everything. |
| `DELEGATECALL` | Runs the code at `to` as the account, through the account's sandbox. | Helper code that has to act as the account. Only use code you trust: it can move anything the account holds. |
| `CREATE` | Deploys `data` as contract creation code, sending it `value`. `to` is ignored. | Deploying a contract from the account. |
| `CREATE2` | Same, but `data` is a 32-byte salt followed by the creation code, which fixes the new address in advance. | A deployment whose address you need to know beforehand. |

Import the values with `import { CALL_OPERATIONS } from "@tokenbound/ethers"`.
Operations other than `CALL` need a V3 account and a call on the client's own
chain. Otherwise they throw.

### Legacy V2 deployments

Pin the legacy ERC-6551 V2 deployment with `version`, or point at a custom
deployment with `implementationAddress` / `registryAddress`:

```ts
import { TokenboundClient } from "@tokenbound/ethers"
import { TBVersion } from "@tokenbound/sdk"

const tokenboundClient = new TokenboundClient({
  signer,
  chain: mainnet,
  version: TBVersion.V2,
})
```

On a V2 deployment, `prepareExecution()`/`execute()` fall back to the legacy
`prepareExecuteCall()`/`executeCall()` encoding, and `isValidSigner()` throws —
matching `@tokenbound/sdk`. Both ERC-6551 V2 and V3 are tested against ethers v5
and v6.

### Version detection

The ethers major is detected once, at construction, and handled internally —
message normalization differs between majors (v6 rejects `ArrayLike<number>`,
v5 accepts it). `detectEthersVersion()` is exported if you need it directly.

```ts
tokenboundClient.getSDKVersion() // this package's version, e.g. "0.1.0"
```

## Limitations

- The signer must be connected to a Provider for any read operation.

- `chain` is required — passing only `chainId` is no longer supported, because
  mapping a chain id to a `Chain` forced every viem chain into consumer bundles.
- `publicClient` and `publicClientRPCUrl` are not accepted. Reads go through the
  signer's provider, so point that at the RPC you want.
- Cross-chain execution needs a LayerZero executor on the origin chain, and the
  destination's executor gas is fixed at 200,000.

See [MIGRATION.md](../../MIGRATION.md) for full migration notes.
