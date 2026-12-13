import React from 'react';
import { ImageResponse } from 'next/og';

export interface DutyHistoryImageRow {
  serial: number;
  date: string; // YYYY-MM-DD
  day: string; // e.g. Sunday
  name: string;
  assignedBy: string;
  status: string;
}

/** Most rows one image holds; older rows are summarised in a note (the CSV has everything). */
export const MAX_IMAGE_ROWS = 150;

// The built-in OG font is Latin-only: strip characters it cannot draw (e.g. Bangla) instead of showing boxes
function safeText(str: string | undefined | null, fallback = '-'): string {
  const s = String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s || fallback;
}

const shortDay = (day: string) => day.slice(0, 3);

export async function generateDutyHistoryPng(
  rows: DutyHistoryImageRow[],
  rangeLabel: string,
  generatedLabel: string
): Promise<Buffer> {
  const shown = rows.slice(0, MAX_IMAGE_ROWS);
  const hidden = rows.length - shown.length;

  // Duty count per member in the range (from ALL rows, not only the shown ones)
  const counts = new Map<string, number>();
  for (const r of rows) {
    const n = safeText(r.name, 'Member');
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  const tally = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const width = 980;
  const pad = 32;
  const rowH = 38;
  const tilesPerRow = 4;
  const tileH = 54;
  const tileGap = 10;
  const tileRows = Math.ceil(tally.length / tilesPerRow);
  const tileW = Math.floor((width - pad * 2 - 6 - tileGap * (tilesPerRow - 1)) / tilesPerRow);
  const tallyH = tileRows ? 34 + tileRows * tileH + (tileRows - 1) * tileGap + 20 : 0;
  const height = 200 + tallyH + 44 + Math.max(1, shown.length) * rowH + (hidden > 0 ? 40 : 0) + 60;

  const img = new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#050811',
          color: '#f8fafc',
          padding: `26px ${pad}px`,
          fontFamily: 'sans-serif',
          border: '3px solid #0ea5e9',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '2px solid #1e293b',
            paddingBottom: '16px',
            marginBottom: '18px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#38bdf8', letterSpacing: '2px' }}>
              SHOPIFY CATERING SERVICE  •  DUTY ROSTER
            </span>
            <span style={{ fontSize: '28px', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>Duty History</span>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              backgroundColor: '#0f172a',
              border: '1px solid #f59e0b',
              borderRadius: '12px',
              padding: '10px 16px',
            }}
          >
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#fbbf24' }}>{rangeLabel}</span>
            <span style={{ fontSize: '12px', color: '#94a3b8', marginTop: '3px' }}>{`TOTAL DUTIES: ${rows.length}`}</span>
          </div>
        </div>

        {/* Duties per member */}
        {tileRows > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', marginBottom: '20px' }}>
            <span style={{ height: '34px', fontSize: '12px', fontWeight: 700, letterSpacing: '1px', color: '#38bdf8' }}>
              DUTIES PER MEMBER
            </span>
            <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: `${tileGap}px` }}>
              {tally.map(([name, n]) => (
                <div
                  key={name}
                  style={{
                    width: `${tileW}px`,
                    height: `${tileH}px`,
                    display: 'flex',
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    backgroundColor: '#0f172a',
                    border: '1px solid #1e3a5f',
                    borderRadius: '10px',
                    padding: '6px 14px',
                  }}
                >
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#f8fafc', maxWidth: `${tileW - 70}px` }}>
                    {name.slice(0, 22)}
                  </span>
                  <span style={{ fontSize: '22px', fontWeight: 800, color: '#34d399' }}>{n}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Table header */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            backgroundColor: '#0c4a6e',
            borderRadius: '10px 10px 0 0',
            padding: '12px 14px',
            fontSize: '12px',
            fontWeight: 700,
            color: '#bae6fd',
          }}
        >
          <span style={{ width: '56px' }}>#</span>
          <span style={{ width: '130px' }}>DATE</span>
          <span style={{ width: '70px' }}>DAY</span>
          <span style={{ flex: 1 }}>MEMBER</span>
          <span style={{ width: '250px' }}>ASSIGNED BY</span>
          <span style={{ width: '110px', textAlign: 'center' }}>STATUS</span>
        </div>

        {/* Rows */}
        <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid #1e293b', borderTop: 'none' }}>
          {shown.length === 0 ? (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                padding: '12px',
                height: `${rowH}px`,
                backgroundColor: '#0f172a',
                color: '#94a3b8',
                fontSize: '14px',
              }}
            >
              No duties in this period.
            </div>
          ) : (
            shown.map((r, idx) => {
              const done = r.status === 'Completed';
              return (
                <div
                  key={`${r.date}-${idx}`}
                  style={{
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'center',
                    height: `${rowH}px`,
                    padding: '0 14px',
                    backgroundColor: idx % 2 === 0 ? '#0f172a' : '#131d31',
                    borderBottom: '1px solid #1e293b',
                    fontSize: '13px',
                  }}
                >
                  <span style={{ width: '56px', color: '#64748b', fontWeight: 700 }}>{String(r.serial)}</span>
                  <span style={{ width: '130px', color: '#fbbf24', fontWeight: 700 }}>{r.date}</span>
                  <span style={{ width: '70px', color: '#94a3b8' }}>{shortDay(r.day)}</span>
                  <span style={{ flex: 1, color: '#f8fafc', fontWeight: 700 }}>{safeText(r.name, 'Member').slice(0, 34)}</span>
                  <span style={{ width: '250px', color: '#94a3b8', fontSize: '12px' }}>
                    {safeText(r.assignedBy).slice(0, 34)}
                  </span>
                  <div style={{ width: '110px', display: 'flex', justifyContent: 'center' }}>
                    <span
                      style={{
                        backgroundColor: done ? '#065f46' : '#78350f',
                        color: done ? '#34d399' : '#fcd34d',
                        padding: '3px 10px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: 800,
                      }}
                    >
                      {r.status.toUpperCase()}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {hidden > 0 && (
          <div
            style={{
              display: 'flex',
              height: '40px',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '12px',
              color: '#fbbf24',
            }}
          >
            {`+ ${hidden} older dut${hidden === 1 ? 'y' : 'ies'} not shown - pick a shorter date range, or download the CSV for everything`}
          </div>
        )}

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: '16px',
            fontSize: '11px',
            color: '#64748b',
          }}
        >
          <span>{`Shopify Catering Service  •  ${(process.env.NEXT_PUBLIC_BASE_URL || 'https://shopifycateringservice.vercel.app').replace(/\/+$/, '')}/roster`}</span>
          <span>{generatedLabel}</span>
        </div>
      </div>
    ),
    { width, height }
  );

  return Buffer.from(await img.arrayBuffer());
}
