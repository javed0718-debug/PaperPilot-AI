# PaperPilot AI — Firestore Security Specification

## 1. Data Invariants
1. **Owner Isolation**: Every `documents/{docId}`, `papers/{paperId}`, and `activityLogs/{logId}` belongs strictly to `ownerId == request.auth.uid`. Non-admin users cannot read, list, update, or delete records owned by another user.
2. **Role Escalation Prevention**: Users creating their `users/{userId}` profile can only assign `role` to `'educator'` or `'student'`. Self-assigning `'admin'` is rejected. Updates to `users/{userId}` by the owner cannot alter `uid`, `email`, `role`, or `createdAt`.
3. **Master Gate on Document Chunks**: Subcollection `documents/{docId}/chunks/{chunkId}` verifies parent ownership via `get()`/`exists()` on `/documents/{docId}`.
4. **Verified Identity & Server Timestamps**: All authenticated writes require `request.auth.token.email_verified == true` and enforce `createdAt == request.time` / `updatedAt == request.time`.
5. **Bounded Sizes**: All string fields, document IDs (`^[a-zA-Z0-9_\-]+$`, max 128), and arrays (`detectedTopics`, `sections`, `instructions`, `topics`) enforce strict upper bounds.

## 2. Adversarial Payload Matrix ("Dirty Dozen")
1. **Self-Admin Escalation**: `POST /users/{uid}` with `role: "admin"` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Document Read**: User B calling `get /documents/{docA}` -> `PERMISSION_DENIED`.
3. **Blanket Collection Scrape**: User B calling `list /papers` without `where('ownerId', '==', uidB)` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: `POST /papers/{id}` adding `isFeatured: true` -> `PERMISSION_DENIED` (`hasOnly` rejection).
5. **Client Timestamp Forgery**: `POST /papers/{id}` with `createdAt` in the past -> `PERMISSION_DENIED` (`== request.time`).
6. **Owner Reassignment**: `PATCH /papers/{id}` changing `ownerId` -> `PERMISSION_DENIED`.
7. **Unverified Email Spoof**: User with `email_verified: false` attempting `POST /documents/{id}` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Document ID > 128 chars or containing `/` / `$` -> `PERMISSION_DENIED` (`isValidId`).
9. **Resource Exhaustion**: `summary` > 4000 chars or `extractedText` > 250000 chars -> `PERMISSION_DENIED`.
10. **Orphan Chunk Creation**: `POST /documents/nonexistent/chunks/c1` -> `PERMISSION_DENIED` (`exists()` check).
11. **Non-Admin App Settings Tampering**: Non-admin writing `/appSettings/global` -> `PERMISSION_DENIED`.
12. **PII Leak on Users List**: Non-admin calling `list /users` -> `PERMISSION_DENIED`.
