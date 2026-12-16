---
"@tokenbound/sdk": minor
"@tokenbound/ethers": minor
---

Add `lock`, `prepareLock` and `checkLock`. `lock` freezes a V3 account until a
given time, at most 365 days ahead. Until then the account can't execute,
change its permissions or overrides, or be locked again, so a lock can't be
lifted early. `checkLock` reports whether an account is locked, and until when.

```ts
await tokenboundClient.lock({ account, lockedUntil: new Date("2027-03-01") })

const { isLocked, lockedUntil } = await tokenboundClient.checkLock({ account })
// lockedUntil is a Date while the account is locked, otherwise null
```

A lock doesn't stop the owner signing for the account: `isValidSigner` still
returns `true`. Both `TokenboundClient`s and the viem actions have the methods,
and `encodeLock`, `encodeLockStatusReads` and `toLockStatus` work without a
client. They throw on legacy V2 accounts and on a `lockedUntil` that has
already passed.
