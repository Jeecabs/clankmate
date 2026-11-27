import type { SVGProps } from "react";
import {
  CLANKMATE_MARK_PATH,
  CLANKMATE_WORDMARK_GLYPHS,
  CLANKMATE_WORDMARK_HEIGHT,
  CLANKMATE_WORDMARK_WIDTH,
} from "@t3tools/shared/clankmate-brand";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
      <path d={CLANKMATE_MARK_PATH} fill="currentColor" />
    </svg>
  );
}

export function ClankmateWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      role="img"
      aria-label="Clankmate"
      {...props}
      viewBox={`0 0 ${CLANKMATE_WORDMARK_WIDTH} ${CLANKMATE_WORDMARK_HEIGHT}`}
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill="currentColor" fillRule="evenodd">
        {CLANKMATE_WORDMARK_GLYPHS.map(({ x, path }) => (
          <path key={x} transform={`translate(${x} 0)`} d={path} />
        ))}
      </g>
    </svg>
  );
}
