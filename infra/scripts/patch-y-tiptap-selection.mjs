import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// y-tiptap 3.0.12 restores a numeric position as a TextSelection during
// bootstrap and plugin remount. A position at a block boundary is not a
// text endpoint. Use the normal selection mapping for an unchanged doc.
const require = createRequire(import.meta.url);
const esModule = fileURLToPath(import.meta.resolve('@tiptap/y-tiptap'));
const commonJs = require.resolve('@tiptap/y-tiptap');
for (const [file, prefix] of [[esModule, ''], [commonJs, 'prosemirror_state.']]) {
  const source = readFileSync(file, 'utf8');
  const before = `tr.setSelection(${prefix}TextSelection.create(tr.doc, clampedAnchor, clampedHead));`;
  const after = `tr.setSelection(tr.doc.eq(this.view.state.doc)
          ? ${prefix}Selection.fromJSON(tr.doc, sel.toJSON())
          : sel instanceof ${prefix}AllSelection
            ? new ${prefix}AllSelection(tr.doc)
            : ${prefix}TextSelection.between(tr.doc.resolve(clampedAnchor), tr.doc.resolve(clampedHead)));`;
  if (source.includes(after)) continue;
  if (source.split(before).length !== 2) throw new Error('Review the y-tiptap selection fix for the installed release.');
  writeFileSync(file, source.replace(before, after));
}
