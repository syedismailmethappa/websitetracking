export function BrandMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="#0B1218" />
      <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="7.25" stroke="#1D2B35" strokeWidth="1.5" />
      {/* Globe meridians representing website URL */}
      <circle cx="16" cy="16" r="10" stroke="#38BDF8" strokeOpacity="0.45" strokeWidth="1.25" />
      <ellipse cx="16" cy="16" rx="5" ry="10" stroke="#38BDF8" strokeOpacity="0.32" strokeWidth="1.1" />
      <path d="M6.5 12H25.5" stroke="#38BDF8" strokeOpacity="0.25" strokeWidth="0.9" />
      <path d="M6.5 20H25.5" stroke="#38BDF8" strokeOpacity="0.25" strokeWidth="0.9" />
      {/* Heartbeat pulse line */}
      <path
        d="M5.5 16.5H10L12.3 11L15.6 22L18.3 13.5L20.3 16.5H26.5"
        stroke="#10B981"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="25.2" cy="16.5" r="1.6" fill="#38BDF8" />
    </svg>
  );
}
