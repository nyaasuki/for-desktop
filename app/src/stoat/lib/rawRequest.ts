/**
 * 本站服务端自加的接口：stoat-api 不认识这些路径，会把请求体丢掉（只发 {}），所以自己发。
 * 出错时和 stoat-api 一样抛响应正文（字符串），调用方照常解析。
 */
export async function rawResponse(
  api: unknown,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; text: string }> {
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
  return { ok: res.ok, status: res.status, text };
}

export async function rawRequest<T = unknown>(
  api: unknown,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const r = await rawResponse(api, method, path, body);
  if (!r.ok) throw r.text;
  return (r.text ? JSON.parse(r.text) : null) as T;
}
