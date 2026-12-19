# Security Specification — Madrasa Quran Question Bank

## 1. Data Invariants
1. Every document in `/questionPapers/{paperId}` and `/customQuestions/{questionId}` MUST have an `ownerId` strictly matching the authenticated, email-verified user's `request.auth.uid`.
2. Users may ONLY read (`get`, `list`), create, update, or delete their own documents (`resource.data.ownerId == request.auth.uid`). No blanket reads are allowed.
3. Document IDs (`paperId`, `questionId`) MUST match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
4. `ownerId` and `createdAt` are immutable after creation; `createdAt` must equal `request.time` on create, and `updatedAt` must equal `request.time` on both create and update.
5. Exact key sets are enforced via `hasAll` + `hasOnly` on create, and `affectedKeys().hasOnly(...)` on update to block shadow/ghost fields.
6. All strings and arrays have strict upper-bound `.size()` limits to prevent denial-of-wallet resource exhaustion.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Create** on `/questionPapers/p1`: `{ "ownerId": "anon", ... }` -> `PERMISSION_DENIED`
2. **Unverified Email Write** (`email_verified: false`) on `/questionPapers/p2` -> `PERMISSION_DENIED`
3. **Identity Spoofing on Create**: `ownerId: "other-user-uid"` != `request.auth.uid` -> `PERMISSION_DENIED`
4. **Cross-User Read (`get`)**: User B reading User A's `/questionPapers/a1` -> `PERMISSION_DENIED`
5. **Unscoped List Query**: `collection('questionPapers')` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`
6. **Shadow Field Injection on Create**: adding `"isAdmin": true` -> `PERMISSION_DENIED`
7. **Shadow Field Injection on Update**: modifying `"isVerified": true` -> `PERMISSION_DENIED`
8. **Owner Reassignment on Update**: changing `ownerId` from User A to User B -> `PERMISSION_DENIED`
9. **Client Timestamp Forgery**: setting `createdAt` or `updatedAt` to a past date instead of `request.time` -> `PERMISSION_DENIED`
10. **ID Poisoning**: creating `/questionPapers/bad!id$with*symbols` -> `PERMISSION_DENIED`
11. **Oversized Array / String Attack**: `quranQuestions` with 26 items or `text` > 500 chars on `/customQuestions` -> `PERMISSION_DENIED`
12. **Invalid Category Enum**: creating `/customQuestions/q1` with `category: "admin"` -> `PERMISSION_DENIED`
