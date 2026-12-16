// `operation` on execute / prepareExecution, for ethers v5 and v6 signers.
// Runs without a chain: the stand-in signers' sends and reads are spies.
//
// TokenboundClient used to accept `operation` and always send CALL, so a
// CREATE could send its value to the zero address. These check that each
// operation is encoded as asked, and that V2 and cross-chain calls, which only
// support CALL, throw instead of silently changing it.

import {
	CALL_OPERATIONS,
	type CallOperation,
	erc6551AccountAbiV3,
	TBVersion,
} from "@tokenbound/sdk"
import { decodeFunctionData, parseEther, zeroAddress } from "viem"
import { base, mainnet } from "viem/chains"
import { describe, expect, it, vi } from "vitest"
import { TokenboundClient } from "../index"

const ADDRESS = "0x000000000000000000000000000000000000c0de"

const makeV5Signer = () => ({
	_isSigner: true,
	sendTransaction: vi.fn(async () => ({ hash: "0xv5hash" })),
	signMessage: vi.fn(async () => "0xv5sig"),
	getAddress: vi.fn(async () => ADDRESS),
	provider: { call: vi.fn(async () => "0x"), getCode: vi.fn(async () => "0x") },
})

const makeV6Signer = () => ({
	sendTransaction: vi.fn(async () => ({ hash: "0xv6hash" })),
	signMessage: vi.fn(async () => "0xv6sig"),
	getAddress: vi.fn(async () => ADDRESS),
	provider: {
		getNetwork: vi.fn(),
		call: vi.fn(async () => "0x"),
		getCode: vi.fn(async () => "0x"),
	},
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

describe.each([
	{ ethers: 5, makeSigner: makeV5Signer },
	{ ethers: 6, makeSigner: makeV6Signer },
])("ethers v$ethers", ({ makeSigner }) => {
	describe("V3", () => {
		const client = new TokenboundClient({
			signer: makeSigner(),
			chain: mainnet,
		})

		it("defaults to CALL", async () => {
			const preparedExecution = await client.prepareExecution(execution)
			expect(encodedOperation(preparedExecution.data)).toBe(
				CALL_OPERATIONS.CALL,
			)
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
					client.prepareExecution({
						...execution,
						operation,
						chainId: base.id,
					}),
				).rejects.toThrow(/can't be used cross-chain/)
			},
		)
	})

	describe("V2", () => {
		it.each(NON_CALL)("rejects operation %s", async (operation) => {
			const client = new TokenboundClient({
				signer: makeSigner(),
				chain: mainnet,
				version: TBVersion.V2,
			})
			await expect(
				client.prepareExecution({ ...execution, operation }),
			).rejects.toThrow(/needs a V3 account/)
		})

		it("rejects a non-CALL execute without sending anything", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({
				signer,
				chain: mainnet,
				version: TBVersion.V2,
			})
			await expect(
				client.execute({ ...execution, operation: CALL_OPERATIONS.CREATE }),
			).rejects.toThrow(/needs a V3 account/)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})
	})
})
