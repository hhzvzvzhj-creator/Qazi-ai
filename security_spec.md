# QAZI AI Security Specification

## 1. Data Invariants
1. **Strict Ownership**: Every document under `/users/{userId}` and its subcollections (`conversations`, `messages`, `studioItems`) is strictly private to the owner (`request.auth.uid == userId` and `ownerId == request.auth.uid`).
2. **Verified Email on Writes**: All cloud persistence writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Immutable Ownership & Creation Timestamps**: `uid`, `ownerId`, `id`, `conversationId`, and `createdAt` can never be reassigned or forged after creation.
4. **Temporal Integrity**: `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
5. **Bounded Payload Sizes**: All strings and document IDs are size-bounded (`isValidId()` <= 128 chars matching `^[a-zA-Z0-9_\\-]+$`, message `content` <= 32,000 chars, titles <= 160 chars) to prevent resource exhaustion and stay far below the 1MB Firestore limit.
6. **Parent Integrity (Master Gate)**: Creating a `Conversation` or `SavedStudioItem` verifies the parent `/users/{userId}` profile exists; creating a `Message` verifies the parent `/users/{userId}/conversations/{conversationId}` exists and is owned by the caller.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-User Profile Read/Write**: User B attempts to read or write `/users/userA`. Expected: `PERMISSION_DENIED`.
2. **Owner Spoofing on Create**: User A attempts to create `/users/userA/conversations/conv1` with `ownerId: "userB"`. Expected: `PERMISSION_DENIED`.
3. **Ghost / Shadow Field Injection**: User A creates a profile with an unexpected field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
4. **Unverified Email Write**: An unverified account (`email_verified: false`) attempts to write to `/users/userA/conversations/conv1`. Expected: `PERMISSION_DENIED`.
5. **Client-Forged Timestamp**: User A attempts to create a message with `createdAt: "2020-01-01T00:00:00Z"` instead of server `request.time`. Expected: `PERMISSION_DENIED`.
6. **Immutable Field Tampering**: User A attempts to update `ownerId` or `createdAt` on an existing conversation. Expected: `PERMISSION_DENIED`.
7. **ID Poisoning**: User A attempts to create `/users/userA/conversations/bad$id..with/spaces` or a 500-char ID. Expected: `PERMISSION_DENIED`.
8. **Payload Size Exhaustion**: User A sends a 100KB `title` or 500KB `content` string in a message. Expected: `PERMISSION_DENIED`.
9. **Blanket Collection Scraping**: User B runs a list query on `/users/userA/conversations`. Expected: `PERMISSION_DENIED`.
10. **Orphaned Message Creation**: User A attempts to write a message under a non-existent `conversationId`. Expected: `PERMISSION_DENIED`.
11. **Invalid Enum Value**: User A updates `theme` to `"neon-purple"` (outside `["dark", "light"]`). Expected: `PERMISSION_DENIED`.
12. **Message Role Spoofing / Invalid Update Action**: User A attempts to update `role` on an existing message or inject `attachmentName` in a rename action. Expected: `PERMISSION_DENIED`.
