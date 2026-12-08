interface SchoolLogoProps {
  logoUrl?: string;
  size?: 'sm' | 'md' | 'lg' | number;
  className?: string;
}

export function SchoolLogo({ logoUrl, size = 'md', className = '' }: SchoolLogoProps) {
  const dimClass =
    typeof size === 'number'
      ? size <= 32
        ? 'w-8 h-8'
        : size <= 38
          ? 'w-9 h-9'
          : 'w-12 h-12'
      : size === 'sm'
        ? 'w-8 h-8'
        : size === 'lg'
          ? 'w-12 h-12'
          : 'w-9 h-9';

  if (logoUrl) {
    return (
      <div
        className={`${dimClass} rounded-full overflow-hidden border border-[#14532D]/25 ring-2 ring-[#14532D]/10 bg-white shrink-0 flex items-center justify-center ${className}`}
      >
        <img
          src={logoUrl}
          alt="GS Karuganda Logo"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dimClass} rounded-full bg-[#14532D] text-white flex items-center justify-center shrink-0 border border-[#0F3F22] ring-2 ring-[#14532D]/15 shadow-xs overflow-hidden ${className}`}
    >
      <svg
        viewBox="0 0 36 36"
        className="w-4/5 h-4/5"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M18 3L30 7.5V17.2C30 24.4 24.9 30.6 18 33C11.1 30.6 6 24.4 6 17.2V7.5L18 3Z"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="rgba(255,255,255,0.08)"
        />
        <path
          d="M11.5 13.5C13.8 12.6 16.2 13 18 14.3C19.8 13 22.2 12.6 24.5 13.5V22.5C22.2 21.7 19.8 22.1 18 23.4C16.2 22.1 13.8 21.7 11.5 22.5V13.5Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M18 14.3V23.4" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="18" cy="9.5" r="1.4" fill="#FBBF24" />
      </svg>
    </div>
  );
}
