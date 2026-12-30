import { pageDimensions, type PageGeometry } from '@converge/shared';

export const PX_PER_MM = 96 / 25.4;
export const UNIT_FACTORS = { mm: 1, cm: 10, in: 25.4 } as const;
export type RulerUnit = keyof typeof UNIT_FACTORS;
export type MarginEdge = 'left' | 'right' | 'top' | 'bottom';
export function physicalDelta(delta: number, rendered: number, physical: number) {
  if (!Number.isFinite(delta) || !(rendered > 0) || !(physical > 0)) return 0;
  return delta * physical / rendered;
}
export function marginBounds(layout: PageGeometry, edge: MarginEdge) {
  const d = pageDimensions(layout);
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;
  const size = edge === 'left' || edge === 'right' ? d.width : d.height;
  return { min: 8, max: Math.min(45, size - layout[opposite[edge]] - 20) };
}
export function clampRuler(value: number, min: number, max: number, quantum = 1) {
  return Math.max(min, Math.min(max, Math.round(value / quantum) * quantum));
}
export function displayMeasure(mm: number, unit: RulerUnit) {
  return Number((mm / UNIT_FACTORS[unit]).toFixed(unit === 'in' ? 3 : 2)) + ' ' + unit;
}
export function rulerTicks(length: number, unit: RulerUnit, origin=0) {
  const major = unit === 'in' ? 25.4 : 10;
  const divisions = unit === 'in' ? 8 : 10;
  const minor=major/divisions;
  const first=Math.ceil(-origin/minor-1e-6),last=Math.floor((length-origin)/minor+1e-6);
  return Array.from({length:Math.max(0,last-first+1)},(_,n)=>{
    const i=first+n,majorTick=i%divisions===0;
    return {mm:Math.max(0,Math.min(length,origin+i*minor)),major:majorTick,medium:!majorTick&&i%(divisions/2)===0,label:majorTick?String(Number((Math.abs(i*minor)/UNIT_FACTORS[unit]).toFixed(2))):''};
  });
}
