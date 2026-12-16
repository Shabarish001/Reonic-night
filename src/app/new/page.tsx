"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MobileShell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/contract/api";
import { coreTemplate } from "@/contract/templates";
import { qk } from "@/lib/queries";
import { paths } from "@/lib/routes";

export default function NewHomePage() {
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
  const valid = address.trim() && customerName.trim();

  return (
    <MobileShell
      title="New home"
      subtitle="Start a site visit"
      back={paths.home}
      footer={
        <Button
          size="lg"
          variant="brand"
          className="w-full"
          disabled={!valid || create.isPending}
          onClick={() => create.mutate({ address: address.trim(), customerName: customerName.trim() })}
        >
          {create.isPending ? "Creating…" : "Start survey"} <ArrowRight />
        </Button>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) create.mutate({ address: address.trim(), customerName: customerName.trim() });
        }}
      >
        <div>
          <Label htmlFor="address">Address</Label>
          <div className="relative">
            <MapPin className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" />
            <Input id="address" className="pl-9" placeholder="Street, postcode, city" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus />
          </div>
        </div>
        <div>
          <Label htmlFor="name">Customer name</Label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" />
            <Input id="name" className="pl-9" placeholder="e.g. Weber family" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
          </div>
        </div>
        <button type="submit" hidden />
      </form>

      <Card className="mt-6 p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">This survey covers</p>
        <ul className="mt-3 space-y-2.5">
          {coreTemplate.sections.map((s, i) => (
            <li key={s.key} className="flex gap-3 text-sm">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink-100 text-xs font-semibold">{i + 1}</span>
              <div>
                <p className="font-medium">{s.label}</p>
                <p className="text-xs text-ink-500">{s.photoHint}</p>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </MobileShell>
  );
}
