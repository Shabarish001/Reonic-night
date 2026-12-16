"use client";

import type { FieldDefinition, FieldPrimitive } from "@/contract/schemas";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

/** Renders the right input for a field definition (config-driven). */
export function FieldEditor({
  def,
  value,
  onChange,
}: {
  def: FieldDefinition;
  value: FieldPrimitive;
  onChange: (v: FieldPrimitive) => void;
}) {
  if (def.type === "enum" && def.options) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {def.options.map((o) => (
          <button
            key={o}
            type="button"
            onClick={() => onChange(o)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm",
              value === o ? "border-ink-950 bg-ink-950 text-white" : "border-ink-200 bg-white hover:border-ink-500",
            )}
          >
            {o}
          </button>
        ))}
      </div>
    );
  }
  if (def.type === "boolean") {
    return (
      <div className="grid grid-cols-2 gap-2">
        {[true, false].map((b) => (
          <button
            key={String(b)}
            type="button"
            onClick={() => onChange(b)}
            className={cn(
              "rounded-xl border py-2.5 text-sm font-medium",
              value === b ? "border-ink-950 bg-ink-950 text-white" : "border-ink-200 bg-white hover:border-ink-500",
            )}
          >
            {b ? "Yes" : "No"}
          </button>
        ))}
      </div>
    );
  }
  if (def.type === "number") {
    return (
      <div className="relative">
        <Input
          type="number"
          inputMode="decimal"
          className="pr-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={value === null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
        {def.unit && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-500">{def.unit}</span>}
      </div>
    );
  }
  return <Input value={value === null ? "" : String(value)} onChange={(e) => onChange(e.target.value || null)} />;
}
