import nodemailer from 'nodemailer';
import type {Config} from './config.js';
export type Invitation={email:string;documentId:string;senderName:string;role:'viewer'|'commenter'|'editor'};
export type SendInvitation=(invitation:Invitation)=>Promise<void>;
export function invitationMessage(invitation:Invitation,origin:string){
 const url=new URL('/documents/'+invitation.documentId,origin).href;
 const roles={viewer:'Xem',commenter:'Bình luận',editor:'Chỉnh sửa'};
 // Plain text; do not include document title/content, bearer tokens or user input in headers.
 return {subject:'Lời mời cộng tác trên Converge',text:[invitation.senderName+' đã mời bạn cộng tác trên Converge.','Quyền được cấp: '+roles[invitation.role],url,'Đăng nhập bằng địa chỉ email được mời để truy cập. Nếu bạn không mong đợi lời mời, hãy bỏ qua email này.'].join('\n\n')};
}
export function smtpInvitation(config:NonNullable<Config['smtp']>,origin:string):SendInvitation{
 const transport=nodemailer.createTransport({host:config.host,port:config.port,secure:config.port===465,requireTLS:true,auth:{user:config.user,pass:config.password},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true});
 return async invitation=>{const result=await transport.sendMail({from:config.from,to:{name:'',address:invitation.email},...invitationMessage(invitation,origin)});if(!result.accepted.length)throw new Error('Invitation not accepted');};
}
