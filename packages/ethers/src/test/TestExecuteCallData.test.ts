// `data` checks on execute / prepareExecution / prepareExecuteCall /
// executeBatch, for ethers v5 and v6 signers. Runs without a chain: the
// stand-in signers' sends and reads are spies.
//
// Malformed `data` used to be encoded anyway: "0xabc" reached the account as
// 0x0abc, and "hello" produced calldata that only failed at the RPC. These
// check it now throws before anything is sent, and that "" still works.

import { TBVersion } from "@tokenbound/sdk"
import { parseEther, zeroAddress } from "viem"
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
} as const

// Not hex at all; no 0x prefix; an odd number of digits.
const MALFORMED = ["hello", "0xzz", "a9059cbb", "0xabc"]
const MESSAGE = /data must be 0x-prefixed hex with an even number of digits/

describe.each([
	{ ethers: 5, makeSigner: makeV5Signer },
	{ ethers: 6, makeSigner: makeV6Signer },
])("ethers v$ethers", ({ makeSigner }) => {
	describe("V3", () => {
		it.each(MALFORMED)(
			"rejects %j in execute without reading or sending anything",
			async (data) => {
				const signer = makeSigner()
				const client = new TokenboundClient({ signer, chain: mainnet })
				await expect(client.execute({ ...execution, data })).rejects.toThrow(
					MESSAGE,
				)
				// Cross-chain quotes the LayerZero fee first; the check runs before.
				await expect(
					client.execute({ ...execution, data, chainId: base.id }),
				).rejects.toThrow(MESSAGE)
				expect(signer.provider.call).not.toHaveBeenCalled()
				expect(signer.sendTransaction).not.toHaveBeenCalled()
			},
		)

		it("rejects malformed data in executeBatch, naming the call", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({ signer, chain: mainnet })
			await expect(
				client.executeBatch({
					account: execution.account,
					calls: [
						{ to: zeroAddress, value: 0n, data: "0x" },
						{ to: zeroAddress, value: 0n, data: "0xabc" },
					],
				}),
			).rejects.toThrow(/^calls\[1\]\.data must be 0x-prefixed hex/)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})

		it('still sends "" as 0x', async () => {
			const client = new TokenboundClient({
				signer: makeSigner(),
				chain: mainnet,
			})
			expect(await client.prepareExecution({ ...execution, data: "" })).toEqual(
				await client.prepareExecution({ ...execution, data: "0x" }),
			)
		})
	})

	describe("V2", () => {
		it.each(MALFORMED)("rejects %j", async (data) => {
			const signer = makeSigner()
			const client = new TokenboundClient({
				signer,
				chain: mainnet,
				version: TBVersion.V2,
			})
			await expect(
				client.prepareExecution({ ...execution, data }),
			).rejects.toThrow(MESSAGE)
			await expect(
				client.prepareExecuteCall({ ...execution, data }),
			).rejects.toThrow(MESSAGE)
			await expect(client.execute({ ...execution, data })).rejects.toThrow(
				MESSAGE,
			)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})
	})
})
