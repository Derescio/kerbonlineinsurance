import { useId, type ComponentPropsWithRef } from "react";

import { cx } from "#/lib/cx";

import { describedBy, Field, type FieldMessageProps } from "./Field";

export interface TextareaProps extends ComponentPropsWithRef<"textarea">, FieldMessageProps {
  /** Always give a visible label. */
  label?: string;
}

/** Labelled multi-line text with hint or error: Input's look, growing to `rows` lines (6.4) */
export function Textarea({
  label,
  hint,
  error,
  optional,
  disabled,
  id,
  className,
  style,
  rows = 5,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field id={fieldId} label={label} optional={optional} hint={hint} error={error}>
      <div
        className={cx(
          "kb-control",
          "kb-control--multiline",
          error && "kb-control--error",
          disabled && "kb-control--disabled",
          className,
        )}
        style={style}
      >
        <textarea
          id={fieldId}
          rows={rows}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, { hint, error })}
          {...rest}
        />
      </div>
    </Field>
  );
}
