import { NativeSelect, NativeSelectOption } from "@amit-kap/glaze/components/native-select";
import { EFFORTS, MODELS, type Effort, type Model } from "../lib/backlog";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A small native select over a list of values. */
export function OptionSelect({
  label,
  value,
  options,
  onChange,
  className,
  format = (s) => s,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  className?: string;
  format?: (s: string) => string;
}) {
  return (
    <NativeSelect size="sm" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      {options.map((o) => (
        <NativeSelectOption key={o} value={o}>
          {format(o)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

/** The Model and Effort selects of a card. */
export function ModelSelects({
  model,
  effort,
  onModel,
  onEffort,
  className,
}: {
  model: Model;
  effort: Effort;
  onModel: (m: Model) => void;
  onEffort: (e: Effort) => void;
  className?: string;
}) {
  return (
    <div className={className ? `flex items-center gap-2 ${className}` : "flex items-center gap-2"}>
      <OptionSelect label="Model" value={model} options={MODELS} format={capital} onChange={(v) => onModel(v as Model)} />
      <OptionSelect label="Effort" value={effort} options={EFFORTS} onChange={(v) => onEffort(v as Effort)} />
    </div>
  );
}
