/**
 * 上传文件的通用检查。读取与大小限制由接口层按系统配置完成；
 * 用例层只看文件名与内容，不接触 HTTP 表单。
 */
import { DomainError } from '../../domain/src/common/errors.ts';

/** 接口层交给用例的上传文件：原始文件名与内容。 */
export interface UploadedFile {
  name: string;
  content: Uint8Array;
}

/** 确认上传了 .xlsx 文件；没有文件或类型不对时按给定提示报 VALIDATION_ERROR。 */
export function assertXlsxUpload(
  file: UploadedFile | null,
  messages: { missing: string; wrongType: string },
): UploadedFile {
  if (!file) {
    throw new DomainError('VALIDATION_ERROR', messages.missing);
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    throw new DomainError('VALIDATION_ERROR', messages.wrongType);
  }
  return file;
}
