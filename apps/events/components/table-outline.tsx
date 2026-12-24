// A pool table seen from above, the quiet drawing behind a hall's name and the home page's hero (v1 look).

/** A pool table seen from above (rails and six pockets), drawn in the line colour behind a hall's name. Decoration only. */
export function TableOutline({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 220 120" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true" focusable="false">
      <rect x="10" y="10" width="200" height="100" rx="10" />
      <rect x="22" y="22" width="176" height="76" rx="2" />
      {[
        [16, 16],
        [110, 13],
        [204, 16],
        [16, 104],
        [110, 107],
        [204, 104],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="6" fill="currentColor" />
      ))}
      <circle cx="160" cy="60" r="5" />
      <line x1="58" y1="22" x2="58" y2="98" strokeDasharray="4 6" />
    </svg>
  );
}
