"use client";

/** A filter menu that applies as soon as it changes, so a filter bar needs no Apply button. */
export function AutoSubmitSelect({ children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} onChange={(e) => e.currentTarget.form?.requestSubmit()}>{children}</select>;
}
