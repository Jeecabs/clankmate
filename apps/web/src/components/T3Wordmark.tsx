import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="212 160 600 652" xmlns="http://www.w3.org/2000/svg">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path
          d="M384 352H640A132 132 0 0 1 772 484V640A132 132 0 0 1 640 772H384A132 132 0 0 1 252 640V484A132 132 0 0 1 384 352Z"
          strokeWidth={60}
        />
        <path d="M512 352V262" strokeWidth={56} />
        <path d="M436 652Q512 698 588 652" strokeWidth={44} />
      </g>
      <path
        d="M460 222a52 52 0 1 0 104 0a52 52 0 1 0-104 0ZM368 540a52 52 0 1 0 104 0a52 52 0 1 0-104 0ZM552 540a52 52 0 1 0 104 0a52 52 0 1 0-104 0Z"
        fill="currentColor"
      />
    </svg>
  );
}
