/**
 * How a V3 account runs an `execute` call. **Use `CALL`, the default, unless
 * you need one of the others.**
 *
 * - `CALL`: calls `to` with `data` and `value`. Right for nearly everything.
 * - `DELEGATECALL`: runs the code at `to` as the account, through its sandbox.
 *   Only use code you trust: it can move anything the account holds.
 * - `CREATE`: deploys `data` as contract creation code. `to` is ignored.
 * - `CREATE2`: like `CREATE`, but `data` is a 32-byte salt followed by the
 *   creation code, so the new address is known in advance.
 *
 * Legacy V2 accounts and cross-chain calls only support `CALL`.
 */
export const CALL_OPERATIONS = {
	CALL: 0,
	DELEGATECALL: 1,
	CREATE: 2,
	CREATE2: 3,
} as const

export type CallOperation =
	(typeof CALL_OPERATIONS)[keyof typeof CALL_OPERATIONS]
