import type { SVGProps } from "react";

export function ThreadTreeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" {...props}>
      <path d="M6 5v13m0-9c0 4 3 5 6 5h5" strokeLinecap="round" />
      <circle cx="6" cy="4" r="2.8" fill="currentColor" stroke="none" />
      <circle cx="6" cy="20" r="2.8" fill="currentColor" stroke="none" />
      <circle cx="19" cy="14" r="2.8" fill="currentColor" stroke="none" />
    </svg>
  );
}
