import { accountEmailSchema } from '@converge/shared';
import './field-validation.css';

type TextField = { label: string; min?: number; max?: number; trim?: boolean };

export function textFieldError(value: string, { label, min = 1, max, trim = true }: TextField) {
  const length = (trim ? value.trim() : value).length;
  if (!length && min > 0) return `Vui lòng nhập ${label}.`;
  if (length < min) return `${label} phải có ít nhất ${min} ký tự.`;
  if (max !== undefined && length > max) return `${label} tối đa ${max} ký tự.`;
  return '';
}

export function emailFieldError(value: string, label = 'Email') {
  return textFieldError(value, { label, max: 254 }) ||
    (accountEmailSchema.safeParse(value.trim()).success ? '' : `${label} không đúng định dạng.`);
}

export function integerFieldError(value: string, label: string, min: number, max: number) {
  if (!value.trim()) return `Vui lòng nhập ${label}.`;
  if (!/^[+-]?\d+$/.test(value.trim())) return `${label} phải là số nguyên.`;
  const number = Number(value);
  return !Number.isSafeInteger(number) || number < min || number > max
    ? `${label} phải từ ${min} đến ${max}.` : '';
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <span className="form-field-error" id={id} role="alert">{message}</span> : null;
}
