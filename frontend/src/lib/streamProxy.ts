import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

const BACKEND_ORIGIN =
  process.env.BACKEND_INTERNAL_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-length",
  "content-type",
  "cookie",
  "range",
  "x-request-id",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  "cache-control",
  "content-disposition",
  "content-length",
  "content-range",
  "content-type",
  "set-cookie",
  "x-request-id",
] as const;

/**
 * Stream a request directly to FastAPI without hitting Next.js rewrite's 10 MB body buffer
 * or 30 s proxy timeout. Preserves auth cookies, multipart boundaries, and backend JSON errors.
 */
export async function streamProxyToBackend(
  request: NextRequest,
  backendPath: string
): Promise<Response> {
  const search = request.nextUrl.search || "";
  const targetUrl = `${BACKEND_ORIGIN}${backendPath}${search}`;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    cache: "no-store",
    redirect: "manual",
  };
  if (hasBody && request.body) {
    init.body = request.body;
    init.duplex = "half";
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const responseHeaders = new Headers();
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        code: "BACKEND_PROXY_ERROR",
        message: "转发上传请求到后端服务失败，请确认后端服务正在运行",
        detail: { reason: detail },
      },
      { status: 502 }
    );
  }
}
