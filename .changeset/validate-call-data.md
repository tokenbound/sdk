---
"@tokenbound/sdk": patch
"@tokenbound/ethers": patch
---

`execute`, `prepareExecution`, `prepareExecuteCall` and `executeBatch` now
throw before anything is sent if `data` isn't `0x`-prefixed hex with an even
number of digits. This applies to both `TokenboundClient`s and the viem actions.

Before, malformed `data` was encoded anyway: `"0xabc"` reached the account as
`0x0abc`, and non-hex values only failed at the RPC. An empty string still
works, and is sent as `0x`.
