import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/config';

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not Found' }, { status: 404 });
  }

  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: '未授權存取' }, { status: 401 });
  }

  const targetUrl = 'https://api-inference.huggingface.co';

  try {
    const res = await fetch(targetUrl, {
      method: 'HEAD',
      cache: 'no-store',
    });

    return NextResponse.json({
      status: '連線成功',
      statusCode: res.status,
      statusText: res.statusText,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        status: '連線失敗（可能遭遇 DNS 錯誤或防火牆阻擋）',
        error: error instanceof Error ? error.message : '未知錯誤',
      },
      { status: 500 }
    );
  }
}
