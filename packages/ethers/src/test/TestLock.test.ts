// prepareLock / lock / checkLock, for ethers v5 and v6 signers.
// Runs without a chain: the stand-in signers' sends and reads are spies, and
// provider.call answers isLocked() and lockedUntil() with fixed data.

import { erc6551AccountAbiV3, TBVersion } from "@tokenbound/sdk"
import {
	decodeFunctionData,
	encodeFunctionData,
	encodeFunctionResult,
	type Hex,
} from "viem"
import { mainnet } from "viem/chains"
import { describe, expect, it, vi } from "vitest"
import { TokenboundClient } from "../index"

const ADDRESS = "0x000000000000000000000000000000000000c0de"
const ACCOUNT = "0x1111111111111111111111111111111111111111"
// Has a millisecond part, to show the end time is rounded up to whole seconds.
const LOCKED_UNTIL = new Date("2099-01-01T00:00:00.250Z")
const LOCKED_UNTIL_SECONDS = 4070908801n

type LockAnswers = { isLocked: Hex; lockedUntil: Hex }
const NOT_DEPLOYED: LockAnswers = { isLocked: "0x", lockedUntil: "0x" }

const selector = (functionName: "isLocked" | "lockedUntil") =>
	encodeFunctionData({ abi: erc6551AccountAbiV3, functionName })

/** Answers the two lock reads by selector, like provider.call would. */
const lockCall = (answers: LockAnswers) =>
	vi.fn(async ({ data }: { data: Hex }) => {
		if (data === selector("isLocked")) return answers.isLocked
		if (data === selector("lockedUntil")) return answers.lockedUntil
		throw new Error(`unexpected call ${data}`)
	})

const makeV5Signer = (answers: LockAnswers = NOT_DEPLOYED) => ({
	_isSigner: true,
	sendTransaction: vi.fn(async () => ({ hash: "0xv5hash" })),
	signMessage: vi.fn(async () => "0xv5sig"),
	getAddress: vi.fn(async () => ADDRESS),
	provider: { call: lockCall(answers), getCode: vi.fn(async () => "0x") },
})

const makeV6Signer = (answers: LockAnswers = NOT_DEPLOYED) => ({
	sendTransaction: vi.fn(async () => ({ hash: "0xv6hash" })),
	signMessage: vi.fn(async () => "0xv6sig"),
	getAddress: vi.fn(async () => ADDRESS),
	provider: {
		getNetwork: vi.fn(),
		call: lockCall(answers),
		getCode: vi.fn(async () => "0x"),
	},
})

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

describe.each([
	{ ethers: 5, makeSigner: makeV5Signer },
	{ ethers: 6, makeSigner: makeV6Signer },
])("ethers v$ethers", ({ makeSigner }) => {
	describe("V3", () => {
		it("encodes lock with the end time in seconds, rounded up", async () => {
			const client = new TokenboundClient({
				signer: makeSigner(),
				chain: mainnet,
			})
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

		it("sends the prepared lock to the account", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({ signer, chain: mainnet })
			const preparedLock = await client.prepareLock({
				account: ACCOUNT,
				lockedUntil: LOCKED_UNTIL,
			})

			await client.lock({ account: ACCOUNT, lockedUntil: LOCKED_UNTIL })

			expect(signer.sendTransaction).toHaveBeenCalledOnce()
			expect(signer.sendTransaction).toHaveBeenCalledWith({
				to: ACCOUNT,
				value: 0n,
				data: preparedLock.data,
			})
		})

		it("rejects a time that has already passed without sending anything", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({ signer, chain: mainnet })
			await expect(
				client.lock({
					account: ACCOUNT,
					lockedUntil: new Date(Date.now() - 1000),
				}),
			).rejects.toThrow(/must be in the future/)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
		})

		it("reports a locked account and when the lock ends", async () => {
			const client = new TokenboundClient({
				signer: makeSigner({
					isLocked: isLockedResult(true),
					lockedUntil: lockedUntilResult(LOCKED_UNTIL_SECONDS),
				}),
				chain: mainnet,
			})
			expect(await client.checkLock({ account: ACCOUNT })).toEqual({
				isLocked: true,
				lockedUntil: new Date(Number(LOCKED_UNTIL_SECONDS) * 1000),
			})
		})

		it("reports an expired lock as unlocked, with no end time", async () => {
			const client = new TokenboundClient({
				signer: makeSigner({
					isLocked: isLockedResult(false),
					lockedUntil: lockedUntilResult(1_700_000_000n),
				}),
				chain: mainnet,
			})
			expect(await client.checkLock({ account: ACCOUNT })).toEqual({
				isLocked: false,
				lockedUntil: null,
			})
		})

		it("reports an account that isn't deployed as unlocked", async () => {
			const client = new TokenboundClient({
				signer: makeSigner(NOT_DEPLOYED),
				chain: mainnet,
			})
			expect(await client.checkLock({ account: ACCOUNT })).toEqual({
				isLocked: false,
				lockedUntil: null,
			})
		})
	})

	describe("V2", () => {
		it("rejects lock and checkLock without sending or reading anything", async () => {
			const signer = makeSigner()
			const client = new TokenboundClient({
				signer,
				chain: mainnet,
				version: TBVersion.V2,
			})
			const params = { account: ACCOUNT, lockedUntil: LOCKED_UNTIL } as const
			await expect(client.prepareLock(params)).rejects.toThrow(
				/lock needs a V3 account/,
			)
			await expect(client.lock(params)).rejects.toThrow(
				/lock needs a V3 account/,
			)
			await expect(client.checkLock({ account: ACCOUNT })).rejects.toThrow(
				/checkLock needs a V3 account/,
			)
			expect(signer.sendTransaction).not.toHaveBeenCalled()
			expect(signer.provider.call).not.toHaveBeenCalled()
		})
	})
})
