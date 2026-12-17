# Security Specification — La Casa en Orden

## 1. Data Invariants
1. **Strict Household Isolation**: Every inventory item, meal record, weekly plan slot, shopping item, and purchase history entry belongs to a single `householdId`. Only verified members of that household (verified via `/households/{householdId}/members/{uid}` on single-document ops and `ownerId`/`memberIds` on list queries) can read or modify it.
2. **PII Privacy**: `/users/{userId}` is strictly restricted to `request.auth.uid == userId`. No user can read or list another user's profile.
3. **Immutable Ownership & Timestamps**: `id`, `householdId`, `ownerId`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must strictly equal `request.time`.
4. **Master Gate & Atomicity**: Creating a household requires atomically creating the owner's `/households/{householdId}/members/{uid}` record (`existsAfter`). Creating any sub-resource requires verifying membership on the parent household.
5. **Terminal State Locking**: Once a `WeeklyMealPlan` reaches `status == 'cocinado'`, it cannot be mutated further by non-owner edits (and transitions are validated).
6. **Verified Accounts Only**: All write operations require `request.auth.token.email_verified == true`.
7. **Volumetric & Key Guarding**: All strings have explicit `.size()` bounds, all arrays have `.size()` bounds and index-0 type validation, and all document IDs match `^[a-zA-Z0-9_\\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/households/h1/inventory/item1` with `auth == null`.
2. **Unverified Email Write**: Creating `/households/u1/inventory/item1` with `email_verified: false`.
3. **Cross-Household Read (PII / Data Leak)**: User B attempting `get` on User A's `/users/userA` or `/households/userA/inventory/item1`.
4. **Cross-Household List Scraping**: User B attempting `list` on `/households/userA/inventory` without matching `ownerId`/`memberIds`.
5. **Shadow / Ghost Field Injection**: Creating an `InventoryItem` with extra field `isAdmin: true`.
6. **Identity Spoofing on Create**: User B creating an `InventoryItem` inside `/households/userB/inventory/i1` with `ownerId: "userA"`.
7. **Immutable Field Tampering on Update**: Updating `InventoryItem` to change `createdAt` or `ownerId`.
8. **Client-Forged Timestamp**: Creating or updating a document with a manual past/future timestamp instead of `serverTimestamp()` (`request.time`).
9. **ID Poisoning**: Writing to `/households/userA/inventory/invalid..id$$$with!!junk`.
10. **Value Poisoning / Size Overflow**: Setting `InventoryItem.name` to a 500-character string or `quantity: -5`.
11. **Unbounded Array Attack**: Sending `memberIds` with 25 entries or `mainIngredients` with 50 entries.
12. **Privilege Escalation on Household Members**: A regular `member` attempting to update their own `role` from `"member"` to `"owner"` or delete the household.
