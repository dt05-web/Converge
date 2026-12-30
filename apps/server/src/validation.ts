import type { z } from 'zod';

function issueMessage(issue: z.core.$ZodIssue): string {
  const field = issue.path.at(-1);
  switch (issue.code) {
    case 'too_small':
      if (issue.origin === 'string') {
        return issue.minimum === 1 ? 'Hãy nhập nội dung cho trường này.' : `Hãy nhập ít nhất ${issue.minimum} ký tự.`;
      }
      return `Giá trị phải lớn hơn hoặc bằng ${issue.minimum}.`;
    case 'too_big':
      if (issue.origin === 'string') return `Hãy nhập tối đa ${issue.maximum} ký tự.`;
      if (issue.origin === 'array') return `Chỉ được chọn tối đa ${issue.maximum} mục.`;
      return `Giá trị phải nhỏ hơn hoặc bằng ${issue.maximum}.`;
    case 'invalid_format':
      if (issue.format === 'email') return 'Hãy nhập địa chỉ email hợp lệ.';
      if (field === 'otp') return 'Mã xác nhận phải có đúng 6 chữ số.';
      if (issue.format === 'uuid') return 'Mã định danh không hợp lệ.';
      break;
    case 'invalid_type':
      if (issue.expected === 'string') return 'Hãy nhập văn bản cho trường này.';
      if (issue.expected === 'int') return 'Hãy nhập một số nguyên.';
      if (issue.expected === 'number') return 'Hãy nhập một giá trị số.';
      if (issue.expected === 'array') return 'Hãy cung cấp danh sách lựa chọn.';
      if (issue.expected === 'never' && field === 'content') return 'Chỉ gửi nội dung chỉnh tay khi chọn sửa đoạn.';
      break;
    case 'invalid_value':
      if (field === 'consent') return 'Hãy xác nhận trước khi gửi đoạn văn cho AI.';
      if (field === 'role') return 'Hãy chọn quyền chỉnh sửa hoặc quyền xem.';
      break;
    case 'invalid_union':
      if (field === 'action') return 'Hãy chọn bản nguồn, bản đích hoặc sửa đoạn.';
      break;
    case 'custom':
      return issue.message;
  }
  return 'Giá trị của trường này không hợp lệ.';
}

export function validationResponse(error: z.ZodError) {
  const fieldErrors: Record<string, string> = Object.create(null);
  const details = error.issues.map(issue => {
    const message = issueMessage(issue);
    const key = issue.path.map(String).join('.') || '_form';
    fieldErrors[key] ??= message;
    return { path: issue.path, message };
  });
  return { error: 'Dữ liệu nhập không hợp lệ.', details, fieldErrors };
}
