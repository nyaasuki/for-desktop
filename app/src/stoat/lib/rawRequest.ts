/**
 * 本站服务端自加的接口：stoat-api 不认识这些路径，会把请求体丢掉（只发 {}），所以自己发。
 * 出错时和 stoat-api 一样抛响应正文（字符串），调用方照常解析。
 */
export async function rawRequest<T = unknown>(
  api: unknown,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const a = api as { baseURL: string; config: { headers?: Record<string, string> } };
  const res = await fetch(a.baseURL + path, {
    method,
    headers: {
      ...(a.config.headers ?? {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = res.status === 204 ? "" : await res.text();
  if (!res.ok) throw text;
  return (text ? JSON.parse(text) : null) as T;
}
