// Library-independent ERC-6551 protocol core.
//
// Every function here is pure: it takes standard Ethereum primitives and
// returns encoded calldata or a deterministic address. Nothing in this file
// touches a viem client, an ethers Signer, or any network transport, so it is
// shared verbatim by the viem core and by @tokenbound/ethers.

import {
	type Abi,
	type Address,
	decodeFunctionResult,
	encodeFunctionData,
	getAddress,
	type Hex,
	hexToNumber,
	isAddressEqual,
	isHex,
} from "viem"
import type {
	BatchCall,
	Call3,
	CallData,
	MultiCallTx,
	SegmentedERC6551Bytecode,
	TBImplementationVersion,
} from "../types"
import { TBVersion } from "../types"
import { CALL_OPERATIONS, type CallOperation } from "../types/operations"
import { segmentBytecode } from "../utils/segmentBytecode"
import { erc6551AccountV3ABI, multicall3AuthenticatedABI } from "./abis"
import {
	ERC_6551_DEFAULT,
	ERC_6551_LEGACY_V2,
	MULTICALL_AUTHENTICATED_ADDRESS,
} from "./constants"
import {
	computeAccount,
	getCreationCode,
	prepareCreateAccount as prepareCreateAccountV2,
	prepareExecuteCall as prepareExecuteCallV2,
} from "./functions/v2"
import {
	getTokenboundV3Account,
	prepareCreateTokenboundV3Account,
} from "./functions/v3"

/**
 * The resolved ERC-6551 deployment a client is pointed at. Produced once by
 * `resolveDeployment` and then threaded through the pure protocol functions,
 * so version branching happens in exactly one place.
 */
export type ResolvedDeployment = {
	supportsV3: boolean
	implementationAddress: Address
	registryAddress: Address
}

/**
 * Resolves which ERC-6551 deployment (V2 legacy or V3 default) is in use,
 * applying the same precedence rules the SDK has always used:
 * an explicit `version`, then a recognised legacy implementation address,
 * otherwise the current V3 default.
 */
export function resolveDeployment(options: {
	implementationAddress?: Address
	registryAddress?: Address
	version?: TBImplementationVersion
}): ResolvedDeployment {
	const { implementationAddress, registryAddress, version } = options

	if (!ERC_6551_DEFAULT.ACCOUNT_PROXY) {
		throw new Error("ERC_6551_DEFAULT.ACCOUNT_PROXY is undefined")
	}

	const isV2 =
		version === TBVersion.V2 ||
		(!!implementationAddress &&
			isAddressEqual(
				implementationAddress,
				ERC_6551_LEGACY_V2.IMPLEMENTATION.ADDRESS,
			))

	if (isV2) {
		return {
			supportsV3: false,
			implementationAddress:
				implementationAddress ?? ERC_6551_LEGACY_V2.IMPLEMENTATION.ADDRESS,
			registryAddress: registryAddress ?? ERC_6551_LEGACY_V2.REGISTRY.ADDRESS,
		}
	}

	return {
		supportsV3: true,
		implementationAddress:
			implementationAddress ?? ERC_6551_DEFAULT.ACCOUNT_PROXY.ADDRESS,
		registryAddress: registryAddress ?? ERC_6551_DEFAULT.REGISTRY.ADDRESS,
	}
}

/** True when `eth_getCode` returned contract bytecode rather than an empty account. */
export function hasBytecode(bytecode: Hex | undefined | null): boolean {
	return bytecode ? bytecode.length > 2 : false
}

/**
 * The result of probing a chain for the ERC-6551 contracts a client targets.
 * Reports each contract separately so a partial deployment is distinguishable
 * from no deployment at all.
 */
export type ProtocolDeploymentStatus = {
	/** True when the ERC-6551 registry is live at `registryAddress`. */
	isRegistryDeployed: boolean
	/** True when the account implementation is live at `implementationAddress`. */
	isImplementationDeployed: boolean
	/** True only when both contracts are present. */
	isFullyDeployed: boolean
	registryAddress: Address
	implementationAddress: Address
}

