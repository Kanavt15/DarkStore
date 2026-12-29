import type { InputHTMLAttributes } from 'react';

/** A labelled input whose error is read out with it. */
export function Field({
  id,
  label,
  error,
  ...props
}: { id: string; label: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        name={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error && `${id}-error`}
        className="mt-1 block min-h-12 w-full rounded border border-steel bg-panel px-3 pt-1 aria-invalid:border-fault"
        {...props}
      />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-fault">
          {error}
        </p>
      )}
    </div>
  );
}
