/**
 * Security Rules Verification Suite (Dirty Dozen Adversarial Payloads)
 * Intended for validation against Firebase Emulator (`@firebase/rules-unit-testing`).
 */

export const DIRTY_DOZEN_CASES = [
  {
    name: '1. Cross-user profile read/write blocked',
    path: '/users/userA',
    actorUid: 'userB',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Owner spoofing on conversation create blocked',
    path: '/users/userA/conversations/conv1',
    actorUid: 'userA',
    operation: 'create',
    payload: { ownerId: 'userB', id: 'conv1', title: 'Hijack' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Ghost field injection blocked by hasOnly',
    path: '/users/userA',
    actorUid: 'userA',
    operation: 'create',
    payload: { uid: 'userA', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Unverified email write blocked',
    path: '/users/userA/conversations/conv1',
    actorUid: 'userA',
    emailVerified: false,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Client-forged timestamp blocked',
    path: '/users/userA/conversations/conv1/messages/msg1',
    actorUid: 'userA',
    operation: 'create',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Immutable field tampering blocked',
    path: '/users/userA/conversations/conv1',
    actorUid: 'userA',
    operation: 'update',
    payload: { ownerId: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Path variable ID poisoning blocked',
    path: '/users/userA/conversations/bad$id..with/spaces',
    actorUid: 'userA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Oversized message content blocked',
    path: '/users/userA/conversations/conv1/messages/msg1',
    actorUid: 'userA',
    operation: 'create',
    payload: { contentLength: 50000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Cross-user list query scraping blocked',
    path: '/users/userA/conversations',
    actorUid: 'userB',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Orphaned message creation without parent conversation blocked',
    path: '/users/userA/conversations/missingConv/messages/msg1',
    actorUid: 'userA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Invalid theme enum value blocked',
    path: '/users/userA',
    actorUid: 'userA',
    operation: 'update',
    payload: { theme: 'neon-purple' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Message role tampering on update blocked',
    path: '/users/userA/conversations/conv1/messages/msg1',
    actorUid: 'userA',
    operation: 'update',
    payload: { role: 'system' },
    expected: 'PERMISSION_DENIED',
  },
];
