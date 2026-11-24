// Message signing, with a local account so nothing touches the network.
//
// viem before 2.16.0 signs a bare byte array instead of rejecting it, which
// produces a signature over something other than what the caller passed. These
// run on the oldest viem the peer range allows, so they hold that line.

import {
	createWalletClient,
	http,
	recoverMessageAddress,
	type SignableMessage,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { mainnet } from "viem/chains"
import { describe, expect, it } from "vitest"
import { TokenboundClient } from "../../"
import { tokenboundActions } from "../../viem"

const account = privateKeyToAccount(
	"0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
)
const walletClient = createWalletClient({
	chain: mainnet,
	transport: http("http://127.0.0.1:8545"),
	account,
})

/** "Hello" in ASCII. */
const BYTES = [72, 101, 108, 108, 111]

describe.each([
	{
		name: "TokenboundClient",
		client: new TokenboundClient({ chain: mainnet, walletClient }),
	},
	{
		name: "tokenboundActions",
		client: walletClient.extend(tokenboundActions()).tokenbound,
	},
])("$name signMessage", ({ client }) => {
	it.each([
		{ input: "a Uint8Array", message: new Uint8Array(BYTES) },
		{ input: "an array of bytes", message: BYTES },
	])("rejects $input passed without { raw }", async ({ message }) => {
		await expect(
			client.signMessage({ message: message as unknown as SignableMessage }),
		).rejects.toThrow()
	})

	it.each([
		{ input: "a string", message: "Hello" },
		{ input: "raw bytes", message: { raw: new Uint8Array(BYTES) } },
	])("signs $input", async ({ message }) => {
		const signature = await client.signMessage({ message })

		expect(await recoverMessageAddress({ message, signature })).toBe(
			account.address,
		)
	})
})
