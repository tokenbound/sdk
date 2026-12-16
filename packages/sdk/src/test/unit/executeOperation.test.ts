// `operation` on execute / prepareExecution, with a local account and an
// unreachable RPC so nothing touches the network.
//
// TokenboundClient used to accept `operation` and always send CALL, so a
// CREATE could send its value to the zero address. These check that each
// operation is encoded as asked, and that V2 and cross-chain calls, which only
// support CALL, throw instead of silently changing it.

import {
	createWalletClient,
	decodeFunctionData,
	http,
	parseEther,
	zeroAddress,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { base, mainnet } from "viem/chains"
import { describe, expect, it } from "vitest"
import {
	CALL_OPERATIONS,
	type CallOperation,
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

const execution = {
	account: "0x1111111111111111111111111111111111111111",
	to: zeroAddress,
	value: parseEther("1"),
	data: "0x6080604052348015600e575f5ffd5b50",
} as const

const NON_CALL = [
	CALL_OPERATIONS.DELEGATECALL,
	CALL_OPERATIONS.CREATE,
	CALL_OPERATIONS.CREATE2,
] as const

const encodedOperation = (data: `0x${string}`) => {
	const { functionName, args } = decodeFunctionData({
		abi: erc6551AccountAbiV3,
		data,
	})
	expect(functionName).toBe("execute")
	return (args as readonly unknown[])[3]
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
	it("defaults to CALL", async () => {
		const preparedExecution = await client.prepareExecution(execution)
		expect(encodedOperation(preparedExecution.data)).toBe(CALL_OPERATIONS.CALL)
	})

	it.each(Object.entries(CALL_OPERATIONS))(
		"encodes %s as given",
		async (_, operation) => {
			const preparedExecution = await client.prepareExecution({
				...execution,
				operation: operation as CallOperation,
			})
			expect(encodedOperation(preparedExecution.data)).toBe(operation)
		},
	)

	it.each(NON_CALL)(
		"rejects operation %s cross-chain, before any network call",
		async (operation) => {
			await expect(
				client.prepareExecution({ ...execution, operation, chainId: base.id }),
			).rejects.toThrow(/can't be used cross-chain/)
		},
	)
})

describe.each(clients(TBVersion.V2))("$name (V2)", ({ client }) => {
	it("still prepares a CALL", async () => {
		await expect(
			client.prepareExecution({
				...execution,
				operation: CALL_OPERATIONS.CALL,
			}),
		).resolves.toHaveProperty("data")
	})

	it.each(NON_CALL)("rejects operation %s", async (operation) => {
		await expect(
			client.prepareExecution({ ...execution, operation }),
		).rejects.toThrow(/needs a V3 account/)
	})

	it("rejects a non-CALL execute before sending anything", async () => {
		await expect(
			client.execute({ ...execution, operation: CALL_OPERATIONS.CREATE }),
		).rejects.toThrow(/needs a V3 account/)
	})
})
