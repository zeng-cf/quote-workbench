import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/ui";

const buttonVariants = cva("inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: { variant: { default: "bg-zinc-900 text-white hover:bg-zinc-800", outline: "border border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-100", ghost: "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900" } },
  defaultVariants: { variant: "default" },
});

export function Button({ className, variant, asChild, type = "button", ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component data-slot="button" className={cn(buttonVariants({ variant }), className)} {...(asChild ? {} : { type })} {...props} />;
}
