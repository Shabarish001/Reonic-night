import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4 [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "bg-ink-100 text-ink-700",
        high: "bg-high-100 text-high-600",
        medium: "bg-medium-100 text-medium-600",
        low: "bg-low-100 text-low-600",
        brand: "bg-brand-100 text-brand-700",
        dark: "bg-ink-950 text-white",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
