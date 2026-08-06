// Minimal classnames combiner — filters falsy values and joins the rest.
// Deliberately dependency-free (no clsx/tailwind-merge in this project yet).
export function cn(...inputs) {
  return inputs
    .flat(Infinity)
    .filter(Boolean)
    .join(" ");
}
