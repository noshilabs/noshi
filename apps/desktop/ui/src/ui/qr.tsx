// ni-desktop-ui — a QR code as SVG (lib/qr.ts), always dark on white with its quiet zone, so any wallet can scan it
// in either theme.

import { useMemo } from 'react';
import { qrEncode, qrPath } from '../lib/qr';

export function QrCode({ text, size = 176, label }: { text: string; size?: number; label: string }) {
  const { d, n } = useMemo(() => {
    const code = qrEncode(text);
    return { d: qrPath(code, 4), n: code.size + 8 };
  }, [text]);
  return (
    <span className="qr">
      {/* An inline SVG is named with role="img": there is no tag for it */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect width={n} height={n} fill="#fff" />
        <path d={d} fill="#000" />
      </svg>
    </span>
  );
}
