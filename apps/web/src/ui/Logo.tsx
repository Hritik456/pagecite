/** The mark: a page with a folded corner, its second line marked as the cited one. */
export function LogoMark({ className = "", markClass = "" }: { className?: string; markClass?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={className}>
      <rect x="10" y="16.25" width="13" height="5.5" className={markClass} />
      <path
        d="M7 3.5h12.5L26 10v18.5H7z M19.5 3.5V10H26"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinejoin="round"
      />
      <path d="M11.5 13h10 M11.5 19h10 M11.5 25h6" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
    </svg>
  );
}
