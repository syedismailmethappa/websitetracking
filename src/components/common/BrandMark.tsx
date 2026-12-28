export function BrandMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="7" fill="#6366F1" />
      <path
        d="M5 14.5H9.2L11.6 8.5L15.4 19.5L18.2 12.2L20 14.5H23"
        stroke="#FFFFFF"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22.8" cy="14.5" r="1.4" fill="#22D3EE" />
    </svg>
  );
}
