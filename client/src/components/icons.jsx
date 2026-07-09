// Small shared inline SVG icons, matching the style of the hamburger-menu SVG
// in Layout.jsx (stroke="currentColor", no fill). No icon library is
// installed, so new icons follow this existing hand-drawn-SVG pattern.

export function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="-ml-1 h-3.5 w-3.5">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
