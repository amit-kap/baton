import { NativeSelect, NativeSelectOption } from "@amit-kap/glaze/components/native-select";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@amit-kap/glaze/components/select";
import { EFFORTS, MODELS, type Effort, type Model } from "../lib/backlog";

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const QUIET =
  "[&_select]:field-sizing-content [&_select]:border-transparent [&_select]:bg-transparent [&_select]:ps-2 [&_select]:pe-6 [&_select]:shadow-none [&_select]:hover:bg-muted [&_select]:dark:bg-transparent [&_select]:dark:hover:bg-muted [&_svg]:inset-e-1 [&_svg]:size-3";

/**
 * A choice in a toolbar: the button shows the value, and the menu names the choice above its options,
 * so a bare value such as "Medium" is never left unexplained.
 */
export function TitledSelect({
  title,
  value,
  options,
  onChange,
  format = (s) => s,
}: {
  /** What is being chosen; the heading of the menu and the button's accessible name. */
  title: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  format?: (s: string) => string;
}) {
  return (
    <Select value={value} items={options.map((o) => ({ value: o, label: format(o) }))} onValueChange={(v) => v !== null && onChange(v as string)}>
      <SelectTrigger size="sm" aria-label={title}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false} className="w-auto min-w-40">
        <SelectGroup>
          <SelectLabel>{title}</SelectLabel>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {format(o)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** A small native select over a list of values. */
export function OptionSelect({
  label,
  value,
  options,
  onChange,
  className,
  format = (s) => s,
  id,
  labelledBy,
  title,
  quiet,
}: {
  label: string;
  /** Id of the select, so a visible label can point at it. */
  id?: string;
  /** Id of a visible label element; replaces the `label` text as the accessible name. */
  labelledBy?: string;
  /** A sentence on what the choice does, shown on hover. */
  title?: string;
  /** No box: the value reads as text until hovered. For a property beside its name. */
  quiet?: boolean;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  className?: string;
  format?: (s: string) => string;
}) {
  return (
    <NativeSelect
      size="sm"
      id={id}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      title={title}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={quiet ? `${QUIET} ${className ?? ""}` : className}
    >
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

type FieldProps = { id?: string; labelledBy?: string; className?: string; title?: string; quiet?: boolean };

/** The Model select alone. */
export function ModelSelect({ model, onModel, ...rest }: FieldProps & { model: Model; onModel: (m: Model) => void }) {
  return <OptionSelect label="Model" value={model} options={MODELS} format={capital} onChange={(v) => onModel(v as Model)} {...rest} />;
}

/** The Effort select alone. */
export function EffortSelect({ effort, onEffort, ...rest }: FieldProps & { effort: Effort; onEffort: (e: Effort) => void }) {
  return <OptionSelect label="Effort" value={effort} options={EFFORTS} format={capital} onChange={(v) => onEffort(v as Effort)} {...rest} />;
}
