import type {CandidateQuality} from '@converge/shared';
import {contentToText} from '@converge/shared';
import {semanticFeatures,names as oldNames} from '../semantic-features.js';
const norm=(s:string)=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
const paragraphs=(s:string)=>s.split(/\n+/u).map(norm).filter(Boolean);
const nums=(s:string)=>s.match(/\d+(?:[,.]\d+)?/gu)??[];
const coverage=(expected:string[],actual:string[])=>expected.filter(s=>actual.includes(s)).length/Math.max(1,expected.length);
export const names=[...oldNames,'new-source-disclosures','new-target-disclosures','both-branch-disclosures','unsupported-number-fraction','retained-input-number-fraction','unsupported-paragraph-fraction','source-target-balance','missing-disclosure-number-interaction'];
/** Only visible base/source/target and candidate text enter these features.
 * No required spans, labels, IDs, split names or generator flags are accepted. */
export function features(c:CandidateQuality){
 const base=paragraphs(contentToText(c.richInput.base)),source=paragraphs(contentToText(c.richInput.source)).filter(s=>!base.includes(s)),target=paragraphs(contentToText(c.richInput.target)).filter(s=>!base.includes(s)),actual=paragraphs(c.text??''),a=coverage(source,actual),b=coverage(target,actual),known=[...base,...source,...target],knownNums=nums(known.join(' ')),actualNums=nums(c.text??''),extra=actualNums.filter(n=>!knownNums.includes(n)).length/Math.max(1,actualNums.length),numberCoverage=coverage([...new Set(knownNums)],actualNums),unknown=actual.filter(p=>!known.includes(p)).length/Math.max(1,actual.length);
 return[...semanticFeatures(c),a,b,a*b,extra,numberCoverage,unknown,Math.min(a,b),(1-Math.min(a,b))*(1-numberCoverage)];
}
