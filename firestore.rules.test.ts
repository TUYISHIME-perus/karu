/**
 * Security TDD Spec for GS Karuganda Firestore Rules.
 * Verifies the "Dirty Dozen" adversarial payloads against the Eight Pillars invariants.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  auth: { uid?: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Write to Public Overview',
    collectionPath: '/public_site/overview',
    operation: 'create',
    auth: null,
    payload: { schoolName: 'Hacked School' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Email Admin Spoof',
    collectionPath: '/public_site/overview',
    operation: 'update',
    auth: { uid: 'spoof-1', email: 'elietuyishime01@gmail.com', email_verified: false },
    payload: { schoolName: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Non-Admin Verified User Write',
    collectionPath: '/public_media/slot_logo',
    operation: 'create',
    auth: { uid: 'user-2', email: 'student@example.com', email_verified: true },
    payload: { id: 'slot_logo', kind: 'logo', dataUrl: 'https://evil.test/logo.png' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Self-Assigned Admin Escalation',
    collectionPath: '/admins/user-2',
    operation: 'create',
    auth: { uid: 'user-2', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'user-2', email: 'attacker@example.com', grantedByUid: 'user-2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow / Ghost Field Injection on Overview',
    collectionPath: '/public_site/overview',
    operation: 'update',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { isRootSuperuser: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Ghost Field on Public Media',
    collectionPath: '/public_media/slot_hero',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { id: 'slot_hero', kind: 'hero', hiddenScript: '<script>' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'UID Spoofing on Write',
    collectionPath: '/public_media/slot_hero',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { id: 'slot_hero', kind: 'hero', uploadedByUid: 'forged-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID Poisoning with Invalid Characters',
    collectionPath: '/public_media/invalid id with spaces!',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { id: 'invalid id with spaces!' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized Denial-of-Wallet Payload',
    collectionPath: '/public_media/slot_hero',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { id: 'slot_hero', kind: 'hero', dataUrl: 'x'.repeat(900001) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forged Client Timestamp',
    collectionPath: '/public_media/slot_hero',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'elietuyishime92@gmail.com', email_verified: true },
    payload: { id: 'slot_hero', kind: 'hero', updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unfiltered Scraping of Hidden Media',
    collectionPath: '/public_media',
    operation: 'list',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Reading Private Admin Registry or Backups',
    collectionPath: '/school_backups/fees_state',
    operation: 'get',
    auth: { uid: 'user-2', email: 'visitor@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Cross-User Social Backup Tampering',
    collectionPath: '/user_social_backups/user-1',
    operation: 'update',
    auth: { uid: 'user-2', email: 'other@example.com', email_verified: true },
    payload: { ownerUid: 'user-1', ownerEmail: 'other@example.com' },
    expected: 'PERMISSION_DENIED',
  },
];
