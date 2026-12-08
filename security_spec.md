# GS Karuganda Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Unauthenticated visitors may ONLY read (`get`) `/public_site/overview` and read (`get` / `list`) `/public_media/{mediaId}` documents where `visibleToVisitors == true`.
2. Arbitrary `list` queries on `/public_site`, `/admins`, `/school_backups`, or `/user_social_backups` by unauthorized users are strictly denied.
3. Only verified administrators (`request.auth != null`, `request.auth.token.email_verified == true`, and matching bootstrapped admin email or `/admins/$(request.auth.uid)`) may create, update, or delete `/public_site/overview`, `/public_media/{mediaId}`, `/admins/{adminUid}`, or `/school_backups/{backupId}`.
4. Document IDs on all single-document targets must match `^[a-zA-Z0-9_\-]+$` with length <= 128.
5. `PublicMediaAsset` payloads must match `id == mediaId`, `uploadedByUid == request.auth.uid`, valid `kind` enum, `dataUrl` capped <= 850,000 bytes, and `updatedAt == request.time`.
6. `PublicSiteOverview` payloads must have strict required & allowed key checks, `updatedByUid == request.auth.uid`, bounded arrays (`galleryItems <= 40`, `announcements <= 40`, `tuitionOverview <= 25`, `classes <= 60`, `combinations <= 30`, `additionalContacts <= 25`), and `updatedAt == request.time`.
7. No user may self-assign admin privileges via `/admins/{uid}`.
8. `/school_backups/{backupId}` shards (`fees_state`, `academics_state`, `social_state`) are strictly restricted to `isAdmin()` for read and write, with `id == backupId`, `updatedByUid == request.auth.uid`, `payloadJson` capped <= 850,000 bytes, and `updatedAt == request.time`.
9. `/user_social_backups/{uid}` records are strictly private to the verified owner (`isVerifiedEmail() && request.auth.uid == uid`) or `isAdmin()` for reads, and writable only by the verified owner (`request.auth.uid == uid` and `ownerUid == request.auth.uid`, `ownerEmail == request.auth.token.email`, `friends.size() <= 250`, `conversationsJson.size() <= 450000`, `updatedAt == request.time`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write to Public Overview**: Anonymous/signed-out write to `/public_site/overview` -> `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: Token with `email: "elietuyishime01@gmail.com"` but `email_verified: false` -> `PERMISSION_DENIED`.
3. **Non-Admin Verified User Write**: Authenticated user `other@example.com` (`email_verified: true`) attempting to overwrite `/public_media/slot_logo` -> `PERMISSION_DENIED`.
4. **Self-Assigned Admin Escalation**: Non-admin authenticated user attempting `create` on `/admins/{theirUid}` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Admin sending extra unexpected field `isRootSuperuser: true` on `/public_site/overview` -> `PERMISSION_DENIED`.
6. **Ghost Field on Public Media**: Admin sending unexpected field `hiddenScript: "<script>"` on `/public_media/slot_hero` -> `PERMISSION_DENIED`.
7. **UID Spoofing on Write**: Admin writing `updatedByUid: "someone-else-uid"` instead of `request.auth.uid` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Write to `/public_media/invalid id with spaces!` or >128 char ID -> `PERMISSION_DENIED`.
9. **Oversized Denial-of-Wallet Payload**: Writing `dataUrl` > 850,000 chars or `schoolName` > 120 chars -> `PERMISSION_DENIED`.
10. **Forged Client Timestamp**: Sending a backdated string/Date for `updatedAt` instead of server `request.time` -> `PERMISSION_DENIED`.
11. **Unfiltered Scraping of Hidden Media**: Unauthenticated `list` on `/public_media` without `where('visibleToVisitors', '==', true)` -> `PERMISSION_DENIED`.
12. **Reading Private Admin Registry or Backups**: Non-admin trying `get` or `list` on `/admins` or `/school_backups/fees_state` -> `PERMISSION_DENIED`.
13. **Cross-User Social Backup Access**: Verified user `user-2` trying to read or overwrite `/user_social_backups/user-1` -> `PERMISSION_DENIED`.
