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
      {/* Monitoring radar ring arc */}
      <circle cx="16" cy="16" r="10.25" stroke="#10B981" strokeOpacity="0.28" strokeWidth="1.25" />
      <path
        d="M16 5.75A10.25 10.25 0 0 1 25.6 12.4"
        stroke="#38BDF8"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Heartbeat telemetry waveform */}
      <path
        d="M5.5 16.5H10.2L12.6 11L16 21.5L18.8 14L20.7 16.5H26.5"
        stroke="#10B981"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Radar node */}
      <circle cx="24.5" cy="16.5" r="1.6" fill="#38BDF8" />
    </svg>
  );
}
