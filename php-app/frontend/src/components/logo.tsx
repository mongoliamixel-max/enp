/* The original Mixel logo, scaled proportionally (never redrawn or stretched). */
// eslint-disable-next-line @next/next/no-img-element
export const Logo = ({ height = 32 }: { height?: number }) => <img src="/brand/mixel-logo.png" alt="Mixel" height={height} width={Math.round((height * 1898) / 938)} style={{ height, width: "auto" }} />;
