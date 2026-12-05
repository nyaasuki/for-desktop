import type { Client } from '../stoat'

/**
 * 上传文件到文件服务（autumn），返回文件 id。用 XHR 是为了拿到上传进度。
 * tag：attachments（消息附件）、avatars、icons、banners、emojis
 */
export function uploadFile(client: Client, file: File, opts: { tag?: string; onProgress?: (pct: number) => void; signal?: AbortSignal } = {}): Promise<string> {
  const base = client.configuration?.features.autumn.url
  if (!base) return Promise.reject({ type: 'NoAutumn' })
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${base}/${opts.tag ?? 'attachments'}`)
    const [k, v] = client.authenticationHeader
    xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress?.(Math.round((e.loaded / e.total) * 100)) }
    // 传完（成功、失败、取消）就不再听取消信号
    const onAbort = () => xhr.abort()
    xhr.onloadend = () => opts.signal?.removeEventListener('abort', onAbort)
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText)
        if (xhr.status >= 200 && xhr.status < 300 && body.id) resolve(body.id)
        else reject(body)
      } catch { reject({ type: 'UploadFailed' }) }
    }
    xhr.onerror = () => reject(new TypeError('network'))
    xhr.onabort = () => reject({ type: 'Aborted' })
    if (opts.signal?.aborted) { reject({ type: 'Aborted' }); return }
    opts.signal?.addEventListener('abort', onAbort)
    const body = new FormData()
    body.append('file', file)
    xhr.send(body)
  })
}

export const humanSize = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n > 1e3 ? (n / 1e3).toFixed(0) + ' KB' : n + ' B')
