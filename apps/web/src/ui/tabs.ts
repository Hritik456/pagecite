/** Citation n gets divider colour TABS[(n - 1) % 4]; the number is always shown too, so colour is never
 * the only cue. Class names are spelled out in full so Tailwind finds them. */
const TABS = ["bg-sage", "bg-sky", "bg-lilac", "bg-straw"];

export const tabColour = (n: number) => TABS[(((n - 1) % TABS.length) + TABS.length) % TABS.length];

/** Buttons: one look for primary actions, with a clear disabled state (no faded lavender). */
export const PRIMARY =
  "border-2 border-ultra bg-ultra px-6 py-3 font-bold text-white enabled:hover:border-[#1d2da6] enabled:hover:bg-[#1d2da6] " +
  "disabled:cursor-not-allowed disabled:border-off-line disabled:bg-white disabled:text-off-ink";

export const SECONDARY =
  "border-2 border-ink bg-white px-4 py-2 font-semibold enabled:hover:bg-mist " +
  "disabled:cursor-not-allowed disabled:border-off-line disabled:text-off-ink";

export const SECONDARY_SM =
  "border-2 border-ink bg-white px-2.5 py-1 text-xs font-semibold enabled:hover:bg-mist " +
  "disabled:cursor-not-allowed disabled:border-off-line disabled:text-off-ink";
