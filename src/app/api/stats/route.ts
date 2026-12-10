import { NextResponse } from 'next/server';
import { getStatsSummary } from '@/lib/dataStore';
import { DateFilterType } from '@/lib/dateFilterUtils';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const dateFilter = (searchParams.get('dateFilter') || undefined) as DateFilterType | undefined;

    const stats = await getStatsSummary(dateFilter);
    return NextResponse.json(
      { success: true, data: stats },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  } catch (error: any) {
    console.error('API /stats error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch stats' },
      { status: 500 }
    );
  }
}

