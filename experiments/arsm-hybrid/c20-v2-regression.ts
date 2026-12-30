import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {analyzeHybrid,verifyHybridCandidate,FUSION_VERSION} from '../../apps/server/src/lab/hybrid/engine.js';
import type {TrainingInput} from '@converge/shared';

const round=process.argv[2]??'r37';
assert.match(round,/^r[0-9]+$/u);
const root=new URL('./',import.meta.url);
const read=async(p:string)=>JSON.parse(await readFile(new URL(p,root),'utf8'));
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const scenarios=await read('datasets/scenarios.json') as {id:string;split:string;input:TrainingInput}[];
const manifest=await read('datasets/manifest.json');
assert.equal(digest(JSON.stringify(scenarios)),manifest.dataHash);
const baseline=await read('reports/latest.json');
assert.equal(baseline.id,'2026-12-03T15-35-26-689Z','Use the original v1 frozen run only');
const previous=await read(baseline.report);
assert.equal(previous.dataHash,manifest.dataHash);
const labels=[...await read('datasets/objective-oracle.json'),...await read('datasets/logical-oracle-v2.json')] as {id:string;relation:string}[];
const benchmark=scenarios.filter(s=>s.split==='benchmark');
const results=benchmark.map(s=>{
 const result=analyzeHybrid(s.input,[],{withoutNli:true});
 assert.equal(result.productionAutoEligible,false);
 assert.ok(result.candidates.every(c=>c.autoApply===false));
 return {id:s.id,expected:labels.find(l=>l.id===s.id)?.relation??null,actual:result.fusion.relation,status:result.fusion.status};
});
const gold=results.filter(r=>r.expected!==null);
assert.equal(gold.length,previous.objectiveBenchmark.cases);
const oldCandidates=await read('runs/'+baseline.id+'/candidate-ranking.json') as {caseId:string;split:string;id:string;text:string;expected:string|null;actual:string;oracle:unknown}[];
const fixed=oldCandidates.filter(c=>c.split==='benchmark'&&c.oracle!==null);
assert.equal(fixed.length,previous.candidateMetrics.objectiveSupport);
const checked=fixed.map(c=>{
 const scenario=benchmark.find(s=>s.id===c.caseId);assert.ok(scenario);
 const actual=verifyHybridCandidate(scenario.input,c.text).verification.status;
 return {caseId:c.caseId,id:c.id,expected:c.expected,v1:c.actual,current:actual};
});
const summary={
 version:FUSION_VERSION,baselineRun:baseline.id,dataHash:manifest.dataHash,
 sourceHashes:Object.fromEntries(await Promise.all(['facts.ts','engine.ts'].map(async p=>[p,digest(await readFile(new URL('../../apps/server/src/lab/hybrid/'+p,root),'utf8'))]))),
 relation:{support:gold.length,v1Correct:Math.round(previous.methods['symbolic-only'].metrics.accuracy*gold.length),currentCorrect:gold.filter(r=>r.actual===r.expected).length,objectiveConfirmed:gold.filter(r=>r.status==='objective-confirmed').length,diagnosticWithoutGold:results.length-gold.length},
 candidate:{support:checked.length,v1Correct:checked.filter(r=>r.v1===r.expected).length,currentCorrect:checked.filter(r=>r.current===r.expected).length,currentUnsafeApprovals:checked.filter(r=>r.expected==='FAIL'&&r.current==='PASS').length,currentAbstentions:checked.filter(r=>r.current==='UNKNOWN').length,changed:checked.filter(r=>r.v1!==r.current)},
 humanReviewed:0,productionPromotion:false,neuralInference:false,
 limitations:'Development regression on previously exposed frozen inputs and identical old candidate texts. V3 fixes were motivated by known wrong-unit failures; this is not an independent holdout, human semantic benchmark, or learned ranking evaluation. No mutation of old reports or new labels.',
 results,checked
};
await writeFile(new URL('../../test-results/cluster20-'+round+'-'+(FUSION_VERSION.endsWith('-v2')?'v2':'v3')+'-regression.json',root),JSON.stringify(summary,null,2),{flag:'wx'});
console.log(JSON.stringify({version:summary.version,relation:summary.relation,candidate:summary.candidate,humanReviewed:0},null,2));
