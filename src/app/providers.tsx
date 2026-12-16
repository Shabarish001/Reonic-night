"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

/**
 * Mocking is ON unless NEXT_PUBLIC_API_MOCKING=disabled.
 * Back end handoff: set NEXT_PUBLIC_API_MOCKING=disabled and
 * NEXT_PUBLIC_API_BASE_URL=https://your-api, nothing else changes.
 */
const MOCKING = process.env.NEXT_PUBLIC_API_MOCKING !== "disabled";

// React Strict Mode runs effects twice in dev, and MSW throws if started twice,
// so both runs share one start.
let mockingStarted: Promise<unknown> | undefined;
function startMocking() {
  mockingStarted ??= import("@/mocks/browser").then(({ worker }) =>
    worker.start({ onUnhandledFrame: "bypass", quiet: true }),
  );
  return mockingStarted;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } }),
  );
  const [ready, setReady] = useState(!MOCKING);

  useEffect(() => {
    if (!MOCKING) return;
    let cancelled = false;
    startMocking().then(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-ink-500">Startingâ€¦</div>
    );
  }
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

