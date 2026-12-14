// ni-desktop-ui — the small marks that are not actions (those are in actions.tsx, one per action): states (a tick, a
// pie of how far a claim is, info, warning, stop, done), kinds of file, the app's mark, the window's glyphs and the
// throbber. Drawn like the action icons: flat colors in 1 px black outlines. All decorative (aria-hidden).

import type { ReactNode } from 'react';

const INK = '#000';
const BLUE = '#2B5FD9';

function Svg({ size, box = 24, className, children }: { size: number; box?: number; className?: string; children: ReactNode }) {
  return (
    <svg className={className ? `icon ${className}` : 'icon'} width={size} height={size} viewBox={`0 0 ${box} ${box}`} aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

interface IconProps {
  size?: number;
  className?: string;
}

// ---------------------------------------------------------------- small

/** A green tick: final, yours. */
export const CheckIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} box={14} className={className}>
    <path d="m2 7 3.5 3.5L12 3" stroke="#00702E" strokeWidth="2.4" fill="none" />
  </Svg>
);

/** A pie filled to `part` (0 to 1): how far a claim is. Blue when pending, amber while claiming. */
export function PieIcon({ part, tone = 'blue', size = 14, className }: IconProps & { part: number; tone?: 'blue' | 'amber' }) {
  const p = Math.min(0.999, Math.max(0.04, part));
  const a = p * 2 * Math.PI;
  const x = 7 + 6 * Math.sin(a);
  const y = 7 - 6 * Math.cos(a);
  return (
    <Svg size={size} box={14} className={className}>
      <circle cx="7" cy="7" r="6" fill="#fff" stroke={INK} />
      <path d={`M7 7V1A6 6 0 ${p > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}z`} fill={tone === 'blue' ? BLUE : '#F2B705'} />
      <circle cx="7" cy="7" r="6" fill="none" stroke={INK} />
    </Svg>
  );
}

export const PageIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <path d="M2.5 1.5h8l3 3v10h-11z" fill="#fff" stroke={INK} strokeLinejoin="round" />
    <path d="M5 6h6M5 8.5h6M5 11h4" stroke={BLUE} />
  </Svg>
);

export const PictureIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <rect x="1.5" y="2.5" width="13" height="11" fill="#fff" stroke={INK} />
    <path d="m2 13 4-5 3 3 2-2 3.5 4z" fill="#3DBE5A" stroke={INK} strokeLinejoin="round" />
    <circle cx="11" cy="5.5" r="1.3" fill="#F2B705" stroke={INK} />
  </Svg>
);

export const StyleIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <path d="M2.5 1.5h8l3 3v10h-11z" fill="#fff" stroke={INK} strokeLinejoin="round" />
    <circle cx="6" cy="8" r="1.6" fill="#D2402F" />
    <circle cx="10" cy="8" r="1.6" fill={BLUE} />
    <circle cx="8" cy="11.2" r="1.6" fill="#3DBE5A" />
  </Svg>
);

export const InfoIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <circle cx="8" cy="8" r="6.5" fill="#fff" stroke={INK} />
    <path d="M8 7v4.5" stroke={BLUE} strokeWidth="2" />
    <circle cx="8" cy="4.6" r="1.1" fill={BLUE} />
  </Svg>
);

export const WarnIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <path d="M8 1.5 15 14.5H1z" fill="#FFD84D" stroke={INK} strokeLinejoin="round" />
    <path d="M8 6v4.2" stroke={INK} strokeWidth="1.8" />
    <circle cx="8" cy="12.2" r="1" fill={INK} />
  </Svg>
);

export const StopIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <circle cx="8" cy="8" r="6.5" fill="#D2402F" stroke={INK} />
    <path d="m5.5 5.5 5 5m0-5-5 5" stroke="#fff" strokeWidth="1.8" />
  </Svg>
);

export const OkIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <circle cx="8" cy="8" r="6.5" fill="#3DBE5A" stroke={INK} />
    <path d="m4.8 8.2 2.2 2.2 4.2-4.6" stroke="#fff" strokeWidth="1.8" fill="none" />
  </Svg>
);