/** Builds the deployment status from two already-fetched bytecode results. */
export function toProtocolDeploymentStatus(params: {
	registryCode: Hex | undefined | null
	implementationCode: Hex | undefined | null
	registryAddress: Address
	implementationAddress: Address
}): ProtocolDeploymentStatus {
	const isRegistryDeployed = hasBytecode(params.registryCode)
	const isImplementationDeployed = hasBytecode(params.implementationCode)
	return {
		isRegistryDeployed,
		isImplementationDeployed,
		isFullyDeployed: isRegistryDeployed && isImplementationDeployed,
		registryAddress: params.registryAddress,
		implementationAddress: params.implementationAddress,
	}
}

/**
 * Deterministically derives a tokenbound account address. No network access.
 */
export function getAccountAddress(
	params: {
		tokenContract: Address
		tokenId: string
		chainId: number
		salt?: number
	},
	deployment: ResolvedDeployment,
): Address {
	const { tokenContract, tokenId, chainId, salt = 0 } = params
	const derive = deployment.supportsV3 ? getTokenboundV3Account : computeAccount

	return derive(
		tokenContract,
		tokenId,
		chainId,
		deployment.implementationAddress,
		deployment.registryAddress,
		salt,
	)
}

/**
 * Returns true when the implementation address is not one of the canonical
 * Tokenbound deployments, in which case the SDK must not auto-initialize.
 */
export function isCustomImplementation(
	deployment: ResolvedDeployment,
): boolean {
	if (!ERC_6551_DEFAULT.ACCOUNT_PROXY) return true
	return ![
		ERC_6551_DEFAULT.ACCOUNT_PROXY.ADDRESS,
		ERC_6551_DEFAULT.IMPLEMENTATION.ADDRESS,
	].includes(getAddress(deployment.implementationAddress))
}

/**
 * Builds the transaction that creates (and, for standard deployments,
 * initializes) a tokenbound account. Pure calldata construction.
 */
export async function prepareCreateAccountTx(
	params: {
		tokenContract: Address
		tokenId: string
		chainId: number
		salt?: number
		appendedCalls?: Call3[]
	},
	deployment: ResolvedDeployment,
): Promise<MultiCallTx | CallData> {
	if (!ERC_6551_DEFAULT.ACCOUNT_PROXY) {
		throw new Error("ERC_6551_DEFAULT.ACCOUNT_PROXY is undefined")
	}

	const {
		tokenContract,
		tokenId,
		chainId,
		salt = 0,
		appendedCalls = [],
	} = params

	const computedAcct = getAccountAddress(
		{ tokenContract, tokenId, chainId, salt },
		deployment,
	)

	const custom = isCustomImplementation(deployment)

	const prepareBasicCreateAccount = deployment.supportsV3
		? prepareCreateTokenboundV3Account
		: prepareCreateAccountV2

	const preparedBasicCreateAccount = await prepareBasicCreateAccount(
		tokenContract,
		tokenId,
		chainId,
		deployment.implementationAddress,
		deployment.registryAddress,
		salt,
	)

	if (appendedCalls.length > 0 && (!deployment.supportsV3 || custom)) {
		throw new Error(
			"Multicall via appendedCalls is not supported using the legacy V2 implementation or custom implementations",
		)
	}

	if (custom) {
		// Don't initialize for custom implementations. Allow third-party handling of initialization.
		return preparedBasicCreateAccount
	}

	// For standard implementations, use the multicall3 aggregate function to
	// create and initialize the account in one transaction.
	return {
		to: MULTICALL_AUTHENTICATED_ADDRESS,
		value: BigInt(0),
		data: encodeFunctionData({
			abi: multicall3AuthenticatedABI,
			functionName: "aggregate3",
			args: [
				[
					{
						target: deployment.registryAddress,
						allowFailure: false,
						callData: preparedBasicCreateAccount.data,
					},
					{
						target: computedAcct,
						allowFailure: false,
						callData: encodeFunctionData({
							abi: ERC_6551_DEFAULT.ACCOUNT_PROXY.ABI,
							functionName: "initialize",
							args: [ERC_6551_DEFAULT.IMPLEMENTATION.ADDRESS],
						}),
					},
					// Append Multicall3 calls, so the newly-created Tokenbound account
					// can be used to execute calls immediately after creation
					...appendedCalls,
				],
			],
		}),
	} as MultiCallTx
}

/**
 * Throws unless `data` is 0x-prefixed hex with an even number of digits.
 * Without this, malformed `data` is encoded anyway: `"0xabc"` would reach the
 * account as `0x0abc`. An empty string passes: it has always been sent as `0x`.
 */
