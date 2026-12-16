// executeBatch / prepareExecuteBatch, for ethers v5 and v6 signers.
// Runs without a chain: the stand-in signers' sends and reads are spies.

import {
	type BatchCall,
	CALL_OPERATIONS,
	erc6551AccountAbiV3,
	TBVersion,
} from "@tokenbound/sdk"
import { decodeFunctionData, parseEther, zeroAddress } from "viem"
import { mainnet } from "viem/chains"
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

describe.each([
	{ ethers: 5, makeSigner: makeV5Signer },
	{ ethers: 6, makeSigner: makeV6Signer },
])("ethers v$ethers", ({ makeSigner }) => {
	describe("V3", () => {
		it("encodes every call in order, defaulting each operation to CALL", async () => {
			const client = new TokenboundClient({
				signer: makeSigner(),
				chain: mainnet,
			})
			const preparedBatch = await client.prepareExecuteBatch({
				account: ACCOUNT,
				calls,
			})

			expect(preparedBatch.to).toBe(ACCOUNT)
			expect(preparedBatch.value).toBe(0n)
			expect(decodeBatch(preparedBatch.data)).toEqual([
				{ ...calls[0], operation: CALL_OPERATIONS.CALL },
				calls[1],
			])
		})

		it("sends the prepared batch to the account", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({ signer, chain: mainnet })
			const preparedBatch = await client.prepareExecuteBatch({
				account: ACCOUNT,
				calls,
			})

			await client.executeBatch({ account: ACCOUNT, calls })

			expect(signer.sendTransaction).toHaveBeenCalledOnce()
			expect(signer.sendTransaction).toHaveBeenCalledWith({
				to: ACCOUNT,
				value: 0n,
				data: preparedBatch.data,
			})
		})

		it("rejects an empty batch without sending anything", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({ signer, chain: mainnet })
			await expect(
				client.executeBatch({ account: ACCOUNT, calls: [] }),
			).rejects.toThrow(/at least one call/)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})
	})

	describe("V2", () => {
		it("rejects executeBatch without sending anything", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({
				signer,
				chain: mainnet,
				version: TBVersion.V2,
			})
			await expect(
				client.prepareExecuteBatch({ account: ACCOUNT, calls }),
			).rejects.toThrow(/needs a V3 account/)
			await expect(
				client.executeBatch({ account: ACCOUNT, calls }),
			).rejects.toThrow(/needs a V3 account/)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})
	})
})
