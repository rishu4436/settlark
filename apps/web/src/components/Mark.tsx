export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M8 34c8-14 12-22 16-22s8 8 16 22" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M14 30c6-8 8-12 10-12s4 4 10 12" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M24 10v8" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="24" cy="22" r="2.2" fill="currentColor" />
    </svg>
  );
}
