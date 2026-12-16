"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/contract/api";
import { coreTemplate } from "@/contract/templates";
import { qk } from "@/lib/queries";
import { paths } from "@/lib/routes";

/** Page 1 · New site visit */
export default function NewVisitPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [address, setAddress] = useState("");
  const [customerName, setCustomerName] = useState("");
  const create = useMutation({
    mutationFn: api.createSurvey,
    onSuccess: (s) => {
      qc.setQueryData(qk.survey(s.id), s);
      router.push(paths.capture(s.id));
    },
  });
  const valid = address.trim().length > 0;
  const start = () => valid && create.mutate({ address: address.trim(), customerName: customerName.trim() });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-ink-50 sm:border-x sm:border-ink-200">
      <main className="flex-1 px-5 pt-10">
        <Logo />
        <h1 className="mt-8 text-[28px] font-semibold leading-8 tracking-tight">New site visit</h1>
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
          </div>
          <div>
            <Label htmlFor="name">
              Customer name <span className="font-normal text-ink-300">(optional)</span>
            </Label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" />
              <Input id="name" className="pl-9" placeholder="e.g. Weber family" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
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
