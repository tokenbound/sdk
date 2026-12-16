// executeBatch / prepareExecuteBatch, with a local account and an unreachable
// RPC so nothing touches the network.

import {
	createWalletClient,
	decodeFunctionData,
	http,
	parseEther,
	zeroAddress,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { mainnet } from "viem/chains"
import { describe, expect, it } from "vitest"
import {
	type BatchCall,
	CALL_OPERATIONS,
	encodeExecuteBatch,
	erc6551AccountAbiV3,
	TBVersion,
	TokenboundClient,
} from "../../"
import { tokenboundActions } from "../../viem"

const walletClient = createWalletClient({
	chain: mainnet,
	// Nothing listens here: any request fails, so a check that ran too late
	// would surface as a network error rather than the expected message.
	transport: http("http://127.0.0.1:1"),
	account: privateKeyToAccount(
		"0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
	),
})

const ACCOUNT = "0x1111111111111111111111111111111111111111"

const calls = [
	{
		to: "0x2222222222222222222222222222222222222222",
		value: parseEther("0.1"),
		data: "0x",
	},
	{
		to: zeroAddress,
		value: 0n,
		data: "0x6080604052348015600e575f5ffd5b50",
		operation: CALL_OPERATIONS.CREATE,
	},
] as const satisfies readonly BatchCall[]

const decodeBatch = (data: `0x${string}`) => {
	const { functionName, args } = decodeFunctionData({
		abi: erc6551AccountAbiV3,
		data,
	})
	expect(functionName).toBe("executeBatch")
	return (args as readonly unknown[])[0]
}

const clients = (version?: typeof TBVersion.V2) => [
	{
		name: "TokenboundClient",
		client: new TokenboundClient({ chain: mainnet, walletClient, version }),
	},
	{
		name: "tokenboundActions",
		client: walletClient.extend(tokenboundActions({ version })).tokenbound,
	},
]

describe.each(clients())("$name (V3)", ({ client }) => {
	it("encodes every call in order, defaulting each operation to CALL", async () => {
		const preparedBatch = await client.prepareExecuteBatch({
			account: ACCOUNT,
			calls,
		})

		// The account pays each call's value from its own balance.
		expect(preparedBatch.to).toBe(ACCOUNT)
		expect(preparedBatch.value).toBe(0n)
		expect(decodeBatch(preparedBatch.data)).toEqual([
			{ ...calls[0], operation: CALL_OPERATIONS.CALL },
			calls[1],
		])
	})

	it("matches the protocol encoder", async () => {
		const preparedBatch = await client.prepareExecuteBatch({
			account: ACCOUNT,
			calls,
		})
		expect(preparedBatch).toEqual(
			encodeExecuteBatch({ account: ACCOUNT, calls }, { supportsV3: true }),
		)
	})

	it("rejects malformed data, naming the call", async () => {
		await expect(
			client.prepareExecuteBatch({
				account: ACCOUNT,
				calls: [calls[0], { ...calls[1], data: "0xabc" }],
			}),
		).rejects.toThrow(/^calls\[1\]\.data must be 0x-prefixed hex/)
	})

	it("rejects an empty batch", async () => {
		await expect(
			client.prepareExecuteBatch({ account: ACCOUNT, calls: [] }),
		).rejects.toThrow(/at least one call/)
		await expect(
			client.executeBatch({ account: ACCOUNT, calls: [] }),
		).rejects.toThrow(/at least one call/)
	})
})

describe.each(clients(TBVersion.V2))("$name (V2)", ({ client }) => {
	it("rejects prepareExecuteBatch", async () => {
		await expect(
			client.prepareExecuteBatch({ account: ACCOUNT, calls }),
		).rejects.toThrow(/needs a V3 account/)
	})

	it("rejects executeBatch before sending anything", async () => {
		await expect(
			client.executeBatch({ account: ACCOUNT, calls }),
		).rejects.toThrow(/needs a V3 account/)
	})
})
