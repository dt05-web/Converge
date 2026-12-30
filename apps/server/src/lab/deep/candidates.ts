import { validateContent,type CandidateQuality,type RichMergeInput,type NeuralObservation } from '@converge/shared';
import { composeSnapshotOperations,operationKey } from '../../../../../packages/shared/src/merge/operation-ai.js';
import {boundaryChoices} from '../../../../../packages/shared/src/merge/boundary-choices.js';
import { qualityCandidate } from '../v3/generator.js';
export function generateOperationCandidates(input:RichMergeInput,observations:NeuralObservation[]=[]):CandidateQuality[]{
 const result:CandidateQuality[]=[];for(const targetFirst of[false,true]){const composition=composeSnapshotOperations(input.base,input.source,input.target,{targetFirst});if(composition.status!=='COMPOSED'||!composition.result)continue;try{validateContent(composition.result);}catch{continue;}if(result.some(c=>operationKey(c.result)===operationKey(composition.result)))continue;
  const candidate=qualityCandidate(input,composition.result,'deterministic','COMPOSE_UNAMBIGUOUS_SNAPSHOT_OPERATIONS',observations,[{side:'base/source/target',start:0,end:0,method:'literal-snapshot-operation-composition-v1; not CRDT history'}]);
  candidate.reasoning='Kết hợp thao tác theo mapping snapshot literal duy nhất; xóa khác vùng được giữ như thao tác, không bị mặc định là mất dữ liệu. Cần người dùng duyệt ngữ nghĩa.';
  candidate.assumptions.push('Snapshot chỉ cho giả thuyết mapping; không suy diễn tác giả, lịch sử CRDT hay sự tương thích ngữ nghĩa.');result.push(candidate);
 }
 for(const [structural,edited]of [[input.source,input.target],[input.target,input.source]])for(const choice of boundaryChoices(input.base,structural!,edited!)){
  const candidate=qualityCandidate(input,choice.content,'deterministic','USER_CHOICE_BOUNDARY_AFFINITY');candidate.assumptions.push(`Vị trí chèn ở ranh giới có ít nhất hai cách gắn hợp lý. Phương án này gắn ${choice.affinity==='left'?'đoạn trước':'đoạn sau'}; cần người dùng chọn, không có lịch sử xác nhận.`);candidate.reasoning='Hai phương án ranh giới để đối chiếu; bộ ghép tự động vẫn abstain. Không suy ra ý định từ Yjs affinity.';candidate.verification.status=candidate.verification.status==='FAIL'?'FAIL':'UNKNOWN';candidate.riskFeatures.uncertainty=1;result.push(candidate);
 }
 return result;
}
