/**
 * Server-side proxy to the FastAPI backend. Every browser API call goes through here.
 *
 * The backend API key is added on the server, so it never reaches the browser bundle (it has no
 * NEXT_PUBLIC_ prefix and is only read inside this route).
 *
 *   BACKEND_URL      Base URL of the deployed FastAPI service. Required in production. In local
 *                    development it defaults to http://127.0.0.1:8000.
 *   BACKEND_API_KEY  Must equal API_KEY in the backend environment. Locally it falls back to API_KEY
 *                    from the repo-root .env, which the backend already uses.
 */
import type { NextRequest } from "next/server";

/** Re-running the AI pipeline after a flag is resolved can take close to a minute. */
export const maxDuration = 300;

const isProd = process.env.NODE_ENV === "production";

function fail(status: number, error: string, code: string): Response {
  return Response.json({ error, code }, { status });
}

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const backend = (process.env.BACKEND_URL ?? (isProd ? "" : "http://127.0.0.1:8000")).replace(/\/+$/, "");
  if (!backend) {
    return fail(503, "The server is not connected to its backend: BACKEND_URL is not configured on this deployment.", "backend_not_configured");
  }
  const apiKey = process.env.BACKEND_API_KEY ?? (isProd ? undefined : process.env.API_KEY);
  if (!apiKey) {
    return fail(503, "The server is not connected to its backend: BACKEND_API_KEY is not configured on this deployment.", "backend_not_configured");
  }

  const { path } = await ctx.params;
  const target = `${backend}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;

  const headers = new Headers({ "x-api-key": apiKey });
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      duplex: "half",
      cache: "no-store",
      signal: AbortSignal.timeout(290_000),
    } as RequestInit & { duplex: "half" });
  } catch {
    return fail(502, "The backend service is not reachable right now. Please try again in a moment.", "backend_unreachable");
  }

  // Never forward a non-JSON error page (for example a platform 502 HTML page) as if it were an API response.
  const type = upstream.headers.get("content-type") ?? "application/json";
  if (!upstream.ok && !type.includes("json")) {
    return fail(502, `The backend service returned an unexpected error (HTTP ${upstream.status}).`, "backend_error");
  }
  return new Response(upstream.body, { status: upstream.status, headers: { "content-type": type } });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
