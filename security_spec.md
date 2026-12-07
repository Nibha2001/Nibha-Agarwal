# BioDock Firestore Security Specification (Phase 0)

## Data Invariants
1. **PII Isolation**: `users/{userId}` stores email addresses and can only be read or written by `request.auth.uid == userId` (`allow list: if false`).
2. **Master Gate**: Subcollections (`members`, `dockingRuns`, `annotations`) require the parent `/projects/{projectId}` document to exist and verify caller ownership or membership via `get()`/`exists()`.
3. **Anti-Self-Privilege-Escalation**: Joining a shared room via `/projects/{projectId}/members/{uid}` forbids self-assigning `role: "Owner"` unless `parentProject.ownerId == request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `ownerId`, `authorId`, `uid`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
5. **Bounded Payloads**: Sequences <= 1500 chars, notes <= 600 chars, checkpoints array <= 10 items, IDs strictly alphanumeric/underscore/hyphen <= 128 chars.

## The Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Project Read**: `get(/projects/BIODOCK-6LU7)` with `auth = null`.
2. **Cross-User PII Read**: `get(/users/userB)` signed in as `userA`.
3. **Project List Scraping**: `list(/projects)` without `ownerId == request.auth.uid` filter.
4. **Identity Spoofing on Project Create**: `create(/projects/p1, { ownerId: 'victim_uid', ... })` signed in as `attacker_uid`.
5. **Shadow Field Injection on Update**: `update(/projects/p1, { isAdmin: true, updatedAt: request.time })`.
6. **Owner Hijack on Update**: `update(/projects/p1, { ownerId: 'attacker_uid', updatedAt: request.time })`.
7. **Self-Assigned Owner Role in Members**: `create(/projects/p1/members/attacker, { uid: 'attacker', role: 'Owner', ... })` when `p1.ownerId != 'attacker'`.
8. **Unverified Email Write**: `create(/projects/p1, ...)` with `email_verified: false`.
9. **Path ID Poisoning**: `create(/projects/bad$id!with*spaces, ...)` violating `^[a-zA-Z0-9_-]+$`.
10. **Forged Client Timestamp**: `create(/projects/p1, { createdAt: '2020-01-01T00:00:00Z', ... })` instead of `request.time`.
11. **Oversized Sequence / DoW Attack**: `update(/projects/p1, { customSequence: 'A'.repeat(5000) })` exceeding 1500 char cap.
12. **Orphan Subcollection Write / Revoked Member Write**: `create(/projects/nonexistent/annotations/a1, ...)` or write after member doc is deleted.
