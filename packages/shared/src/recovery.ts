import type { JSONContent } from '@tiptap/core';
import type {PageLayout} from './page-layout';

export type RecoveryReviewItem = {
  blockIndex: number | null;
  base: string;
  local: string;
  server: string;
  merged: string;
  duplicatePrevented?: boolean;
  kind: 'text' | 'structure' | 'format' | 'layout';
  /** Client-reported local/base evidence, not a trusted revision or a patch.
   * Stored only for table recovery warnings and fetched separately. */
  richEvidence?: {base:JSONContent|null;local:JSONContent;server:JSONContent;merged:JSONContent};
};
export function retainTableRecoveryEvidence(items:RecoveryReviewItem[],base:JSONContent|null,local:JSONContent,server:JSONContent,merged:JSONContent){
 const tables=(doc:JSONContent|null):string=>{
  const result:JSONContent[]=[];
  const visit=(node:JSONContent)=>{if(node.type==='table'){result.push(node);return;}for(const child of node.content??[])visit(child);};
  if(doc)visit(doc);return JSON.stringify(result);
 };
 const b=tables(base),l=tables(local),s=tables(server),m=tables(merged);
 // Even identical visible base/server content can hide a replaced CRDT
 // identity. A local table edit absent from the merged result needs review.
 if(base?l===b||l===m&&(s===b||s===l):l===m)return;
 if([b,l,s,m].every(v=>v==='[]'))return;
 const existing=items.find(i=>i.kind==='structure');
 const warning=existing??{blockIndex:null,kind:'structure' as const,base:base?text(base):'Không có mốc trước mất kết nối',local:text(local),server:text(server),merged:text(merged)};
 warning.richEvidence={base,local,server,merged};
 if(!existing)items.push(warning);
}

function text(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(text).join(['doc', 'bulletList', 'orderedList', 'listItem'].includes(node.type ?? '') ? '\n' : '');
}
const same = (a: JSONContent, b: JSONContent) => JSON.stringify(a) === JSON.stringify(b);
const word = (value: string | undefined) => !!value && /[\p{L}\p{N}\p{M}_]/u.test(value);

/** A deliberately conservative range, expanded across a word/number. In
 * particular, editing opposite digits of "10" must not be deemed disjoint. */
function changeRange(base: string, variant: string): { start: number; end: number } | null {
  if (base === variant) return null;
  let start = 0, end = base.length, changedEnd = variant.length;
  while (start < end && start < changedEnd && base[start] === variant[start]) start++;
  while (end > start && changedEnd > start && base[end - 1] === variant[changedEnd - 1]) { end--; changedEnd--; }
  const insertion = start === end;
  // Inserting a separate word between/after punctuation does not change the
  // preceding token. Inserting a digit into a number does.
  if (!insertion || word(variant[start]) || word(variant[changedEnd - 1])) {
    while (start > 0 && word(base[start - 1])) start--;
    while (end < base.length && word(base[end])) end++;
  }
  return { start, end };
}
function intersects(a: { start: number; end: number }, b: { start: number; end: number }) {
  if (a.start === a.end && b.start === b.end) return a.start === b.start;
  if (a.start === a.end) return a.start > b.start && a.start < b.end;
  if (b.start === b.end) return b.start > a.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
}
function standaloneAppend(base: string, value: string) {
  if (!value.startsWith(base)) return false;
  const addition = value.slice(base.length);
  return addition.length > 0 && (!word(base.at(-1)) || !word(addition[0]));
}
function item(blockIndex: number | null, base: JSONContent, local: JSONContent, server: JSONContent, merged: JSONContent, kind: RecoveryReviewItem['kind']): RecoveryReviewItem {
  return { blockIndex, base: text(base), local: text(local), server: text(server), merged: text(merged), kind };
}

/** Flags possibly overlapping reconnect edits; it neither understands meaning
 * nor selects a winning value. Inputs are validated rich text by the caller.
 * Structural ambiguity deliberately produces a coarse, unanchored warning. */
export function detectRecoveryOverlap(base: JSONContent, local: JSONContent, server: JSONContent, merged: JSONContent): RecoveryReviewItem[] {
  if (same(base, local) || same(base, server) || (same(local, server) && same(local, merged))) return [];
  const b = base.content ?? [], l = local.content ?? [], s = server.content ?? [], m = merged.content ?? [];
  if (b.length !== l.length || b.length !== s.length || b.length !== m.length || b.some((node, index) => node.type !== l[index]?.type || node.type !== s[index]?.type || node.type !== m[index]?.type)) {
    return [item(null, base, local, server, merged, 'structure')];
  }
  const result: RecoveryReviewItem[] = [];
  for (let index = 0; index < b.length; index++) {
    const original = b[index]!, own = l[index]!, other = s[index]!, combined = m[index]!;
    if (same(original, own) || same(original, other)) continue;
    // Identical intended edits can introduce distinct CRDT inserts, e.g. 10 → 15 + 15 → 155.
    if (same(own, other)) {
      if (!same(own, combined)) {
        const kind = original.type === 'table' ? 'structure' : text(own) === text(combined) ? 'format' : 'text';
        result.push(item(index, original, own, other, combined, kind));
      }
      continue;
    }
    // A table is not a flat text string: disjoint ranges can address the
    // wrong cell after a structural move. Retain both versions for review.
    if(original.type==='table'){
      result.push(item(index, original, own, other, combined, 'structure'));
      continue;
    }
    const bt = text(original), lt = text(own), st = text(other);
    if (bt === lt || bt === st) {
      result.push(item(index, original, own, other, combined, 'format'));
    } else {
      if (standaloneAppend(bt, lt) && standaloneAppend(bt, st)) continue;
      const left = changeRange(bt, lt), right = changeRange(bt, st);
      if (left && right && intersects(left, right)) result.push(item(index, original, own, other, combined, 'text'));
    }
  }
  return result;
}

/** Geometry and running-region choices belong to the replicated layout map,
 * not the text tree. Review divergent choices; do not overwrite CRDT state.
 * Report only changed, validated fields, retaining all four versions. */
export function detectRecoveryLayout(b:PageLayout|null,l:PageLayout,s:PageLayout,m:PageLayout,expected:PageLayout|null):RecoveryReviewItem[] {
  if(!b)return JSON.stringify(l)===JSON.stringify(s)?[]:[{blockIndex:null,kind:'layout',base:'Không có mốc thiết lập trang trước mất kết nối',local:JSON.stringify(l),server:JSON.stringify(s),merged:JSON.stringify(m)}];
  if(expected&&(Object.keys(m) as (keyof PageLayout)[]).every(k=>expected[k]===m[k]))return [];
  const keys=(Object.keys(b) as (keyof PageLayout)[]).filter(k=>b[k]!==l[k]||b[k]!==s[k]||b[k]!==m[k]);
  if(!keys.length)return [];
  const display=(v:PageLayout)=>JSON.stringify(Object.fromEntries(keys.map(k=>[k,v[k]])),null,2);
  return [{blockIndex:null,kind:'layout',base:display(b),local:display(l),server:display(s),merged:display(m)}];
}
