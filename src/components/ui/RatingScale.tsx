import { Button } from "@amit-kap/glaze/components/button";
import { cn } from "@amit-kap/glaze/lib/utils";
import { SCORES } from "../../lib/ratings";

/** The five values, 1 bad to 5 good. Choosing the chosen value again clears it. No hue: a low score is still neutral. */
export function RatingScale({
  value,
  onChange,
  size = "icon-xs",
  scores = SCORES,
  className,
}: {
  value: number | null | undefined;
  onChange: (score: number | null) => void;
  /** `icon-xs` inside dense content (a card); `icon` in a bar. */
  size?: "icon-xs" | "icon";
  scores?: readonly number[];
  className?: string;
}) {
  return (
    <div role="group" aria-label="Rating" className={cn("flex items-center", className)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {scores.map((n) => (
        <Button
          key={n}
          variant="ghost"
          size={size}
          aria-label={`Rate ${n} of 5`}
          aria-pressed={value === n}
          className={cn("tabular-nums", value === n ? "font-medium text-foreground" : "text-muted-foreground")}
          onClick={() => onChange(value === n ? null : n)}
        >
          {n}
        </Button>
      ))}
    </div>
  );
}
