import { ImageResponse } from 'next/og';

/**
 * App icons for "Install app" (Android / desktop need 192px and 512px; maskable keeps the logo inside
 * the safe circle when the phone crops the icon into its own shape).
 */
export const dynamic = 'force-static';

const VARIANTS: Record<string, { size: number; maskable: boolean }> = {
  'any-192': { size: 192, maskable: false },
  'any-512': { size: 512, maskable: false },
  'maskable-512': { size: 512, maskable: true },
};

export function generateStaticParams() {
  return Object.keys(VARIANTS).map((variant) => ({ variant }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = VARIANTS[variant] || VARIANTS['any-512'];
  const s = v.size;
  const glyph = Math.round(s * (v.maskable ? 0.42 : 0.52));
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(140deg, #0f9f78 0%, #06281f 48%, #05110d 62%, #b7791f 100%)',
          borderRadius: v.maskable ? 0 : Math.round(s * 0.22),
        }}
      >
        <div
          style={{
            width: Math.round(s * (v.maskable ? 0.62 : 0.78)),
            height: Math.round(s * (v.maskable ? 0.62 : 0.78)),
            borderRadius: Math.round(s * 0.18),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'radial-gradient(circle at 30% 25%, rgba(31, 209, 155, 0.35), rgba(5, 17, 13, 0.95) 70%)',
            border: `${Math.max(2, Math.round(s * 0.012))}px solid rgba(244, 198, 82, 0.55)`,
          }}
        >
          <svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="none" stroke="#f4c652" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8" />
            <path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7" />
            <path d="m2.1 21.8 6.4-6.3" />
            <path d="m19 5-7 7" />
          </svg>
        </div>
      </div>
    ),
    { width: s, height: s, headers: { 'Cache-Control': 'public, max-age=604800, immutable' } }
  );
}
