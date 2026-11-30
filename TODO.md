# TODO

Open work and open questions for the viem-first SDK (`@tokenbound/sdk`) and the
new `@tokenbound/ethers` package. Delete items as they land.

## Before the next release

- **Remove `@layerzerolabs/lz-v2-utilities`.** The SDK uses it for one value:
  `Options.newOptions().addExecutorLzReceiveOption(200000, 0).toHex()` in
  `packages/sdk/src/protocol/functions/crossChain.ts`. That value never changes:
  `0x00030100110100000000000000000000000000030d40`. The package pulls about 30
  `@ethersproject/*` packages into every SDK install. Replace the call with the
  constant.
- **Make the CI "no ethers" check catch `@ethersproject`.** It only searches for
  `ethers@`, which is why it missed the item above.
- **Add a license.** No package has a `license` field and the repo has no
  LICENSE file, so no published version has ever had one. The root
  `package.json` says `ISC`, which looks like an `npm init` default rather than
  a decision.
- **Update `.changeset/viem-first-sdk.md`.** It becomes the release notes and is
  now out of date:
  - It says the SDK has no ethers in its dependency graph. That's false until
    the LayerZero item above lands.
  - It gives the tarball as "~80 kB". It is now 52.9 kB.
  - It doesn't say viem is now a peer dependency. npm 7+ and pnpm 8+ add a
    missing peer automatically, but an app whose own viem range falls outside
    ours gets an install error (npm) or a warning (pnpm).
  - It doesn't mention the separate CommonJS types or the tsdown build. The
    ethers build output is now `dist/index.{js,cjs}`.

## Open questions

- **Executor gas is hardcoded at 200,000.** Every cross-chain call asks
  LayerZero for 200k gas on the destination. A plain ETH transfer uses about
  122k. Heavier calls (a swap, a mint) would run out of gas on the destination
  after the origin fee is already paid. Should `gasLimit` be a parameter, with
  200k as the default?
- **What to prove about cross-chain delivery.** The end-to-end tests simulate
  LayerZero's relay, so it can't catch a missing or broken DVN configuration on
  a route. One option: read each route's ULN config from the forks and assert
  that DVNs are set.
- **ESM-only.** Dropping CJS would remove the `.d.cts` output and the risk of
  loading two copies of the SDK in one app. Node 22's `require(esm)` makes this
  more reasonable, but it's still breaking for CJS users on older Node.
- **Release process.**
  - Releases are a manual GitHub release, with no changesets action.
  - `@tokenbound/ethers` depends on `@tokenbound/sdk` through `workspace:^`.
    Under 0.x that becomes `^0.5.x`, so a breaking SDK release that doesn't
    also release ethers leaves ethers users stuck. Consider changesets
    `fixed`/`linked` groups, and a `beta` pre-release channel for this
    refactor.
- **npm trusted publishing.** Releases now get provenance, but publishing still
  uses the long-lived `NPM_ACCESS_TOKEN`. Trusted publishing (OIDC) removes the
  token. It needs npm 11.5+ in CI and a one-time setup on npmjs.com.

## Potential changes

- **Give the ethers suites a fork endpoint locally.** The SDK's `.env.local`
  and `.env.test` point both forks at a dRPC key. The ethers suites load no
  `.env`, so locally they still use the public fallbacks: `eth.drpc.org` for
  mainnet and `mainnet.base.org` for Base. drpc's public rate limit (HTTP 429)
  has failed the pre-commit hook.
  - Fix: add an untracked `packages/ethers/.env.local` with the two
    `VITE_ANVIL_*_FORK_ENDPOINT` values.
  - Sharing the SDK's files through `envDir: "../sdk"` would also load
    `VITE_MAINNET_PRIVATE_KEY` into the ethers tests.
- **Have anvil retry longer after a 429.** Since 2026-11-30, CI and the local
  SDK suites fork through a personal free dRPC key. CI reads it from the
  `VITE_ANVIL_MAINNET_FORK_ENDPOINT` and `VITE_ANVIL_BASE_FORK_ENDPOINT`
  secrets.
  - The key is rate-limited too: 25 requests a second, and about 2.5M a month
    from 2026-12-01. Every run that uses it shares those limits.
  - On 2026-11-30, a pre-commit hook run failed with "You reached free plan
    rate limit" while a CI run was using the key at the same time.
  - PRs from forks don't get secrets, and contributors may not have a key.
    Those runs use the public fallbacks, which have failed CI the same way.
  - Fix: raise anvil's `retries` and `forkRetryBackoff` in
    `createForkInstance` and `createBaseForkInstance`, for every endpoint.
    prool passes both through. Anvil would then wait out the limit instead of
    failing.
  - The fork tests' 5-second timeout would need raising too.
  - Not tried yet.
- **Upgrade local anvil.** Run `foundryup`. The pre-commit hook failed twice on
  an anvil 1.6.0-nightly (April 2026) panic; stable is 1.10.0. Failed fork
  requests may have caused the panics, so upgrading may not be enough. CI
  installs Foundry without pinning a version, so local and CI can differ.
- **Use exact versions in the pnpm catalog.** Some entries are ranges
  (`viem: ~2.58.6`, `vite: ^5.4.21`). The lockfile already fixes what gets
  installed, so this only makes upgrades explicit. It doesn't affect the
  published viem peer range.
- **Set `minimumReleaseAge` in `pnpm-workspace.yaml`.** It refuses package
  versions published too recently, a guard against compromised releases. pnpm 12
  does this by default (one day), but we pin pnpm 10, where it is off.

## Later

- **Recommend a current viem in the READMEs.** The peer minimum is 2.23.0, but
  `npm audit` flags `ws` and `viem` on 2.16, 2.21 and 2.25, and nothing on
  2.58.6. Don't lower the minimum below 2.16.0: older viem signs raw bytes that
  `signMessage` should reject. CI's `viem-minimum` job tests the minimum.
- **Convert the V2 JSON ABIs to `as const` TypeScript.** They are
  `ERC6551RegistryV2.json` and `IERC6551AccountV2.json`. This gives typed ABIs,
  removes tsdown's CommonJS-declaration warning, and stops tsdown pretty-printing
  them (about 6 kB of the tarball).
- **Remove the `as unknown as` casts in the viem actions.** Constraining the
  generic as `client extends Client` removes them.
- **Upgrade tooling.** vitest 1 → 3+ (with vite 6+), husky 8 → 9, and
  `@vitest/coverage-v8` to match.
- **Run `publint` in CI** next to `validate-package-contents.mjs`.
  `@arethetypeswrong/cli` (0.17 and 0.18) currently crashes on these tarballs.
- **Typecheck the example apps in CI**, so a breaking SDK change shows up there.
- **Add an `engines` field** to the published packages, e.g. `node >=18`. Node
  22 is only needed for the tests and doesn't belong there.
- **Report the viem receipt-polling stall upstream.** The fork tests poll
  `getTransactionReceipt`, because `waitForTransactionReceipt` stalls against
  anvil.
