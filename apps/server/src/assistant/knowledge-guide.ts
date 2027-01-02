import {foldChat} from './chat-validation.js';

export const guides = {
 crdt: 'CRDT giúp các bản sao hội tụ khi đã nhận cùng tập cập nhật. Hội tụ không bảo đảm đúng ý định của từng người. Nếu hai người cùng sửa 10 thành 15, một thuật toán hợp nhất theo ký tự có thể tạo ra 155. Đây là khả năng tùy cách biểu diễn thao tác, không phải kết quả tất yếu. Cần kiểm tra xung đột trước khi quyết định sửa.',
 webrtc: 'WebRTC cần kết nối mạng để trao đổi dữ liệu giữa các thiết bị. Kết nối có thể trực tiếp hoặc qua máy chủ TURN. Phân biệt bước thiết lập kết nối với truyền dữ liệu. Ngắt WebSocket sau khi kết nối đã thiết lập vẫn có thể truyền qua DataChannel nếu đường truyền còn hoạt động và ứng dụng thực sự dùng kênh đó.',
 websocket: 'WebSocket là kết nối hai chiều giữa máy khách và máy chủ. Phân biệt trạng thái kết nối với việc đã lưu dữ liệu. Khi nối lại, ứng dụng cần đối chiếu các cập nhật còn thiếu.',
 offline: 'Chỉnh sửa ngoại tuyến có thể được lưu trên thiết bị. Chỉ xác nhận đã đồng bộ khi cập nhật thực sự đến bản sao đích. Phân biệt lưu cục bộ, gửi lại và xác nhận từ máy chủ.',
 cache: 'Bộ nhớ đệm giữ bản sao để giảm thời gian truy cập. Dữ liệu có thể cũ sau khi nguồn thay đổi. Ví dụ cần nêu cách làm mới hoặc vô hiệu hóa bản sao.',
 api:'API định nghĩa cách phần mềm giao tiếp với nhau. Phân biệt giao diện với phần triển khai, không giới hạn API ở HTTP.',
 latency:'Độ trễ đo thời gian chờ, thường tính bằng mili giây. Phân biệt thời gian một chiều với thời gian khứ hồi và thông lượng.',
 branch:'Nhánh là dòng phát triển riêng của tài liệu. Các thay đổi trên nhánh cần được hợp nhất để xuất hiện trong nhánh đích.',
 snapshot:'Bản chụp lưu trạng thái tại một thời điểm. Khôi phục cần kiểm tra phiên bản và quyền, tránh ghi đè thay đổi mới.',
 permissions:'Phân biệt xác thực danh tính và phân quyền thao tác. Quyền xem, bình luận và chỉnh sửa phụ thuộc vai trò và chính sách tài liệu.',
};

export function knowledgeFeatures(request:string){
 const text=foldChat(request);
 return [
  /\bcrdt\b/u, /\bwebrtc\b/u, /\bwebsocket\b/u, /ngoai tuyen|mat mang|offline/u,
  /bo nho dem|cache/u, /hoi tu|hop nhat|xung dot/u, /datachannel|ngang hang/u,
  /luu cuc bo|dong bo lai/u, /ket noi hai chieu/u,
  /\bapi\b|giao dien lap trinh/u, /do tre|latency/u, /nhanh tai lieu|nhanh phu|\bbranch\b/u,
  /ban chup|snapshot/u, /phan quyen|quyen truy cap|quyen chinh sua/u,
 ].map(pattern=>Number(pattern.test(text)));
}

