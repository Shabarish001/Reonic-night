"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suspense, useEffect, useState, type ReactNode } from "react";

/**
 * The app talks to the real back end only (through the same-origin /api proxy). There is no mock mode.
 *
 * Earlier demo builds registered a Mock Service Worker and kept demo data in localStorage. Browsers that
 * ran those builds are cleaned up here so a stale worker can never answer real API calls.
 */
async function removeLegacyMockState() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    if ("caches" in window) {
      for (const key of await caches.keys()) if (key.startsWith("msw:")) await caches.delete(key);
    }
    window.localStorage.removeItem("svc-mock-db-v2");
  } catch {
    /* best effort: storage or service workers may be unavailable */
  }
}

/** Failed saves, uploads and generation requests must be visible, never silent. */
function ErrorToast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 9_000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  return (
    <div role="alert" className="fixed inset-x-0 bottom-4 z-50 mx-auto w-[min(92vw,28rem)]">
      <div className="flex items-start gap-3 rounded-xl bg-low-100 p-3 text-sm text-low-600 shadow-lg">
        <p className="flex-1">{message}</p>
        <button onClick={onClose} className="font-semibold" aria-label="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);

  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 5_000, retry: 1 } },
        mutationCache: new MutationCache({
          onError: (e) => setError(e instanceof Error ? e.message : "Something went wrong"),
        }),
      }),
  );

  useEffect(() => {
    void removeLegacyMockState();
  }, []);

  return (
    <QueryClientProvider client={client}>
      {/* Pages read route params and the clock on the client. Next 16 (cacheComponents) needs a boundary above them to prerender. */}
      <Suspense fallback={null}>{children}</Suspense>

      {error && <ErrorToast message={error} onClose={() => setError(null)} />}
    </QueryClientProvider>
  );
}
