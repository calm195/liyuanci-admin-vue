// 与服务端一致，恰好 2 KB 的图片也会被拒绝。
export const minImageUploadBytes = 2 * 1024 + 1
export const imageUploadTooSmall = '请选择大于 2 KB 的图片。'
