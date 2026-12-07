import React from 'react';

interface PanelToggleIconProps {
  side: 'left' | 'right';
  open: boolean;
  size?: number;
}

/**
 * Codex-inspired sidebar / drawer toggle icon:
 * - Expanded: vertical divider spans full inner height at its open position
 * - Collapsed: divider smoothly slides toward the edge and shortens into a compact inner bar
 */
export const PanelToggleIcon: React.FC<PanelToggleIconProps> = ({
  side,
  open,
  size = 16,
}) => {
  const isLeft = side === 'left';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`panel-toggle-icon side-${side} ${open ? 'is-open' : 'is-closed'}`}
      aria-hidden="true"
    >
      <rect x="2.25" y="2.75" width="13.5" height="12.5" rx="3.1" />
      <line
        className="panel-toggle-bar"
        x1={isLeft ? 6.6 : 11.4}
        y1="3.15"
        x2={isLeft ? 6.6 : 11.4}
        y2="14.85"
      />
    </svg>
  );
};
