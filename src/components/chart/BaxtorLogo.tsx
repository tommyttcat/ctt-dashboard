/* Baxtor's mark: a B whose left edge is a sound wave (owner picked it, 2 Jan 2027). Master files: ../baxtor-mac/logo. Decorative: the name is always written beside it. */
export default function BaxtorLogo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="174 168 684 684" aria-hidden className="shrink-0">
      <defs><linearGradient id="baxtor-b" gradientUnits="userSpaceOnUse" x1="250" y1="230" x2="780" y2="800"><stop offset="0" stopColor="#b9acff" /><stop offset="1" stopColor="#6f5cf0" /></linearGradient></defs>
      <g transform="translate(31 0)" fill="none" stroke="url(#baxtor-b)" strokeWidth="68" strokeLinecap="round" strokeLinejoin="round">
        <path d="M452 262H580a122 122 0 0 1 0 244H452" /><path d="M452 506H606a128 128 0 0 1 0 256H452" /><path d="M340 300V724" /><path d="M228 436V588" />
      </g>
    </svg>
  );
}
