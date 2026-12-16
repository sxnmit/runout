"use client";

import { useMemo } from "react";
import { DARK, LIGHT, drawQr } from "./svg.ts";
import type { SignupLink } from "@/lib/share-links";

/**
 * A QR code for a sign-up page, drawn as SVG so it stays sharp at any size.
 * It takes only a SignupLink, which never carries a director key.
 */
export function QrImage({ link, label, className }: { link: SignupLink; label: string; className?: string }) {
  const { side, path } = useMemo(() => drawQr(link), [link]);
  return (
    <svg
      className={className}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
      xmlns="http://www.w3.org/2000/svg"
      data-qr-text={link}
    >
      <rect width={side} height={side} fill={LIGHT} />
      <path d={path} fill={DARK} />
    </svg>
  );
}
