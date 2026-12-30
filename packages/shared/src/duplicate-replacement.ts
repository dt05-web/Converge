import * as Y from 'yjs';

// Two replacements of the same deleted character can have distinct insert IDs.
// Only suppress an identical insertion at the very same deleted anchor. Plain
// repeated text elsewhere and deliberate insertions have no such evidence.
export function duplicateReplacements(staged: Y.Doc, update: Uint8Array, before: Uint8Array) {
  const { structs, ds } = Y.decodeUpdate(update);
  const vector = Y.decodeStateVector(before);
  const duplicates: Y.Item[] = [];
  for (const incoming of structs) {
    if (!(incoming instanceof Y.Item) || !(incoming.content instanceof Y.ContentString)) continue;
    if (!incoming.origin || !Y.isDeleted(ds, incoming.origin)) continue;
    if (incoming.id.clock < (vector.get(incoming.id.client) ?? 0)) continue;
    const history = staged.store.clients.get(incoming.id.client);
    if (!history?.length || history[history.length-1]!.id.clock + history[history.length-1]!.length <= incoming.id.clock) continue;
    const item = Y.getItem(staged.store, incoming.id);
    if (!(item instanceof Y.Item) || item.deleted || !(item.content instanceof Y.ContentString)) continue;
    const value = incoming.content.str;
    if (!Y.compareIDs(item.id, incoming.id) || item.content.str !== value) continue;
    const neighbor = [item.left, item.right].find(other => other && !other.deleted &&
      other.id.client !== item.id.client && other.content instanceof Y.ContentString &&
      other.content.str === value && Y.compareIDs(other.origin, item.origin) &&
      Y.compareIDs(other.rightOrigin, item.rightOrigin));
    if (!neighbor) continue;
    const alreadyCommitted = neighbor.id.clock < (vector.get(neighbor.id.client) ?? 0);
    if (alreadyCommitted || item.id.client > neighbor.id.client) duplicates.push(item);
  }
  return duplicates;
}

/** Never expose an unconfirmed duplicate to a live editor or its cache. */
export function wouldDuplicateReplacement(doc: Y.Doc, update: Uint8Array) {
  const { structs, ds } = Y.decodeUpdate(update);
  if (!structs.some(item => item instanceof Y.Item && item.content instanceof Y.ContentString &&
    item.origin && Y.isDeleted(ds, item.origin))) return false;
  const staged = new Y.Doc();
  try {
    Y.applyUpdate(staged, Y.encodeStateAsUpdate(doc));
    const vector = Y.encodeStateVector(staged);
    Y.applyUpdate(staged, update);
    return duplicateReplacements(staged, update, vector).length > 0;
  } finally { staged.destroy(); }
}
