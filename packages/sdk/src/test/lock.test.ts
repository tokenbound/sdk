// lock / checkLock on a mainnet fork: what the V3 contract does with a lock on
// an account the SDK created. Reverts are checked with eth_call, so a check
// that fails doesn't leave a mined transaction behind for the next test.

import {
	ANVIL_ACCOUNTS,
	ANVIL_CONFIG,
	ANVIL_RPC_URL,
	createForkInstance,
	isAddressMatch,
	RECIPIENT_ADDRESS,
	zora721,
} from "@tokenbound/test-fixtures"
import {
	type Address,
	type BaseError,
	createTestClient,
	createWalletClient,
	decodeErrorResult,
	decodeEventLog,
	encodeFunctionData,
	type Hex,
	http,
	type PublicClient,
	parseEther,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { erc6551AccountAbiV3, TokenboundClient } from "../"
import { getPublicClient } from "./utils"

const TIMEOUT = 120_000
const ONE_DAY = 86_400
const chain = ANVIL_CONFIG.ACTIVE_CHAIN
const NFT = zora721.proxyContractAddress

const owner = privateKeyToAccount(ANVIL_ACCOUNTS[0].privateKey)
const stranger = privateKeyToAccount(ANVIL_ACCOUNTS[1].privateKey)
const walletClient = createWalletClient({
	transport: http(ANVIL_RPC_URL),
	chain,
	account: owner,
})
const testClient = createTestClient({
	transport: http(ANVIL_RPC_URL),
	chain,
	mode: "anvil",
})

describe("lock on a mainnet fork", () => {
	const anvil = createForkInstance()
	let publicClient: PublicClient
	let tokenboundClient: TokenboundClient
	let account: Address
	let undeployed: Address
	let lockedUntil: Date

	async function getReceipt(hash: Hex) {
		const deadline = Date.now() + 60_000
		while (Date.now() < deadline) {
			try {
				return await publicClient.getTransactionReceipt({ hash })
			} catch {
				await new Promise((r) => setTimeout(r, 200))
			}
		}
		throw new Error(`${hash} was not mined`)
	}

	/** The chain's current time, in seconds. Anvil's clock moves in this suite. */
	async function chainTime(): Promise<number> {
		return Number((await publicClient.getBlock()).timestamp)
	}

	/** "ok" if the call succeeds, otherwise the account's custom error name. */
	async function outcome(from: Address, tx: { to: Address; data: Hex }) {
		try {
			await publicClient.call({ account: from, to: tx.to, data: tx.data })
			return "ok"
		} catch (err) {
			const withData = (err as BaseError).walk?.(
				(e) => typeof (e as { data?: unknown }).data === "string",
			) as { data?: Hex } | null
			if (withData?.data) {
				return decodeErrorResult({
					abi: erc6551AccountAbiV3,
					data: withData.data,
				}).errorName
			}
			throw err
		}
	}

	const prepareExecuteFromAccount = () =>
		tokenboundClient.prepareExecution({
			account,
			to: RECIPIENT_ADDRESS,
			value: parseEther("0.01"),
			data: "0x",
		})

	beforeAll(async () => {
		publicClient = getPublicClient({ chain })
		tokenboundClient = new TokenboundClient({
			chain,
			walletClient,
			publicClient,
		})
		await anvil.start()
		// Mainnet gives this Anvil account an EIP-7702 delegation; make it an EOA.
		await testClient.setCode({ address: stranger.address, bytecode: "0x" })

		const mintHash = await walletClient.sendTransaction({
			to: NFT,
			value: 0n,
			data: encodeFunctionData({
				abi: zora721.abi,
				functionName: "purchase",
				args: [2n],
			}),
		})
		const [tokenId, otherTokenId] = (await getReceipt(mintHash)).logs
			.filter((log) => isAddressMatch(log.address, NFT))
			.map((log) => decodeEventLog({ abi: zora721.abi, ...log }))
			.filter((ev) => ev.eventName === "Transfer")
			.map((ev) => (ev.args as { tokenId: bigint }).tokenId.toString())

		const created = await tokenboundClient.createAccount({
			tokenContract: NFT,
			tokenId,
		})
		await getReceipt(created.txHash)
		account = created.account
		await testClient.setBalance({ address: account, value: parseEther("1") })

		undeployed = tokenboundClient.getAccount({
			tokenContract: NFT,
			tokenId: otherTokenId,
		})
	}, TIMEOUT)

	afterAll(async () => {
		await anvil.stop()
	})

	it("reports an account that isn't deployed as unlocked", async () => {
		expect(await publicClient.getCode({ address: undeployed })).toBeUndefined()
		expect(await tokenboundClient.checkLock({ account: undeployed })).toEqual({
			isLocked: false,
			lockedUntil: null,
		})
	})

	it("reports a new account as unlocked", async () => {
		expect(await tokenboundClient.checkLock({ account })).toEqual({
			isLocked: false,
			lockedUntil: null,
		})
	})

	it("only lets the account's owner lock it", async () => {
		const preparedLock = await tokenboundClient.prepareLock({
			account,
			lockedUntil: new Date(((await chainTime()) + ONE_DAY) * 1000),
		})
		expect(await outcome(stranger.address, preparedLock)).toBe("NotAuthorized")
	})

	it("rejects a lock more than 365 days out", async () => {
		const preparedLock = await tokenboundClient.prepareLock({
			account,
			lockedUntil: new Date(((await chainTime()) + 366 * ONE_DAY) * 1000),
		})
		expect(await outcome(owner.address, preparedLock)).toBe(
			"ExceedsMaxLockTime",
		)
	})

	it("locks the account until the given time", async () => {
		lockedUntil = new Date(((await chainTime()) + ONE_DAY) * 1000)
		const txHash = await tokenboundClient.lock({ account, lockedUntil })
		expect((await getReceipt(txHash)).status).toBe("success")

		expect(await tokenboundClient.checkLock({ account })).toEqual({
			isLocked: true,
			lockedUntil,
		})
	})

	it("blocks execute while locked", async () => {
		expect(
			await outcome(owner.address, await prepareExecuteFromAccount()),
		).toBe("AccountLocked")
	})

	it("can't be shortened or extended while locked", async () => {
		for (const changeSeconds of [-3600, ONE_DAY]) {
			const preparedLock = await tokenboundClient.prepareLock({
				account,
				lockedUntil: new Date(lockedUntil.getTime() + changeSeconds * 1000),
			})
			expect(await outcome(owner.address, preparedLock)).toBe("AccountLocked")
		}
	})

	it("still accepts the owner as a valid signer while locked", async () => {
		expect(await tokenboundClient.isValidSigner({ account })).toBe(true)
	})

	it("unlocks once the time passes", async () => {
		await testClient.increaseTime({ seconds: ONE_DAY + 1 })
		await testClient.mine({ blocks: 1 })

		expect(await tokenboundClient.checkLock({ account })).toEqual({
			isLocked: false,
			lockedUntil: null,
		})
		expect(
			await outcome(owner.address, await prepareExecuteFromAccount()),
		).toBe("ok")
	})
})
