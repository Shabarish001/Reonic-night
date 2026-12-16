"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, LocateFixed, Loader2, MapPin, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/contract/api";
import { coreTemplate } from "@/contract/templates";
import { qk } from "@/lib/queries";
import { paths } from "@/lib/routes";

/** Test homes for the demo: picking one fills name and address */
const PRESETS = [
  { name: "Thomas Müller", address: "Musterstraße 12, 14467 Potsdam, Germany" },
  { name: "Klaus Weber", address: "Beispielweg 24, 14532 Kleinmachnow, Germany" },
  { name: "Anna Schneider", address: "Musterallee 8, 10405 Berlin, Germany" },
  { name: "Michael Fischer", address: "Teststraße 17, 14612 Falkensee, Germany" },
];

/** Coordinates → address via OpenStreetMap (demo only; the backend just receives a string). */
async function reverseGeocode(lat: number, lon: number): Promise<string> {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=en`,
  );
  if (!res.ok) throw new Error("lookup failed");
  const j = (await res.json()) as { display_name?: string; address?: Record<string, string> };
  const a = j.address ?? {};
  const street = [a.road, a.house_number].filter(Boolean).join(" ");
  const city = [a.postcode, a.city ?? a.town ?? a.village].filter(Boolean).join(" ");
  return [street, city].filter(Boolean).join(", ") || j.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** Page 1b · New site visit (from "+ New home") */
export default function NewVisitPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [address, setAddress] = useState("");
  const [customerName, setCustomerName] = useState("");
  const create = useMutation({
    mutationFn: api.createSurvey,
    onSuccess: (s) => {
      qc.setQueryData(qk.survey(s.id), s);
      qc.invalidateQueries({ queryKey: qk.surveys });
      router.push(paths.capture(s.id));
    },
  });
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const valid = address.trim().length > 0;

  function fillMyLocation() {
    if (!("geolocation" in navigator)) return setLocError("Location isn’t available here. Type the address instead.");
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          setAddress(await reverseGeocode(coords.latitude, coords.longitude));
        } catch {
          setAddress(`${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`);
          setLocError("Couldn’t look up the street. Check the address.");
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setLocError("Location permission was denied. Type the address instead.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }
  const start = () => valid && create.mutate({ address: address.trim(), customerName: customerName.trim() });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-ink-50 sm:border-x sm:border-ink-200">
      <main className="flex-1 px-5 pt-6">
        <Link href={paths.visits} className="-ml-1.5 inline-flex rounded-full p-1.5 text-ink-700 hover:bg-ink-100" aria-label="Back">
          <ChevronLeft className="size-5" />
        </Link>
        <h1 className="mt-6 text-[28px] font-semibold leading-8 tracking-tight">New site visit</h1>
        <p className="mt-2 text-[15px] leading-5 text-ink-500">
          Photos and a short memo in, a plan-ready survey out. Start with where you are.
        </p>
        <form
          className="mt-8 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div>
            <Label htmlFor="address">Address or customer name</Label>
            <div className="relative">
              <MapPin className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" />
              <Input id="address" className="pl-9" placeholder="Street, postcode, city" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus />
            </div>
            <button
              type="button"
              onClick={fillMyLocation}
              disabled={locating}
              className="mt-2 flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline disabled:opacity-60"
            >
              {locating ? <Loader2 className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
              {locating ? "Finding your location…" : "Use my location"}
            </button>
            {locError && <p className="mt-1 text-xs text-low-600">{locError}</p>}
          </div>
          <div>
            <Label htmlFor="name">
              Customer name <span className="font-normal text-ink-300">(optional)</span>
            </Label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" />
              <Input id="name" className="pl-9" placeholder="Type or pick below" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map(({ name: n, address: a }) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    if (customerName === n) {
                      setCustomerName("");
                      if (address === a) setAddress("");
                    } else {
                      setCustomerName(n);
                      if (!address.trim() || PRESETS.some((x) => x.address === address)) setAddress(a);
                    }
                  }}
                  className={
                    customerName === n
                      ? "rounded-full border border-ink-950 bg-ink-950 px-3 py-1 text-xs font-medium text-white"
                      : "rounded-full border border-ink-200 bg-white px-3 py-1 text-xs font-medium text-ink-700 hover:border-ink-500"
                  }
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <button type="submit" hidden />
        </form>
        <p className="mt-8 text-xs text-ink-500">
          You’ll capture: {coreTemplate.sections.map((s) => s.photoLabel ?? s.label).join(", ")}.
        </p>
      </main>
      <div className="sticky bottom-0 border-t border-ink-200 bg-white/95 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button size="lg" variant="brand" className="w-full rounded-full" disabled={!valid || create.isPending} onClick={start}>
          {create.isPending ? "Starting…" : "Start"} <ArrowRight />
        </Button>
      </div>
    </div>
  );
}
