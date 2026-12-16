import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from "react";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/**
 * Neutral radio button styling matching BB's controls: the vendored
 * `RadioGroupItem` draws in `primary` (BB's blue accent), whereas settings
 * and dialog radios draw in the foreground neutral tone.
 */
export const NEUTRAL_RADIO_CLASS =
  "border-muted-foreground/60 data-[state=checked]:border-foreground [&_svg]:fill-foreground [&_svg]:text-foreground";

export const NeutralRadioGroupItem = forwardRef<
  ElementRef<typeof RadioGroupItem>,
  ComponentPropsWithoutRef<typeof RadioGroupItem>
>(function NeutralRadioGroupItem({ className, ...props }, ref) {
  return (
    <RadioGroupItem
      ref={ref}
      className={cn(NEUTRAL_RADIO_CLASS, className)}
      {...props}
    />
  );
});
NeutralRadioGroupItem.displayName = "NeutralRadioGroupItem";
