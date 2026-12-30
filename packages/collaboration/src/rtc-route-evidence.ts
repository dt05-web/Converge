export type IceRouteEvidence = {
  route: 'relay' | 'direct' | 'unknown';
  localType: string | null;
  remoteType: string | null;
  protocol: string | null;
};
type Stat={id:string;type:string;[field:string]:unknown};
const candidateTypes=new Set(['host','srflx','prflx','relay']);
const unknown=():IceRouteEvidence=>({route:'unknown',localType:null,remoteType:null,protocol:null});
// Only selected successful pairs count. Nominated/gathered relay candidates
// alone are not evidence that application traffic traverses TURN.
export function selectedIceRoute(report:Iterable<[string,Stat]>):IceRouteEvidence{
 const stats=new Map(report);
 const pairIds=new Set<string>();
 for(const stat of stats.values())if(stat.type==='transport'&&typeof stat.selectedCandidatePairId==='string')pairIds.add(stat.selectedCandidatePairId);
 if(pairIds.size!==1)return unknown();
 const pair=stats.get([...pairIds][0]!);
 if(pair?.type!=='candidate-pair'||pair.state!=='succeeded'||typeof pair.localCandidateId!=='string'||typeof pair.remoteCandidateId!=='string')return unknown();
 const local=stats.get(pair.localCandidateId),remote=stats.get(pair.remoteCandidateId);
 if(local?.type!=='local-candidate'||remote?.type!=='remote-candidate')return unknown();
 const localType=typeof local.candidateType==='string'&&candidateTypes.has(local.candidateType)?local.candidateType:null;
 const remoteType=typeof remote.candidateType==='string'&&candidateTypes.has(remote.candidateType)?remote.candidateType:null;
 const protocol=local.protocol==='udp'||local.protocol==='tcp'?local.protocol:null;
 return {route:localType==='relay'||remoteType==='relay'?'relay':localType&&remoteType?'direct':'unknown',localType,remoteType,protocol};
}
