---
"@tokenbound/sdk": patch
"@tokenbound/ethers": patch
---

Fix `execute` and `prepareExecution` ignoring `operation`.

`TokenboundClient` (in both packages) accepted an `operation`, but always sent
`CALL`. A `CREATE` aimed at the zero address could then send its `value` there
and succeed without deploying anything. `operation` is now used as given, and
still defaults to `CALL`, which is the right choice almost always. The viem
`execute` and `prepareExecution` actions accept it too.

Operations other than `CALL` now throw on legacy V2 accounts and on cross-chain
calls, which only support `CALL`. Before, they were silently sent as `CALL`.

See "Execution operations" in the README for what each operation does.