export function assertCallData(data: string, label = "data"): void {
	if (data === "") return
	if (!isHex(data, { strict: true }) || data.length % 2 !== 0) {
		throw new Error(
			`${label} must be 0x-prefixed hex with an even number of digits, got "${data.slice(0, 12)}${data.length > 12 ? "…" : ""}".`,
		)
	}
}

/**
 * Throws if an execution's `operation` can't be sent as asked. Legacy V2
 * accounts and cross-chain calls only support `CALL`; anything else would be
 * sent as a `CALL` without the caller knowing.
 */
export function assertExecutionOperation(params: {
	operation: CallOperation
	supportsV3: boolean
	crossChain: boolean
}): void {
	const { operation, supportsV3, crossChain } = params
	if (operation === CALL_OPERATIONS.CALL) return

	if (!supportsV3) {
		throw new Error(
			`operation ${operation} needs a V3 account. Legacy V2 accounts only support CALL (0).`,
		)
	}
	if (crossChain) {
		throw new Error(
			`operation ${operation} can't be used cross-chain. Cross-chain execution only supports CALL (0).`,
		)
	}
}

/**
 * Encodes a same-chain execution call against a tokenbound account.
 * Cross-chain encoding needs a public client for fee quoting and therefore
 * lives in the viem layer.
 */
export function encodeExecution(params: {
	account: Address
	to: Address
	value: bigint
	data: Hex
	operation?: CallOperation
}): CallData {
	const { account, to, value, data, operation = CALL_OPERATIONS.CALL } = params

	return {
		to: account,
		value: 0n,
		data: encodeFunctionData({
			abi: ERC_6551_DEFAULT.IMPLEMENTATION.ABI,
			functionName: "execute",
			args: [to, value, data, operation],
		}),
	}
}

/**
 * Encodes a V3 `executeBatch`: the account runs every call in order, in one
 * transaction, and reverts them all if one fails. Each call's `operation`
 * defaults to `CALL`. Throws on a legacy V2 deployment, an empty batch, or
 * malformed `data`.
 */
export function encodeExecuteBatch(
	params: { account: Address; calls: readonly BatchCall[] },
	deployment: Pick<ResolvedDeployment, "supportsV3">,
): CallData {
	const { account, calls } = params

	if (!deployment.supportsV3) {
		throw new Error(
			"executeBatch needs a V3 account. Legacy V2 accounts don't support it.",
		)
	}
	if (calls.length === 0) {
		throw new Error("executeBatch needs at least one call.")
	}
	calls.forEach((call, i) => {
		assertCallData(call.data, `calls[${i}].data`)
	})

	return {
		to: account,
		value: 0n,
		data: encodeFunctionData({
			abi: ERC_6551_DEFAULT.IMPLEMENTATION.ABI,
			functionName: "executeBatch",
			args: [
				calls.map(({ to, value, data, operation = CALL_OPERATIONS.CALL }) => ({
					to,
					value,
					data: data as Hex,
					operation,
				})),
			],
		}),
	}
}

/** Throws unless the client targets V3 accounts, the only ones with a lock. */
function assertLockSupported(
	deployment: Pick<ResolvedDeployment, "supportsV3">,
	method: string,
): void {
	if (!deployment.supportsV3) {
		throw new Error(
			`${method} needs a V3 account. Legacy V2 accounts don't have a lock.`,
		)
	}
}

/**
 * Encodes a V3 `lock`. Until `lockedUntil`, the account refuses to execute,
 * change its permissions or overrides, or lock again, so a lock can't be lifted
 * or shortened. Only the account's owner can send it, and the contract rejects
 * a time more than 365 days after the transaction lands. Throws on a legacy V2
 * deployment, an invalid date, or a time that has already passed.
 */
export function encodeLock(
	params: { account: Address; lockedUntil: Date },
	deployment: Pick<ResolvedDeployment, "supportsV3">,
): CallData {
	const { account, lockedUntil } = params

	assertLockSupported(deployment, "lock")
	if (!(lockedUntil instanceof Date) || Number.isNaN(lockedUntil.getTime())) {
		throw new Error("lockedUntil must be a valid Date.")
	}
	if (lockedUntil.getTime() <= Date.now()) {
		throw new Error(
			`lockedUntil must be in the future, got ${lockedUntil.toISOString()}.`,
		)
	}

	return {
		to: account,
		value: 0n,
		data: encodeFunctionData({
			abi: erc6551AccountV3ABI,
			functionName: "lock",
			// The contract takes whole seconds. Round up, so the account never
			// unlocks before the time asked for.
			args: [BigInt(Math.ceil(lockedUntil.getTime() / 1000))],
		}),
	}
}