export function concurrentEditExplanation(request:string){
 const text=foldChat(request);
 if(!/\b(?:hai|2) (?:nguoi|may|thiet bi|ban sao)\b/u.test(text)||!/\b(?:cung|dong thoi|song song)\b/u.test(text)||!/\b(?:vi sao|tai sao|nguyen nhan|giai thich|co the|ly do)\b/u.test(text))return null;
 const change=text.match(/\b(?:sua|doi|thay|chinh)(?: so)? (\d{1,12}) (?:thanh|sang|bang) (\d{1,12})\b/u);
 if(change){
  const [,before,after]=change;
  if(!before||!after||before.length!==after.length)return null;
  const differences=[...before].flatMap((digit,i)=>digit===after[i]?[]:[i]);
  if(differences.length!==1)return null;
  const pos=differences[0]!,insert=after[pos]!;
  const merged=after.slice(0,pos)+insert+after.slice(pos);
  if((text.match(/\b\d+\b/gu)??[]).some(value=>![before,after,merged,'2'].includes(value)))return null;
  return `Cả hai người đều sửa ${before} thành ${after}. Nếu mỗi người xóa chữ số ${before[pos]} và chèn ${insert} ở cùng vị trí, hệ thống có thể gộp cả hai lần chèn thành ${insert}${insert}. Khi đó kết quả là ${merged}. Muốn xác nhận nguyên nhân thực tế cần kiểm tra lịch sử thao tác.`;
 }
 if(!/\b(?:dong bo|hop nhat)\b/u.test(text)||!/\b(?:sai|y dinh|xung dot)\b/u.test(text)||/\d/u.test(text))return null;
 return 'Hai bản sao có thể đồng bộ nhưng cùng chứa một kết quả sai ý định. Ví dụ, cả hai người cùng sửa 10 thành 15. Nếu mỗi người xóa 0 và chèn 5, hệ thống có thể giữ cả hai lần chèn ở cùng vị trí, tạo thành 155. Cần kiểm tra lịch sử thao tác để xác nhận nguyên nhân.';
}

export function knowledgeGuide(request:string){
 const text=foldChat(request);
 const features=knowledgeFeatures(request);
 const sync=/\b(?:dong bo|hoi tu|hop nhat)\b/u.test(text)&&/\b(?:y dinh|cung luc|dong thoi|ban sao|xung dot|cung sua)\b/u.test(text);
 if(!features.some(Boolean)&&!sync)return '';
 const selected=Object.entries(weights).filter(([name,row])=>{
  if(name==='crdt'&&sync)return true;
  const score=features.reduce((sum,value,i)=>sum+value*row[i]!,row[features.length]!);
  if(name==='crdt'&&!features[0]&&!/tai lieu|ban sao|dong bo|chinh sua|cung sua/u.test(text))return false;
  return score>0;
 });
 const evidence=selected.map(([name])=>guides[name as keyof typeof guides]);
 if(sync)evidence.unshift('Đồng bộ không đòi hỏi các thiết bị cập nhật cùng lúc. Phân biệt thời điểm nhận cập nhật, trạng thái hội tụ và ý định của người sửa. Dùng ví dụ hai người sửa cùng một số để minh họa.');
 return evidence.join('\n');
}

const examples:Record<string,string>={
 webrtc:'WebRTC giúp hai thiết bị trao đổi âm thanh, video hoặc dữ liệu qua mạng. Ví dụ, hai trình duyệt có thể dùng DataChannel để gửi thay đổi trong tài liệu. Nếu kết nối trực tiếp bị chặn, dữ liệu có thể đi qua máy chủ TURN. Khi WebSocket ngắt, việc đồng bộ chỉ tiếp tục nếu DataChannel còn hoạt động và ứng dụng dùng kênh đó để gửi thay đổi.',
 websocket:'WebSocket duy trì kết nối hai chiều giữa trình duyệt và máy chủ. Ví dụ, khi bạn gõ một chữ, trình duyệt gửi thay đổi lên máy chủ để chuyển cho người đang cùng sửa. Nếu kết nối bị ngắt, ứng dụng cần nối lại và kiểm tra các cập nhật còn thiếu. Việc gửi thành công chưa chứng minh dữ liệu đã được lưu.',
 cache:'Bộ nhớ đệm giữ bản sao dữ liệu để truy cập nhanh hơn. Ví dụ, trình duyệt có thể dùng lại ảnh đã tải khi mở tài liệu lần sau. Nếu ảnh gốc thay đổi, ứng dụng cần kiểm tra phiên bản hoặc làm mới bản sao để tránh hiển thị ảnh cũ.',
 api:'API là giao diện quy định cách một chương trình yêu cầu chương trình khác thực hiện công việc. Ví dụ, khi bạn mở danh sách tài liệu, giao diện Converge gọi API để lấy danh sách mà tài khoản được phép xem. API quy định dữ liệu cần gửi và kết quả trả về.',
 latency:'Độ trễ là thời gian từ lúc gửi một yêu cầu đến khi nhận được phản hồi, nếu đo theo thời gian khứ hồi. Ví dụ, gửi lúc 10:00:00.000 và nhận lúc 10:00:00.120 thì độ trễ khứ hồi là 120 ms. Khi báo cáo cần ghi rõ điểm bắt đầu và kết thúc phép đo.',
 branch:'Nhánh tài liệu cho phép bạn chỉnh sửa một phiên bản riêng. Ví dụ, bạn tạo nhánh để thử viết lại chương mở đầu. Người đọc nhánh chính vẫn thấy bản cũ cho đến khi thay đổi được hợp nhất vào đó.',
 snapshot:'Bản chụp là trạng thái của tài liệu tại một thời điểm. Ví dụ, bạn lưu bản chụp trước khi sửa chương 2 để có thể đối chiếu với bản sau khi sửa. Khi khôi phục, cần kiểm tra các thay đổi mới để tránh ghi đè công việc của người khác.',
 permissions:'Phân quyền xác định tài khoản được phép làm gì với tài liệu. Ví dụ, người xem có thể đọc nhưng không thể sửa nội dung. Máy chủ cần kiểm tra quyền khi nhận yêu cầu chỉnh sửa, kể cả khi giao diện đã ẩn nút sửa.',
};

