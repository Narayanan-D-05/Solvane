import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl font-bold transition-[filter,transform,background-color,box-shadow] duration-150 hover:brightness-110 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "sunrise shadow-[0_10px_28px_-12px_var(--brand-2)]",
        outline: "border border-border bg-muted/50",
        ghost: "hover:bg-muted",
        yes: "bg-yes/14 text-yes-ink ring-1 ring-inset ring-yes/25",
        no: "bg-no/14 text-no-ink ring-1 ring-inset ring-no/25",
        yesSolid: "bg-yes-solid text-on-solid shadow-[0_10px_28px_-12px_var(--yes)]",
        noSolid: "bg-no-solid text-on-solid shadow-[0_10px_28px_-12px_var(--no)]",
      },
      size: {
        default: "h-10 px-4 text-sm",
        sm: "h-9 px-3 text-xs",
        lg: "h-13 px-5 text-base",
        icon: "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type })}
      {...props}
    />
  );
}
