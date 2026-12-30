const messages = {
  register: {
    subject: 'Xác minh email để tạo tài khoản Converge',
    title: 'Xác minh địa chỉ email',
    instruction: 'Nhập mã dưới đây vào trang đăng ký Converge để hoàn tất việc tạo tài khoản.',
    notice: 'Nếu bạn không đăng ký tài khoản Converge, bạn có thể bỏ qua email này.',
  },
  login: {
    subject: 'Xác nhận đăng nhập Converge',
    title: 'Xác nhận đăng nhập',
    instruction: 'Nhập mã dưới đây vào trang đăng nhập Converge để xác minh địa chỉ email và tiếp tục.',
    notice: 'Nếu bạn không thực hiện lần đăng nhập này, hãy giữ kín mã và kiểm tra lại mật khẩu của bạn.',
  },
  reset: {
    subject: 'Mã đặt lại mật khẩu Converge',
    title: 'Đặt lại mật khẩu',
    instruction: 'Nhập mã dưới đây vào trang đặt lại mật khẩu của Converge để chọn mật khẩu mới.',
    notice: 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này. Mật khẩu hiện tại của bạn vẫn có hiệu lực.',
  },
};

export type VerificationPurpose = keyof typeof messages;

export function verificationEmail(otp: string, purpose: VerificationPurpose, existingAccount = false) {
  if (!/^[0-9]{6}$/.test(otp)) throw new Error('Mã xác minh phải gồm sáu chữ số.');
  const { subject, title, instruction, notice } = purpose === 'register' && existingAccount ? {
    subject: 'Email đã có tài khoản Converge',
    title: 'Email đã được đăng ký',
    instruction: 'Email này đã có tài khoản Converge. Bạn có thể đăng nhập hoặc đặt lại mật khẩu. Nếu muốn xác nhận tình trạng tài khoản trên trang đăng ký, hãy nhập mã dưới đây; hệ thống không tạo tài khoản trùng.',
    notice: 'Nếu bạn không yêu cầu đăng ký, hãy bỏ qua email này. Tài khoản và mật khẩu hiện tại không thay đổi.',
  } : messages[purpose];
  const validity = 'Mã có hiệu lực trong 15 phút và chỉ dùng được một lần.';
  const text = [title, instruction, `Mã xác minh: ${otp}`, validity, notice, 'Converge'].join('\n\n');
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f5f0;font-family:Arial,Helvetica,sans-serif;color:#182c2d;">
  <div aria-hidden="true" style="display:none!important;max-height:0;max-width:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${instruction} ${validity}${'&zwnj;&nbsp;'.repeat(48)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f6f5f0">
    <tr><td align="center" style="padding:32px 12px;">
      <!--[if mso]><table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffefa" style="max-width:520px;border:1px solid #dde2d9;border-radius:14px;background-color:#fffefa;">
        <tr><td bgcolor="#18594f" style="background-color:#18594f;border-radius:13px 13px 0 0;padding:17px 24px;color:#fffefa;font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:700;letter-spacing:-1.5px;line-height:32px;">
          converge<span style="color:#f5ad83;">.</span>
        </td></tr>
        <tr><td style="padding:28px 24px;">
          <h1 style="margin:0 0 12px;color:#182c2d;font-family:Georgia,'Times New Roman',serif;font-size:31px;font-weight:normal;line-height:1.22;">${title}</h1>
          <p style="margin:0 0 22px;color:#445654;font-size:16px;line-height:1.6;">${instruction}</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eaf1ec" style="background-color:#eaf1ec;border:1px solid #d5e4dc;border-radius:9px;">
            <tr><td align="center" style="padding:17px 8px 16px;">
              <p style="margin:0 0 4px;color:#305d55;font-size:14px;font-weight:bold;line-height:20px;">Mã xác minh</p>
              <p dir="ltr" style="margin:0;color:#18594f;font-family:'Courier New',Courier,monospace;font-size:36px;font-weight:bold;line-height:46px;letter-spacing:4px;white-space:nowrap;">${otp}</p>
            </td></tr>
          </table>
          <p style="margin:14px 0 0;color:#445654;font-size:14px;line-height:1.6;">${validity}</p>
        </td></tr>
        <tr><td style="border-top:1px solid #e4e6dd;padding:15px 24px 16px;color:#52625d;font-size:14px;line-height:1.6;">${notice}</td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
}
