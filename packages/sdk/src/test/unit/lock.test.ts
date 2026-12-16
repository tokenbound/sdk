// prepareLock / lock / checkLock, without a chain. Writes use an unreachable
// RPC; reads use a stand-in transport that answers isLocked() and lockedUntil().

import {
	createPublicClient,
	createWalletClient,
	custom,
	decodeFunctionData,
	encodeFunctionData,
	encodeFunctionResult,
	type Hex,
	http,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { mainnet } from "viem/chains"
import { describe, expect, it } from "vitest"
import {
	encodeLock,
	erc6551AccountAbiV3,
	TBVersion,
	TokenboundClient,
	toLockStatus,
} from "../../"
import { tokenboundActions } from "../../viem"

const ACCOUNT = "0x1111111111111111111111111111111111111111"
// Has a millisecond part, to show the end time is rounded up to whole seconds.
const LOCKED_UNTIL = new Date("2099-01-01T00:00:00.250Z")
const LOCKED_UNTIL_SECONDS = 4070908801n

const walletClient = createWalletClient({
	chain: mainnet,
	// Nothing listens here: any request fails, so a check that ran too late
	// would surface as a network error rather than the expected message.
	transport: http("http://127.0.0.1:1"),
	account: privateKeyToAccount(
		"0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
	),
})

const selector = (functionName: "isLocked" | "lockedUntil") =>
	encodeFunctionData({ abi: erc6551AccountAbiV3, functionName })

const isLockedResult = (result: boolean) =>
	encodeFunctionResult({
		abi: erc6551AccountAbiV3,
		functionName: "isLocked",
		result,
	})

const lockedUntilResult = (seconds: bigint) =>
	encodeFunctionResult({
		abi: erc6551AccountAbiV3,
		functionName: "lockedUntil",
		result: seconds,
	})

/** A public client whose eth_call answers the two lock reads with fixed data. */
const lockReader = (answers: { isLocked: Hex; lockedUntil: Hex }) =>
	createPublicClient({
		chain: mainnet,
		transport: custom({
			async request({ method, params }) {
				if (method !== "eth_call") throw new Error(`unexpected ${method}`)
				const { data } = (params as [{ data: Hex }])[0]
				if (data === selector("isLocked")) return answers.isLocked
				if (data === selector("lockedUntil")) return answers.lockedUntil
				throw new Error(`unexpected call ${data}`)
			},
		}),
	})

const writeClients = (version?: typeof TBVersion.V2) => [
	{
		name: "TokenboundClient",
		client: new TokenboundClient({ chain: mainnet, walletClient, version }),
	},
	{
		name: "tokenboundActions",
		client: walletClient.extend(tokenboundActions({ version })).tokenbound,
	},
]

const readClients = (answers: { isLocked: Hex; lockedUntil: Hex }) => {
	const publicClient = lockReader(answers)
	return [
		new TokenboundClient({ chain: mainnet, walletClient, publicClient }),
		publicClient.extend(tokenboundActions()).tokenbound,
	]
}

describe.each(writeClients())("$name (V3)", ({ client }) => {
	it("encodes lock with the end time in seconds, rounded up", async () => {
		const preparedLock = await client.prepareLock({
			account: ACCOUNT,
			lockedUntil: LOCKED_UNTIL,
		})

		expect(preparedLock.to).toBe(ACCOUNT)
		expect(preparedLock.value).toBe(0n)
		const { functionName, args } = decodeFunctionData({
			abi: erc6551AccountAbiV3,
			data: preparedLock.data,
		})
		expect(functionName).toBe("lock")
		expect(args).toEqual([LOCKED_UNTIL_SECONDS])
	})

	it("matches the protocol encoder", async () => {
		const params = { account: ACCOUNT, lockedUntil: LOCKED_UNTIL } as const
		expect(await client.prepareLock(params)).toEqual(
			encodeLock(params, { supportsV3: true }),
		)
	})

	it("rejects a time that has already passed, before sending anything", async () => {
		const lockedUntil = new Date(Date.now() - 1000)
		await expect(
			client.prepareLock({ account: ACCOUNT, lockedUntil }),
		).rejects.toThrow(/must be in the future/)
		await expect(
			client.lock({ account: ACCOUNT, lockedUntil }),
		).rejects.toThrow(/must be in the future/)
	})

	it("rejects an invalid date", async () => {
		await expect(
			client.prepareLock({ account: ACCOUNT, lockedUntil: new Date("nope") }),
		).rejects.toThrow(/must be a valid Date/)
	})
})

describe.each(writeClients(TBVersion.V2))("$name (V2)", ({ client }) => {
	it("rejects prepareLock and lock before sending anything", async () => {
		const params = { account: ACCOUNT, lockedUntil: LOCKED_UNTIL } as const
		await expect(client.prepareLock(params)).rejects.toThrow(
			/lock needs a V3 account/,
		)
		await expect(client.lock(params)).rejects.toThrow(/lock needs a V3 account/)
	})

	it("rejects checkLock before reading anything", async () => {
		await expect(client.checkLock({ account: ACCOUNT })).rejects.toThrow(
			/checkLock needs a V3 account/,
		)
	})
})

describe("checkLock", () => {
	it.each(
		readClients({
			isLocked: isLockedResult(true),
			lockedUntil: lockedUntilResult(LOCKED_UNTIL_SECONDS),
		}),
	)("reports a locked account and when the lock ends", async (client) => {
		expect(await client.checkLock({ account: ACCOUNT })).toEqual({
			isLocked: true,
			lockedUntil: new Date(Number(LOCKED_UNTIL_SECONDS) * 1000),
		})
	})

	it.each(
		readClients({
			isLocked: isLockedResult(false),
			lockedUntil: lockedUntilResult(1_700_000_000n),
		}),
	)("reports an expired lock as unlocked, with no end time", async (client) => {
		expect(await client.checkLock({ account: ACCOUNT })).toEqual({
			isLocked: false,
			lockedUntil: null,
		})
	})

	it.each(readClients({ isLocked: "0x", lockedUntil: "0x" }))(
		"reports an account that isn't deployed as unlocked",
		async (client) => {
			expect(await client.checkLock({ account: ACCOUNT })).toEqual({
				isLocked: false,
				lockedUntil: null,
			})
		},
	)
})

describe("toLockStatus", () => {
	it("treats missing return data as unlocked", () => {
		expect(
			toLockStatus({ isLocked: undefined, lockedUntil: undefined }),
		).toEqual({
			isLocked: false,
			lockedUntil: null,
		})
	})

	it("ignores lockedUntil when the contract says the account isn't locked", () => {
		expect(
			toLockStatus({
				isLocked: isLockedResult(false),
				lockedUntil: lockedUntilResult(LOCKED_UNTIL_SECONDS),
			}),
		).toEqual({ isLocked: false, lockedUntil: null })
	})
})