export const QuestionIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <circle cx="8" cy="8" r="6.5" fill="#fff" stroke={INK} />
    <path d="M6 6.2a2 2 0 1 1 2.6 1.9c-.5.2-.6.5-.6 1.1v.6" stroke={BLUE} strokeWidth="1.6" fill="none" />
    <circle cx="8" cy="11.8" r="1" fill={BLUE} />
  </Svg>
);

// ---------------------------------------------------------------- the window

/** The app's mark: a night sky over a planet's rim. */
export const MarkIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} box={16} className={className}>
    <rect width="16" height="16" rx="2" fill="#0B0B3B" />
    <circle cx="8" cy="22" r="13" fill="#123A6B" stroke="#41E0D0" />
    <circle cx="11.5" cy="4.5" r="1.4" fill="#fff" />
    <path d="M3 9 10.5 4.8" stroke="#9DB4FF" />
  </Svg>
);

export type GlyphName = 'min' | 'max' | 'close' | 'down' | 'up' | 'help' | 'tick' | 'minus' | 'more';

/** Each glyph's drawing and its box (width, height). */
const GLYPHS: Record<GlyphName, [d: string, w: number, h: number]> = {
  min: ['M1 7h6v2H1z', 7, 9],
  max: ['M0 0h9v9H0zM1 2v6h7V2z', 9, 9],
  close: ['M0 0h2l1.5 1.5L5 0h2L4.5 3.5 7 7H5L3.5 5.5 2 7H0l2.5-3.5z', 7, 9],
  down: ['M0 0h7L3.5 4z', 7, 4],
  up: ['M0 4h7L3.5 0z', 7, 4],
  help: ['M1 1.5C1 .5 2 0 3.5 0S6 .7 6 2c0 1-1 1.5-1.6 1.9-.4.3-.4.5-.4 1.1H3c0-.9 0-1.4.7-1.9C4.3 2.6 4.6 2.4 4.6 2 4.6 1.5 4.2 1.2 3.5 1.2 2.8 1.2 2.4 1.6 2.4 2zM3 6h1v1H3z', 7, 9],
  // a checkbox's tick, a mixed one's bar, and "more" (three dots)
  tick: ['M0 3.8 1.3 2.5 3 4.2 7.2 0 8.5 1.3 3 6.8z', 9, 7],
  minus: ['M0 0h8v2H0z', 8, 2],
  more: ['M0 0h2v2H0zM4 0h2v2H4zM8 0h2v2H8z', 10, 2],
};

/** The title bar's buttons, the drop-down and sort arrows, a checkbox's marks, as glyphs. */
export function Glyph({ name }: { name: GlyphName }) {
  const [d, w, h] = GLYPHS[name];
  return (
    <svg className="glyph" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      <path d={d} fillRule="evenodd" />
    </svg>
  );
}

/** The throbber: stars over a planet's rim, and a comet that only flies while something is on its way. */
export function Throbber({ busy, size = 46 }: { busy: boolean; size?: number }) {
  return (
    <svg className={busy ? 'throbber__art is-busy' : 'throbber__art'} width={size} height={size} viewBox="0 0 46 46" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ni-throbber-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#05051E" />
          <stop offset="1" stopColor="#22176E" />
        </linearGradient>
      </defs>
      <rect width="46" height="46" fill="url(#ni-throbber-sky)" />
      <circle className="throbber__star" cx="8" cy="9" r=".8" fill="#fff" />
      <circle className="throbber__star throbber__star--b" cx="37" cy="6" r=".8" fill="#fff" />
      <circle className="throbber__star" cx="20" cy="15" r=".6" fill="#fff" />
      <circle className="throbber__star throbber__star--b" cx="40" cy="22" r=".6" fill="#fff" />
      <circle className="throbber__star" cx="5" cy="30" r=".5" fill="#fff" />
      <circle cx="23" cy="78" r="44" fill="#0F2E5C" stroke="#41E0D0" strokeWidth="1.5" />
      <g className="throbber__comet">
        <path d="M10 26 30 12" stroke="#9DB4FF" strokeWidth="1.5" strokeLinecap="round" opacity=".7" />
        <circle cx="31" cy="11.5" r="2.2" fill="#fff" />
      </g>
    </svg>
  );
}
