// `data` checks on execute / prepareExecution / prepareExecuteCall, with a
// local account and an unreachable RPC so nothing touches the network.
//
// Malformed `data` used to be encoded anyway: "0xabc" reached the account as
// 0x0abc, and "hello" produced calldata that only failed at the RPC. These
// check it now throws before anything is sent, and that "" still works.

import { createWalletClient, http, parseEther, zeroAddress } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { base, mainnet } from "viem/chains"
import { describe, expect, it } from "vitest"
import { assertCallData, TBVersion, TokenboundClient } from "../../"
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

const execution = {
	account: "0x1111111111111111111111111111111111111111",
	to: zeroAddress,
	value: parseEther("1"),
} as const

const VALID = ["", "0x", "0xa9059cbb", "0xA9059CBB"]
// Not hex at all; no 0x prefix; an odd number of digits.
const MALFORMED = ["hello", "0xzz", "a9059cbb", "0xabc"] as `0x${string}`[]
const MESSAGE = /data must be 0x-prefixed hex with an even number of digits/

describe("assertCallData", () => {
	it.each(VALID)("accepts %j", (data) => {
		expect(() => assertCallData(data)).not.toThrow()
	})

	it.each(MALFORMED)("rejects %j", (data) => {
		expect(() => assertCallData(data)).toThrow(MESSAGE)
	})

	it("names the field and shortens long data", () => {
		expect(() =>
			assertCallData(`0x${"ab".repeat(100)}f`, "calls[2].data"),
		).toThrow(/^calls\[2\]\.data must be .*, got "0xababababab…"\.$/)
	})
})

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
	it.each(MALFORMED)("prepareExecution rejects %j", async (data) => {
		await expect(
			client.prepareExecution({ ...execution, data }),
		).rejects.toThrow(MESSAGE)
	})

	it.each(MALFORMED)(
		"rejects %j cross-chain, before any network call",
		async (data) => {
			await expect(
				client.prepareExecution({ ...execution, data, chainId: base.id }),
			).rejects.toThrow(MESSAGE)
		},
	)

	it("rejects malformed data in execute before sending anything", async () => {
		await expect(
			client.execute({ ...execution, data: "0xabc" }),
		).rejects.toThrow(MESSAGE)
	})

	it('still sends "" as 0x', async () => {
		const empty = await client.prepareExecution({
			...execution,
			data: "" as `0x${string}`,
		})
		const hex = await client.prepareExecution({ ...execution, data: "0x" })
		expect(empty).toEqual(hex)
	})
})

describe.each(clients(TBVersion.V2))("$name (V2)", ({ client }) => {
	it.each(MALFORMED)("prepareExecution rejects %j", async (data) => {
		await expect(
			client.prepareExecution({ ...execution, data }),
		).rejects.toThrow(MESSAGE)
	})
})

describe("TokenboundClient.prepareExecuteCall (V2)", () => {
	const client = new TokenboundClient({
		chain: mainnet,
		walletClient,
		version: TBVersion.V2,
	})

	it.each(MALFORMED)("rejects %j", async (data) => {
		await expect(
			client.prepareExecuteCall({ ...execution, data }),
		).rejects.toThrow(MESSAGE)
	})
})
