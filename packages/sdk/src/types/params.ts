import type { Chain, PublicClient, SignableMessage, WalletClient } from "viem"
import type { ERC_6551_LEGACY_V2 } from "../protocol/constants"
import type { Call3, CallOperation } from "."
import type { PossibleENSAddress } from "./addresses"
import type { Prettify } from "./prettify"

export const NFTTokenType = {
	ERC721: "ERC721",
	ERC1155: "ERC1155",
} as const

export const TBVersion = {
	V2: 2,
	V3: 3,
} as const

export type TBImplementationVersion = (typeof TBVersion)[keyof typeof TBVersion]

type TokenType = (typeof NFTTokenType)[keyof typeof NFTTokenType]

type NFTParams = Prettify<{
	tokenContract: `0x${string}`
	tokenId: string
}>

export type TokenboundAccountNFT = Prettify<
	NFTParams & {
		chainId: number
	}
>

interface TokenTypeParams {
	tokenType: TokenType
}

export type NFTTransferParams = Prettify<
	TokenTypeParams &
		NFTParams & {
			recipientAddress: PossibleENSAddress
			account: `0x${string}`
			amount?: number
			chainId?: number
		}
>

export type ETHTransferParams = Prettify<{
	account: `0x${string}`
	recipientAddress: PossibleENSAddress
	amount: number
	chainId?: number
}>

export type ERC20TransferParams = Prettify<{
	account: `0x${string}`
	recipientAddress: PossibleENSAddress
	amount: number
	erc20tokenAddress: `0x${string}`
	erc20tokenDecimals: number
	chainId?: number
}>

type ImplementationAddress =
	`0x${string}` | typeof ERC_6551_LEGACY_V2.IMPLEMENTATION.ADDRESS

export type TokenboundClientOptions = Prettify<{
	/**
	 * The viem Chain to operate on. Required: the SDK no longer maps a bare
	 * chainId to a Chain, because doing so pulled every viem chain into
	 * consumer bundles. Import the chain you need from `viem/chains`.
	 */
	chain: Chain
	walletClient?: WalletClient
	publicClient?: PublicClient
	publicClientRPCUrl?: string
	implementationAddress?: ImplementationAddress
	registryAddress?: `0x${string}`
	version?: TBImplementationVersion
}>

type Custom6551Implementation = Prettify<{
	salt?: number
}>

export type TBAccountParams = Prettify<
	NFTParams & {
		chainId?: number
	}
>

export type GetAccountParams = Prettify<
	TBAccountParams & Partial<Custom6551Implementation>
>

export type MultiCallParams = Prettify<{
	appendedCalls?: Call3[]
}>

export type PrepareCreateAccountParams = Prettify<
	TBAccountParams & MultiCallParams & Partial<Custom6551Implementation>
>
export type CreateAccountParams = Prettify<
	TBAccountParams & MultiCallParams & Partial<Custom6551Implementation>
>

export type ExecuteCallParams = Prettify<{
	account: `0x${string}`
	to: `0x${string}`
	value: bigint
	data: string
}>
export type PrepareExecuteCallParams = ExecuteCallParams

export type ExecuteParams = Prettify<
	ExecuteCallParams & {
		/**
		 * How the account runs the call. Leave unset: the default, `CALL`, is
		 * right for almost everything. See `CALL_OPERATIONS`.
		 */
		operation?: CallOperation
		chainId?: number
	}
>
export type PrepareExecutionParams = ExecuteParams

/** One call in an `executeBatch`. */
export type BatchCall = Prettify<{
	to: `0x${string}`
	value: bigint
	data: string
	/**
	 * How the account runs this call. Leave unset: the default, `CALL`, is
	 * right for almost everything. See `CALL_OPERATIONS`.
	 */
	operation?: CallOperation
}>

export type ExecuteBatchParams = Prettify<{
	account: `0x${string}`
	/** Run in order, in one transaction. If one call reverts, they all do. */
	calls: readonly BatchCall[]
}>
export type PrepareExecuteBatchParams = ExecuteBatchParams

export type LockParams = Prettify<{
	account: `0x${string}`
	/** When the lock ends. At most 365 days after the transaction lands. */
	lockedUntil: Date
}>
export type PrepareLockParams = LockParams

export type CheckLockParams = Prettify<{
	account: `0x${string}`
}>

export type ValidSignerParams = Prettify<{
	account: `0x${string}`
	data?: string
}>

export type ComputeAccountParams = Prettify<
	TBAccountParams & {
		chainId: number
	} & Partial<Custom6551Implementation>
>

export type GetCreationCodeParams = Prettify<{
	implementation_: `0x${string}`
	chainId_: number
	tokenContract_: string
	tokenId_: string
	salt_: string
}>

export type BytecodeParams = Prettify<{
	accountAddress: `0x${string}`
}>

export type SignMessageParams = Prettify<{
	message: SignableMessage
}>
