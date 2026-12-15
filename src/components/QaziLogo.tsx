import React from 'react';
import { useAppConfig } from '../contexts/AppConfigContext';
import { DEFAULT_APP_CONFIG } from '../lib/appConfig';

interface QaziLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
  overrideName?: string;
  overrideLogoUrl?: string;
  overridePrimaryColor?: string;
}

export const QaziLogo: React.FC<QaziLogoProps> = ({
  size = 32,
  showWordmark = true,
  className = '',
  overrideName,
  overrideLogoUrl,
  overridePrimaryColor,
}) => {
  const { appConfig } = useAppConfig();
  const displayName = (overrideName ?? appConfig.appName ?? DEFAULT_APP_CONFIG.appName).trim() || 'KAZI AI';
  const logoUrl = overrideLogoUrl !== undefined ? overrideLogoUrl : appConfig.logoUrl;
  const accentColor = overridePrimaryColor || appConfig.primaryColor || '#3B82F6';

  const parts = displayName.split(/\s+/);
  const hasMultipleWords = parts.length >= 2;
  const leadingText = hasMultipleWords ? parts.slice(0, -1).join(' ') : displayName;
  const trailingWord = hasMultipleWords ? parts[parts.length - 1] : '';

  return (
    <div className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={displayName}
          width={size}
          height={size}
          style={{ width: size, height: size }}
          className="rounded-xl object-cover shrink-0 border border-slate-200 dark:border-white/15 bg-slate-950"
        />
      ) : (
        <svg
          width={size}
          height={size}
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="shrink-0"
        >
          <defs>
            <linearGradient id="qaziRingGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={accentColor} />
              <stop offset="55%" stopColor={accentColor} />
              <stop offset="100%" stopColor="#0EA5E9" />
            </linearGradient>
          </defs>
          <rect
            x="2"
            y="2"
            width="36"
            height="36"
            rx="11"
            className="fill-slate-950 dark:fill-white/5 stroke-slate-800 dark:stroke-white/15"
            strokeWidth="1"
          />
          <path
            d="M20 9.5C14.201 9.5 9.5 14.201 9.5 20C9.5 25.799 14.201 30.5 20 30.5C22.426 30.5 24.66 29.677 26.437 28.295"
            stroke="url(#qaziRingGrad)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M20 9.5C25.799 9.5 30.5 14.201 30.5 20C30.5 22.14 29.859 24.13 28.758 25.79"
            stroke={accentColor}
            strokeOpacity="0.75"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path d="M22.5 22.5L29.5 29.5" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="20" cy="20" r="3" fill={accentColor} />
        </svg>
      )}
      {showWordmark && (
        <span className="font-display text-lg font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap">
          {leadingText}
          {trailingWord ? (
            <>
              {' '}
              <span className="text-blue-600 dark:text-blue-400">{trailingWord}</span>
            </>
          ) : null}
        </span>
      )}
    </div>
  );
};
