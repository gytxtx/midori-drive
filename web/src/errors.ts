import { ApiError } from './api';

const messages: Record<string, string> = {
  ALREADY_EXISTS: '同名文件或文件夹已存在。',
  BAD_CURSOR: '分页游标无效，请刷新后重试。',
  BAD_BROWSE_OPTIONS: '排序或筛选条件无效。',
  BACKEND_UNAVAILABLE: '存储后端暂时不可用。',
  BACKEND_IN_USE: '该后端仍有挂载或未完成上传，无法修改连接配置或删除。',
  BACKEND_NOT_FOUND: '存储后端不存在。',
  BACKEND_UNREACHABLE: '无法连接该存储后端。',
  BACKEND_SECRET_INVALID: '存储凭证无法解密，请重新录入。',
  BAD_BACKEND_CONFIG: '存储后端配置不完整或无效。',
  BAD_JSON: '请求内容格式不正确。',
  BAD_MOUNT_NAME: '存储位置名称无效。',
  BAD_NAME: '名称无效，请检查是否包含斜杠或控制字符。',
  BAD_PASSWORD: '密码长度不符合要求。',
  BAD_PATH: '路径无效或过长。',
  BAD_QUERY: '搜索关键词无效。',
  BAD_REQUEST: '请求参数不正确。',
  BAD_ROLE: '角色无效。',
  BAD_SIZE: '文件大小必须大于 0，且不能超过上限。',
  BAD_USERNAME: '用户名无效，请使用 3–32 个字符且不含空白或斜杠。',
  ACCOUNT_DISABLED: '账号已被禁用，请联系管理员。',
  ACCOUNT_NOT_FOUND: '账号不存在。',
  PASSKEY_NOT_FOUND: '通行密钥不存在。',
  SHARE_NOT_FOUND: '分享不存在。',
  LAST_ADMIN: '不能禁用或降级最后一个有效管理员。',
  INVITE_INVALID: '邀请链接无效或已过期。',
  USERNAME_TAKEN: '该用户名已被占用。',
  WRONG_PASSWORD: '当前密码不正确。',
  CROSS_MOUNT_MOVE: '暂不支持跨存储位置移动。',
  DESTINATION_CHANGED: '目标文件已变更，请刷新后重试。',
  DESTINATION_IS_FOLDER: '目标位置与现有文件或文件夹冲突，请更换名称。',
  DESTINATION_NOT_FOUND: '目标存储位置不存在。',
  DESTINATION_READ_ONLY: '目标存储位置为只读，无法发布。',
  FAVORITE_LIMIT: '最多可收藏 100 个目录。',
  FILE_NOT_FOUND: '文件不存在或已被删除。',
  FILE_TOO_LARGE: '文件过大，无法在线预览，请下载后查看。',
  FOLDER_NOT_EMPTY: '文件夹不为空，无法删除。',
  FOLDER_NOT_FOUND: '目标文件夹不存在。',
  FORBIDDEN: '当前账号没有此操作的权限。',
  INTERNAL_ERROR: '服务器处理失败，请稍后重试。',
  INVALID_CREDENTIALS: '用户名或密码不正确。',
  LINK_UNAVAILABLE: '链接不可用。',
  METHOD_NOT_ALLOWED: '请求方式不被允许。',
  MOUNT_NOT_FOUND: '存储位置不存在。',
  MOUNT_NAME_TAKEN: '该空间下已有同名存储位置。',
  MOUNT_PREFIX_OVERLAP: '同一物理存储下的根前缀不能重叠。',
  MOUNT_READ_ONLY: '该存储位置为只读。',
  MOUNT_SPACE_MISMATCH: '公开区只能挂载公开桶，私有区只能挂载私有桶。',
  MOUNT_REQUIRED: '请先进入一个存储位置。',
  MOUNT_UNAVAILABLE: '存储位置暂时不可用。',
  NO_PASSKEYS: '该账号没有可用的通行密钥，请使用密码登录。',
  NOT_A_DIRECTORY: '此路径是文件，无法作为目录打开。',
  NOT_FOUND: '请求的资源不存在。',
  RATE_LIMITED: '操作过于频繁，请稍后重试。',
  SHARE_PASSWORD_REQUIRED: '此分享需要密码。',
  SOURCE_CHANGED: '源文件已变更，请刷新目录后重试。',
  SOURCE_UNAVAILABLE: '源存储位置已被卸载或删除。',
  TRASH_IN_USE: '该后端仍有回收站文件，请清理相关账号的回收站或等待到期。',
  TRASH_MOUNT_UNAVAILABLE: '请启用原存储位置并恢复原前缀后再试。',
  TRASH_NOT_FOUND: '此文件已恢复、到期或进入清理流程，请刷新回收站。',
  TRASH_OBJECT_CHANGED: '存储中的文件已变化或丢失，无法恢复。',
  TRASH_RESTORE_MOUNT: '请选择原存储位置内的目录。',
  STORAGE_SECRET_MISSING: 'STORAGE_SECRET 未配置，无法保存或读取存储凭证。',
  UNAUTHORIZED: '登录状态已失效，请重新登录。',
  UPLOAD_BUSY: '上传正在处理，请稍后重试。',
  WRONG_SHARE_PASSWORD: '分享密码不正确。',
};

export function errorMessage(error: unknown, fallback: string, overrides?: Record<string, string>): string {
  if (error instanceof ApiError) {
    if (overrides?.[error.code]) return overrides[error.code];
    if (messages[error.code]) return messages[error.code];
    if (error.message && error.message !== error.code) return error.message;
    return fallback;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/**
 * Localizes a stored error code (for example a failed background job) through
 * the same dictionary as live API errors, so codes never render raw.
 */
export function errorCodeMessage(code: string, fallback: string, overrides?: Record<string, string>): string {
  return errorMessage(new ApiError(409, code), fallback, overrides);
}

/**
 * Context-specific wording for flows whose action makes the generic message too vague.
 * Kept here so all user-facing error copy lives in one dictionary.
 */
export const moveErrorMessages: Record<string, string> = {
  ALREADY_EXISTS: '目标目录已有同名项目，请更换名称或目录。',
  SOURCE_CHANGED: '原位置已变更，请刷新目录后重试。',
  FOLDER_NOT_FOUND: '目标目录已不存在，请重新选择。',
  BAD_NAME: '请输入有效的名称。',
  BAD_PATH: '目标路径无效或过长。',
  DIRECTORY_MOVE_INTO_SELF: '不能将文件夹移动到自己的子目录。',
  DIRECTORY_MOVE_TOO_LARGE: '文件夹内的项目过多，请分批移动其中的内容。',
};

export const publishErrorMessages: Record<string, string> = {
  SOURCE_CHANGED: '源文件已变更，请刷新目录后重新选择。',
  SOURCE_UNAVAILABLE: '源存储位置已被卸载或删除，请重新选择文件。',
  DESTINATION_CHANGED: '目标位置已变更，请重新确认。',
  DESTINATION_NOT_FOUND: '目标存储位置已被卸载或删除。',
  DESTINATION_READ_ONLY: '目标存储位置为只读，无法发布。',
  COPY_FAILED: '复制未完成，可以重试。',
  BAD_NAME: '请输入有效的文件名。',
};

export const shareUnlockErrorMessages: Record<string, string> = {
  RATE_LIMITED: '尝试过于频繁，请稍后重试。',
  WRONG_SHARE_PASSWORD: '分享密码不正确。',
};
