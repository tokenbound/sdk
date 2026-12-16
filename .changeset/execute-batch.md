---
"@tokenbound/sdk": minor
"@tokenbound/ethers": minor
---

Add `executeBatch` and `prepareExecuteBatch`, which run several calls from a V3
account in one transaction, in order. If one call reverts, they all do.

```ts
await tokenboundClient.executeBatch({
  account,
  calls: [
    { to: tokenAddress, value: 0n, data: approveData },
    { to: marketAddress, value: 0n, data: buyData },
  ],
})
```

Each call takes an optional `operation`, which defaults to `CALL`. Both
`TokenboundClient`s and the viem actions have the methods, and
`encodeExecuteBatch` encodes a batch without a client. Batches throw on legacy
V2 accounts and on an empty `calls` list.
