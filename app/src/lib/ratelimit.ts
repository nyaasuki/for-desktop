/*
  服务器限流（429）的处理。服务器回的是 { retry_after: 毫秒 }（没有 type）；
  stoat-api 出错时直接 throw 响应正文字符串，先解开再看。
*/

/** 是限流就返回该等多少毫秒，不是限流返回 null */
export function retryAfter(e: unknown): number | null {
  let v = e
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { return null } }
  if (v && typeof v === 'object' && 'retry_after' in v) return Number((v as { retry_after: unknown }).retry_after) || 1000
  if (v && typeof v === 'object' && (v as { type?: unknown }).type === 'RateLimited') return 1500
  return null
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