/** An account's lock, as `checkLock` reports it. */
export type LockStatus = {
	/** True while the account is locked, by the chain's clock. */
	isLocked: boolean
	/** When the lock ends, or `null` when the account isn't locked. */
	lockedUntil: Date | null
}

/**
 * The two reads `checkLock` makes, `isLocked()` and `lockedUntil()`, as calls
 * to send with `eth_call`. Throws on a legacy V2 deployment.
 */
export function encodeLockStatusReads(
	account: Address,
	deployment: Pick<ResolvedDeployment, "supportsV3">,
): Record<"isLocked" | "lockedUntil", { to: Address; data: Hex }> {
	assertLockSupported(deployment, "checkLock")
	const read = (functionName: "isLocked" | "lockedUntil") => ({
		to: account,
		data: encodeFunctionData({ abi: erc6551AccountV3ABI, functionName }),
	})
	return { isLocked: read("isLocked"), lockedUntil: read("lockedUntil") }
}

/**
 * Builds a `LockStatus` from the raw results of `encodeLockStatusReads`. Empty
 * results mean nothing is deployed at the address, and an undeployed account
 * can't be locked. `lockedUntil` is `null` unless the account is locked, so the
 * two fields always agree, even if the reads landed on different blocks.
 */
export function toLockStatus(results: {
	isLocked: Hex | undefined
	lockedUntil: Hex | undefined
}): LockStatus {
	const unlocked: LockStatus = { isLocked: false, lockedUntil: null }
	const isEmpty = (data: Hex | undefined) => !data || data === "0x"
	if (isEmpty(results.isLocked) || isEmpty(results.lockedUntil)) {
		return unlocked
	}

	const isLocked = decodeFunctionResult({
		abi: erc6551AccountV3ABI,
		functionName: "isLocked",
		data: results.isLocked as Hex,
	})
	if (!isLocked) return unlocked

	const lockedUntil = decodeFunctionResult({
		abi: erc6551AccountV3ABI,
		functionName: "lockedUntil",
		data: results.lockedUntil as Hex,
	})
	return { isLocked: true, lockedUntil: new Date(Number(lockedUntil) * 1000) }
}

/**
 * Encodes a legacy V2 `executeCall` against a tokenbound account.
 */
export async function encodeExecuteCall(params: {
	account: Address
	to: Address
	value: bigint
	data: string
}): Promise<CallData> {
	const { account, to, value, data } = params
	return prepareExecuteCallV2(account, to, value, data)
}

/**
 * Splits deployed ERC-6551 account bytecode into its constituent parts.
 * Takes raw bytecode so it needs no client.
 */
export function deconstructBytecode(
	rawBytecode: Hex | undefined,
): SegmentedERC6551Bytecode | null {
	const bytecode = rawBytecode?.slice(2)

	if (!bytecode || !rawBytecode || !(rawBytecode.length > 2)) return null

	const [
		erc1167Header,
		rawImplementationAddress,
		erc1167Footer,
		rawSalt,
		rawChainId,
		rawTokenContract,
		rawTokenId,
	] = segmentBytecode(bytecode, 10, 20, 15, 32, 32, 32, 32)

	const chainId = hexToNumber(`0x${rawChainId}`, { size: 32 })
	const implementationAddress: Address = getAddress(
		`0x${rawImplementationAddress}`,
	)
	const salt = hexToNumber(`0x${rawSalt}`, { size: 32 })
	const tokenContract: Address = getAddress(
		`0x${rawTokenContract.slice(
			rawTokenContract.length - 40,
			rawTokenContract.length,
		)}`,
	)
	const tokenId = hexToNumber(`0x${rawTokenId}`, { size: 32 }).toString()

	return {
		erc1167Header,
		implementationAddress,
		erc1167Footer,
		salt,
		tokenId,
		tokenContract,
		chainId,
	}
}

/** `isValidSigner` MUST return this bytes4 magic value if the signer is valid. */
export const VALID_SIGNER_MAGIC_VALUE = "0x523e3260"

export type { Abi }
export { computeAccount, getCreationCode, getTokenboundV3Account }
