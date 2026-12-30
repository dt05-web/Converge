import * as Y from 'yjs';

/** Delete sets can make an already integrated update longer than two bytes. */
export function hasUnseenChanges(server: Y.Doc, update: Uint8Array): boolean {
  const candidate = new Y.Doc();
  try {
    const before = Y.encodeStateAsUpdate(server);
    Y.applyUpdate(candidate, before);
    Y.applyUpdate(candidate, update);
    const after = Y.encodeStateAsUpdate(candidate);
    return before.length !== after.length || before.some((value, index) => after[index] !== value);
  } finally { candidate.destroy(); }
}