export function knowledgeExample(request:string){
 const text=foldChat(request).replace(/[?.!]+$/u,'');
 const match=/^(?:(?:hay |ban )?giai thich (?:ve )?)?([a-z ]{2,36}?)(?: la gi| bang (?:mot )?vi du(?: thuc te)?| mot cach de hieu)?$/u.exec(text);
 if(!match||!/(?:^giai thich | giai thich | la gi$| bang | de hieu$)/u.test(text))return null;
 const topic=match[1]!;
 const guide=knowledgeGuide(topic);
 const names=Object.keys(guides).filter(name=>guide===guides[name as keyof typeof guides]);
 if(names.length!==1||topic.split(' ').length>4||/\b(?:va|hay|khong|so sanh|trong|cua|voi|khi|du an|toi|key|token|rest|graphql|http|bao mat|mat khau)\b/u.test(topic))return null;
 return examples[names[0]!]??null;
}

// Generated by experiments/assistant-learning/train-knowledge-guide.mts.
const weights:Record<string,number[]>={"crdt":[5.989,-0.7409,-0.8338,-0.985,-1.0659,4.032,-0.7409,-0.4339,-0.5778,-1.0659,-1.0659,-1.0659,-1.0659,-1.0659,-4.1866],"webrtc":[-0.768,5.7177,-0.9118,-1.0702,-1.1618,-1.0265,5.7177,-0.4667,-0.6348,-1.1618,-1.1618,-1.1618,-1.1618,-1.1618,-3.9255],"websocket":[-0.8229,-0.8639,6.3422,-1.1469,-1.2483,-1.0985,-0.8639,-0.4955,5.5408,-1.2483,-1.2483,-1.2483,-1.2483,-1.2483,-3.8099],"offline":[-0.6487,-0.6785,-0.7589,7.135,-0.9733,-0.869,-0.6785,1.9165,-0.5237,-0.9733,-0.9733,-0.9733,-0.9733,-0.9733,-4.5297],"cache":[-0.6738,-0.7052,-0.791,-0.9378,7.6245,-0.9022,-0.7052,-0.4155,-0.5468,-1.013,-1.013,-1.013,-1.013,-1.013,-4.4697],"api":[-0.6738,-0.7052,-0.791,-0.9378,-1.013,-0.9022,-0.7052,-0.4155,-0.5468,7.6245,-1.013,-1.013,-1.013,-1.013,-4.4697],"latency":[-0.6738,-0.7052,-0.791,-0.9378,-1.013,-0.9022,-0.7052,-0.4155,-0.5468,-1.013,7.6245,-1.013,-1.013,-1.013,-4.4697],"branch":[-0.6738,-0.7052,-0.791,-0.9378,-1.013,-0.9022,-0.7052,-0.4155,-0.5468,-1.013,-1.013,7.6245,-1.013,-1.013,-4.4697],"snapshot":[-0.6738,-0.7052,-0.791,-0.9378,-1.013,-0.9022,-0.7052,-0.4155,-0.5468,-1.013,-1.013,-1.013,7.6245,-1.013,-4.4697],"permissions":[-0.6738,-0.7052,-0.791,-0.9378,-1.013,-0.9022,-0.7052,-0.4155,-0.5468,-1.013,-1.013,-1.013,-1.013,7.6245,-4.4697]};
