/**
 * Server-side proxy to the FastAPI backend.
 *
 * The browser only ever talks to this same-origin route. The backend API key is added here, on the
 * server, so it never reaches the browser bundle (no NEXT_PUBLIC_ prefix, not readable client-side).
 *
 *   BACKEND_URL      default http://127.0.0.1:8000
 *   BACKEND_API_KEY  must match API_KEY in the backend .env (falls back to API_KEY, which the
 *                    repo-root .env already defines for the backend)
 */
import type { NextRequest } from "next/server";

const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const apiKey = process.env.BACKEND_API_KEY ?? process.env.API_KEY;
  if (!apiKey) {
    return Response.json({ error: "Proxy is not configured: set BACKEND_API_KEY (same value as the backend API_KEY)" }, { status: 500 });
  }
  const { path } = await ctx.params;
  const target = `${BACKEND_URL}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;

  const headers = new Headers({ "x-api-key": apiKey });
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      duplex: "half",
      cache: "no-store",
    } as RequestInit & { duplex: "half" });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ error: `Backend is not reachable at ${BACKEND_URL}. Is it running?` }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
