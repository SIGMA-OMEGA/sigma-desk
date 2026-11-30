import React from 'react';
import { Blocks } from 'lucide-react';

interface PluginBrandIconProps {
  id: string;
  size?: number;
}

/**
 * Crisp, high-recognition brand-style inline SVG icons for ecosystem plugins.
 * Works 100% offline with zero external network dependencies.
 */
export const PluginBrandIcon: React.FC<PluginBrandIconProps> = ({ id, size = 24 }) => {
  switch (id) {
    case 'google-docs':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M7 3.5A2.5 2.5 0 0 1 9.5 1h10L26 7.5v21a2.5 2.5 0 0 1-2.5 2.5h-14A2.5 2.5 0 0 1 7 28.5v-25Z" fill="#4285F4" />
          <path d="M19.5 1 26 7.5h-4.5A2 2 0 0 1 19.5 5.5V1Z" fill="#A1C2FA" />
          <rect x="11" y="13.5" width="10.5" height="2.2" rx="1.1" fill="#FFFFFF" />
          <rect x="11" y="18" width="10.5" height="2.2" rx="1.1" fill="#FFFFFF" />
          <rect x="11" y="22.5" width="7" height="2.2" rx="1.1" fill="#FFFFFF" />
        </svg>
      );

    case 'google-sheets':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M7 3.5A2.5 2.5 0 0 1 9.5 1h10L26 7.5v21a2.5 2.5 0 0 1-2.5 2.5h-14A2.5 2.5 0 0 1 7 28.5v-25Z" fill="#0F9D58" />
          <path d="M19.5 1 26 7.5h-4.5A2 2 0 0 1 19.5 5.5V1Z" fill="#87CEAC" />
          <rect x="10.5" y="13" width="11" height="11" rx="1.4" stroke="#FFFFFF" strokeWidth="1.8" />
          <path d="M10.5 17.2h11M10.5 21h11M15.6 13v11" stroke="#FFFFFF" strokeWidth="1.6" />
        </svg>
      );

    case 'google-slides':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M7 3.5A2.5 2.5 0 0 1 9.5 1h10L26 7.5v21a2.5 2.5 0 0 1-2.5 2.5h-14A2.5 2.5 0 0 1 7 28.5v-25Z" fill="#F4B400" />
          <path d="M19.5 1 26 7.5h-4.5A2 2 0 0 1 19.5 5.5V1Z" fill="#FDE293" />
          <rect x="10.5" y="13.5" width="11" height="9" rx="1.5" stroke="#FFFFFF" strokeWidth="2" />
        </svg>
      );

    case 'google-drive':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M11.6 4.5h8.8l9.1 15.8-4.4 7.4L16 12l-4.4-7.5Z" fill="#FBBC04" />
          <path d="M11.6 4.5 2.5 20.3l4.4 7.4 9.1-15.7-4.4-7.5Z" fill="#0F9D58" />
          <path d="M6.9 27.7h18.2l4.4-7.4H11.3l-4.4 7.4Z" fill="#4285F4" />
          <path d="M11.3 20.3 6.9 27.7l-4.4-7.4h8.8Z" fill="#188038" />
          <path d="M25.1 27.7 29.5 20.3h-8.8l4.4 7.4Z" fill="#1967D2" />
        </svg>
      );

    case 'google-calendar':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="26" height="26" rx="5" fill="#FFFFFF" />
          <path d="M8 3h16a5 5 0 0 1 5 5v2H3V8a5 5 0 0 1 5-5Z" fill="#4285F4" />
          <path d="M3 10h6v13H3V10Z" fill="#1967D2" />
          <path d="M23 10h6v13h-6V10Z" fill="#FBBC04" />
          <path d="M9 23h14v6H9v-6Z" fill="#34A853" />
          <path d="M3 23h6v6H8a5 5 0 0 1-5-5v-1Z" fill="#188038" />
          <path d="M23 23h6l-6 6v-6Z" fill="#EA4335" />
          <rect x="8.5" y="9.5" width="15" height="14" rx="1.5" fill="#FFFFFF" />
          <text
            x="16"
            y="20.3"
            textAnchor="middle"
            fill="#1A73E8"
            fontSize="10.8"
            fontWeight="700"
            fontFamily="system-ui, sans-serif"
          >
            31
          </text>
        </svg>
      );

    case 'gmail':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M4.5 9.8V24a2 2 0 0 0 2 2H9V13.8l-4.5-4Z" fill="#4285F4" />
          <path d="M27.5 9.8V24a2 2 0 0 1-2 2H23V13.8l4.5-4Z" fill="#34A853" />
          <path d="M23 13.8 27.5 9.8V8.4a2.4 2.4 0 0 0-3.85-1.92L16 12.2l7 1.6Z" fill="#FBBC04" />
          <path d="M9 13.8 16 19l7-5.2V6.8L16 12.2 9 6.8v7Z" fill="#EA4335" />
          <path d="M4.5 9.8 9 13.8V6.8l-.65-.32A2.4 2.4 0 0 0 4.5 8.4v1.4Z" fill="#C5221F" />
        </svg>
      );

    case 'chrome-devtools':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <circle cx="16" cy="16" r="13.5" fill="#FFFFFF" />
          <path d="M16 2.5A13.5 13.5 0 0 1 28.4 10.7H16a5.3 5.3 0 0 0-4.6 2.65L6.5 4.9A13.45 13.45 0 0 1 16 2.5Z" fill="#EA4335" />
          <path d="M6.5 4.9 11.4 13.35A5.3 5.3 0 0 0 16 21.3l-4.8 8.3A13.5 13.5 0 0 1 6.5 4.9Z" fill="#34A853" />
          <path d="M28.4 10.7A13.5 13.5 0 0 1 11.2 29.6l4.8-8.3a5.3 5.3 0 0 0 4.6-8H16l12.4-2.6Z" fill="#FBBC04" />
          <circle cx="16" cy="16" r="6.1" fill="#FFFFFF" />
          <circle cx="16" cy="16" r="4.6" fill="#1A73E8" />
        </svg>
      );

    case 'gemini-api':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="sig-gemini-g" x1="3" y1="3" x2="29" y2="29" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="45%" stopColor="#9B72CB" />
              <stop offset="78%" stopColor="#D96570" />
              <stop offset="100%" stopColor="#F4B400" />
            </linearGradient>
          </defs>
          <path
            d="M16 2.2C16.7 10.3 21.7 15.3 29.8 16 21.7 16.7 16.7 21.7 16 29.8 15.3 21.7 10.3 16.7 2.2 16 10.3 15.3 15.3 10.3 16 2.2Z"
            fill="url(#sig-gemini-g)"
          />
        </svg>
      );

    case 'data-agent-kit-plugin':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="26" height="24" rx="6" fill="#EEF4FF" />
          <ellipse cx="16" cy="10.5" rx="8.5" ry="3.2" fill="#4285F4" />
          <path d="M7.5 10.5v5.2c0 1.77 3.8 3.2 8.5 3.2s8.5-1.43 8.5-3.2v-5.2" stroke="#1A73E8" strokeWidth="1.8" />
          <path d="M7.5 15.7v5.3c0 1.77 3.8 3.2 8.5 3.2s8.5-1.43 8.5-3.2v-5.3" stroke="#34A853" strokeWidth="1.8" />
          <circle cx="23.5" cy="22.5" r="3.5" fill="#FBBC04" />
        </svg>
      );

    case 'swarm':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="27" height="27" rx="7" fill="#F5F3FF" />
          <path d="M16 9.5L9.5 21M16 9.5L22.5 21M9.5 21H22.5" stroke="#8B5CF6" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="16" cy="9.5" r="3.4" fill="#6D28D9" />
          <circle cx="9.5" cy="21" r="3.2" fill="#2563EB" />
          <circle cx="22.5" cy="21" r="3.2" fill="#0EA5E9" />
        </svg>
      );

    case 'firebase':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M7.2 23.6 10.4 4.8a.75.75 0 0 1 1.4-.2l3.8 7.2-8.4 11.8Z" fill="#FFA000" />
          <path d="M7.2 23.6 19.6 11.2l-4-7.1a.7.7 0 0 0-1.26.05L7.2 23.6Z" fill="#F57C00" />
          <path d="M7.2 23.6 21.9 9.5a.8.8 0 0 1 1.35.42L25.4 23.6 16.8 28.6a1.7 1.7 0 0 1-1.7 0L7.2 23.6Z" fill="#FFCA28" />
        </svg>
      );

    case 'android-cli':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M10.4 10.3 8.2 6.8m13.4 3.5 2.2-3.5" stroke="#3DDC84" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M6.5 21.5a9.5 9.5 0 0 1 19 0v1.5h-19v-1.5Z" fill="#3DDC84" />
          <circle cx="12.3" cy="17.5" r="1.35" fill="#FFFFFF" />
          <circle cx="19.7" cy="17.5" r="1.35" fill="#FFFFFF" />
          <rect x="6.5" y="23.8" width="19" height="2.4" rx="1.2" fill="#0F172A" opacity="0.82" />
        </svg>
      );

    case 'github':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M16 3C8.82 3 3 8.82 3 16c0 5.75 3.73 10.62 8.9 12.34.65.12.88-.28.88-.63 0-.31-.01-1.13-.02-2.22-3.62.79-4.38-1.74-4.38-1.74-.59-1.5-1.45-1.9-1.45-1.9-1.18-.81.09-.8.09-.8 1.31.09 2 1.34 2 1.34 1.16 1.99 3.05 1.42 3.79 1.08.12-.84.45-1.42.82-1.74-2.89-.33-5.93-1.45-5.93-6.43 0-1.42.51-2.58 1.34-3.49-.13-.33-.58-1.65.13-3.45 0 0 1.09-.35 3.58 1.33A12.45 12.45 0 0 1 16 9.3c1.11.01 2.22.15 3.26.44 2.48-1.68 3.57-1.33 3.57-1.33.71 1.8.26 3.12.13 3.45.84.91 1.34 2.07 1.34 3.49 0 5-3.04 6.1-5.94 6.42.47.4.88 1.19.88 2.4 0 1.73-.02 3.13-.02 3.56 0 .35.23.76.89.63C25.27 26.62 29 21.75 29 16c0-7.18-5.82-13-13-13Z"
            fill="#181717"
          />
        </svg>
      );

    case 'playwright':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M5 10.5c0-2 3.6-3.8 7.5-3.8 3.8 0 6.5 1.5 6.5 3.8v4.5c0 4.4-3 7.8-7 7.8S5 19.4 5 15v-4.5Z" fill="#E2574C" />
          <circle cx="9.3" cy="13" r="1.2" fill="#FFFFFF" />
          <circle cx="14.5" cy="13" r="1.2" fill="#FFFFFF" />
          <path d="M9.6 17.5c1.1 1.1 3.4 1.1 4.5 0" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M13 13.5c0-2.1 3.6-4 7.5-4 3.9 0 6.5 1.7 6.5 4v4.7c0 4.6-3.1 8.1-7 8.1s-7-3.5-7-8.1v-4.7Z" fill="#2EAD33" />
          <circle cx="17.5" cy="16.4" r="1.3" fill="#FFFFFF" />
          <circle cx="22.8" cy="16.4" r="1.3" fill="#FFFFFF" />
          <path d="M17.4 20.6c1.4 1.5 4.1 1.5 5.5 0" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );

    case 'context7':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="26" height="26" rx="7" fill="#0F172A" />
          <path d="M14.5 11.2a4.8 4.8 0 1 0 0 9.6" stroke="#38BDF8" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M17.2 11.2h6.4l-4 9.6" stroke="#A78BFA" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'cloudflare':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M22.8 22.8H8.6a4.4 4.4 0 0 1-.45-8.78A6.8 6.8 0 0 1 21 12.6a4.8 4.8 0 0 1 1.8 10.2Z" fill="#F38020" />
          <path d="M23.5 15.8a3.8 3.8 0 0 1 3.7 4.7 2.8 2.8 0 0 1-2.7 2.3h-6.8c2-1.8 3.6-4.2 5.8-7Z" fill="#FAAE40" />
        </svg>
      );

    case 'postgresql':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <ellipse cx="16" cy="9" rx="9.5" ry="4.2" fill="#336791" />
          <path d="M6.5 9v13.5c0 2.3 4.25 4.2 9.5 4.2s9.5-1.9 9.5-4.2V9" fill="#336791" />
          <ellipse cx="16" cy="9" rx="9.5" ry="4.2" fill="#5A92BF" />
          <path d="M6.5 15.5c0 2.3 4.25 4.2 9.5 4.2s9.5-1.9 9.5-4.2" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.85" />
          <path d="M6.5 21c0 2.3 4.25 4.2 9.5 4.2s9.5-1.9 9.5-4.2" stroke="#FFFFFF" strokeWidth="1.5" strokeOpacity="0.65" />
        </svg>
      );

    case 'figma':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M11.8 29a4.2 4.2 0 0 0 4.2-4.2v-4.2h-4.2a4.2 4.2 0 0 0 0 8.4Z" fill="#0ACF83" />
          <path d="M7.6 16.4a4.2 4.2 0 0 1 4.2-4.2H16v8.4h-4.2a4.2 4.2 0 0 1-4.2-4.2Z" fill="#A259FF" />
          <path d="M7.6 8a4.2 4.2 0 0 1 4.2-4.2H16v8.4h-4.2A4.2 4.2 0 0 1 7.6 8Z" fill="#F24E1E" />
          <path d="M16 3.8h4.2a4.2 4.2 0 1 1 0 8.4H16V3.8Z" fill="#FF7262" />
          <circle cx="20.2" cy="16.4" r="4.2" fill="#1ABCFE" />
        </svg>
      );

    case 'notion':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="4" y="4" width="24" height="24" rx="4.5" fill="#FFFFFF" stroke="#111827" strokeWidth="2.1" />
          <path
            d="M11 22V10.5h2.2l5.8 7.8v-7.8H21V22h-2.1l-5.9-7.9V22H11Z"
            fill="#111827"
          />
        </svg>
      );

    case 'linear':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <circle cx="16" cy="16" r="12.5" fill="#5E6AD2" />
          <path d="M6.4 19.6 12.4 25.6M5.4 15.2 16.8 26.6M8.2 10.8 21.2 23.8" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );

    case 'canva':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="sig-canva-g" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00C4CC" />
              <stop offset="55%" stopColor="#2D7FF9" />
              <stop offset="100%" stopColor="#7D2AE8" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="13" fill="url(#sig-canva-g)" />
          <path
            d="M20.4 19.4c-1 1.6-2.7 2.6-4.7 2.6-3.2 0-5.4-2.5-5.4-6s2.3-6 5.5-6c1.9 0 3.3.9 4.1 2.2"
            stroke="#FFFFFF"
            strokeWidth="2.7"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'atlassian':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="sig-atl-g" x1="12" y1="15" x2="6" y2="27" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0052CC" />
              <stop offset="100%" stopColor="#2684FF" />
            </linearGradient>
          </defs>
          <path d="M11.6 15.4a.9.9 0 0 0-1.55.12L4.2 26.8a.9.9 0 0 0 .8 1.3h8.3a.9.9 0 0 0 .82-.52c1.68-3.68.58-9.22-2.52-12.18Z" fill="url(#sig-atl-g)" />
          <path d="M15.4 4.4c-2.2 3.5-2.4 8.2-.7 12.1l4.8 11.1a.9.9 0 0 0 .83.54H27a.9.9 0 0 0 .8-1.3L16.95 4.42a.9.9 0 0 0-1.55-.02Z" fill="#2684FF" />
        </svg>
      );

    case 'slack':
      return (
        <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M9.6 19.2a2.4 2.4 0 1 1-2.4-2.4h2.4v2.4Zm1.2 0a2.4 2.4 0 1 1 4.8 0v6a2.4 2.4 0 1 1-4.8 0v-6Z" fill="#E01E5A" />
          <path d="M13.2 9.6a2.4 2.4 0 1 1 2.4-2.4v2.4h-2.4Zm0 1.2a2.4 2.4 0 1 1 0 4.8h-6a2.4 2.4 0 1 1 0-4.8h6Z" fill="#36C5F0" />
          <path d="M22.8 13.2a2.4 2.4 0 1 1 2.4 2.4h-2.4v-2.4Zm-1.2 0a2.4 2.4 0 1 1-4.8 0v-6a2.4 2.4 0 1 1 4.8 0v6Z" fill="#2EB67D" />
          <path d="M19.2 22.8a2.4 2.4 0 1 1-2.4 2.4v-2.4h2.4Zm0-1.2a2.4 2.4 0 1 1 0-4.8h6a2.4 2.4 0 1 1 0 4.8h-6Z" fill="#ECB22E" />
        </svg>
      );

    default:
      return <Blocks size={Math.round(size * 0.78)} strokeWidth={1.75} color="#475569" />;
  }
};
