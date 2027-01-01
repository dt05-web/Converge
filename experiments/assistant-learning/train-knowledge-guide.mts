import {fitLogistic} from '../arsm/learning.js';
import {guides,knowledgeFeatures} from '../../apps/server/src/assistant/knowledge-guide.js';
import {readFileSync,writeFileSync} from 'node:fs';
const topics={
 crdt:['CRDT','CRDT và hội tụ','CRDT xử lý xung đột','hợp nhất khi cùng sửa'],
 webrtc:['WebRTC','WebRTC ngang hàng','WebRTC DataChannel','DataChannel'],
 websocket:['WebSocket','WebSocket kết nối hai chiều','kết nối hai chiều','WebSocket khi nối lại'],
 offline:['ngoại tuyến','mất mạng','offline lưu cục bộ','đồng bộ lại sau khi mất mạng'],
 cache:['cache','bộ nhớ đệm','cache khi dữ liệu thay đổi','bộ nhớ đệm trong trình duyệt'],
 other:['độ trễ','báo cáo','bộ nhớ cá nhân','nhánh tài liệu'],
};
const rows=Object.entries(topics).flatMap(([family,phrases])=>phrases.map((phrase,i)=>({
 family,category:'knowledge',sampleId:family+i,x:knowledgeFeatures(phrase)
})));
const model=Object.fromEntries(Object.keys(guides).map(name=>{
 const fitted=fitLogistic(rows.map(row=>({...row,y:Number(row.family===name)})),1200,.2,.001);
 return [name,fitted.model.weights.map(w=>Number(w.toFixed(4)))];
}));
const path='apps/server/src/assistant/knowledge-guide.ts';
const source=readFileSync(path,'utf8');
writeFileSync(path,source.replace(/const weights:Record<string,number\[\]>=.*;/u,'const weights:Record<string,number[]>='+JSON.stringify(model)+';'));
console.log('Training examples',rows.length,'topics',Object.keys(model).length);
