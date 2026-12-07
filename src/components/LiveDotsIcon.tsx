import React from 'react';

interface LiveDotsIconProps {
  size?: number;
  className?: string;
}

/**
 * Antigravity-style 2x2 clockwise orbital four-dot activity indicator.
 * Used across the live checklist, sidebar running rows, and awaiting-reply status.
 */
export const LiveDotsIcon: React.FC<LiveDotsIconProps> = ({ size = 15, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    className={className ? `live-dots-icon ${className}` : 'live-dots-icon'}
    aria-hidden="true"
  >
    <circle cx="5.1" cy="5.1" r="2" className="live-dot d1" />
    <circle cx="10.9" cy="5.1" r="2" className="live-dot d2" />
    <circle cx="10.9" cy="10.9" r="2" className="live-dot d3" />
    <circle cx="5.1" cy="10.9" r="2" className="live-dot d4" />
  </svg>
);
