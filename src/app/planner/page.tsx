"use client";

import { AlertTriangle, ChevronRight } from "lucide-react";
import Link from "next/link";
import { DeskShell } from "@/components/desk-shell";
import { ErrorBlock, LoadingBlock } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useSurveys } from "@/lib/queries";
import { paths } from "@/lib/routes";
import { timeAgo } from "@/lib/utils";

export default function PlannerListPage() {
  const { data, isLoading, error } = useSurveys();
  return (
    <DeskShell>
      <h1 className="text-2xl font-semibold">Homes</h1>
      <p className="mt-1 text-sm text-ink-500">Structured site surveys with evidence, ready to plan from.</p>
      <Card className="mt-6 overflow-hidden">
        {isLoading && <LoadingBlock />}
        {error && <ErrorBlock error={error} />}
        <table className="w-full text-sm">
          <thead className="bg-ink-50 text-left text-xs text-ink-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Address</th>
              <th className="px-4 py-2.5 font-medium">Customer</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Photos</th>
              <th className="px-4 py-2.5 font-medium">Created</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {data?.map((s) => (
              <tr key={s.id} className="hover:bg-ink-50">
                <td className="px-4 py-3 font-medium">
                  <Link href={paths.planner(s.id)} className="hover:underline">
                    {s.address}
                  </Link>
                </td>
                <td className="px-4 py-3 text-ink-700">{s.customerName}</td>
                <td className="px-4 py-3">
                  {s.status === "submitted" ? (
                    <Badge tone="high">Plan-ready</Badge>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <Badge>In review</Badge>
                      {s.openFlags > 0 && (
                        <Badge tone="low">
                          <AlertTriangle /> {s.openFlags}
                        </Badge>
                      )}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 tabular-nums text-ink-700">{s.photoCount}</td>
                <td className="px-4 py-3 text-ink-500">{timeAgo(s.createdAt)}</td>
                <td className="px-4 py-3 text-right">
                  <Link href={paths.planner(s.id)}>
                    <ChevronRight className="inline size-4 text-ink-300" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </DeskShell>
  );
}
