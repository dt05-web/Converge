import {deepContracts as previous} from './dataset.js';
import {deepContracts as fresh} from './fresh-dataset.js';
export type {Contract} from './dataset.js';
export {ambiguousDiagnostics,semanticPending} from './dataset.js';
// The previous evaluation has been inspected. Its six families are now opened
// development in this NEW version; the immutable initial dataset is untouched.
export const deepContracts=()=>[...previous().map(c=>({...c,split:c.split==='test'?'development' as const:c.split})),...fresh()];
