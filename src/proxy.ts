import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from "next-auth/jwt";

function getSafeCallbackUrl(rawUrl: string | null, fallback = '/novel_list'): string {
  if (!rawUrl) return fallback;
  if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || rawUrl.startsWith('/login')) {
    return fallback;
  }
  return rawUrl;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 🌟 v4 的標準做法：直接從 Request 中抓取並解密 JWT（與 authOptions 密鑰保持一致）
  const token = await getToken({
    req: request,
    secret: process.env.NEXTAUTH_SECRET || "platform-fallback-secret-key-2026",
  });

  const isLoggedIn = !!token;

  // 1. 定義公開白名單（允許未登入者先查看邀請頁與邀請卡資訊，再導回原本邀請連結）
  const isInviteInfoApi =
    pathname.startsWith('/api/invitations/') && pathname !== '/api/invitations/accept';

  const isPublicPage =
    pathname === '/' ||
    pathname.startsWith('/login') ||
    pathname === '/explore' ||
    pathname.startsWith('/explore/') ||
    pathname.startsWith('/api/public/') ||
    pathname === '/invite' ||
    pathname.startsWith('/invite/') ||
    isInviteInfoApi ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/settings/sync-embeddings');

  // 2. 攔截邏輯：未登入導向登入頁時保留 callbackUrl
  if (!isLoggedIn && !isPublicPage) {
    const loginUrl = new URL('/login', request.url);
    const targetPath = `${pathname}${search}`;
    if (targetPath && targetPath !== '/') {
      loginUrl.searchParams.set('callbackUrl', targetPath);
    }
    return NextResponse.redirect(loginUrl);
  }

  // 已登入者造訪登入頁時，若有安全的 callbackUrl 就導回原目的地
  if (isLoggedIn && pathname === '/login') {
    const safeDestination = getSafeCallbackUrl(
      request.nextUrl.searchParams.get('callbackUrl'),
      '/novel_list'
    );
    return NextResponse.redirect(new URL(safeDestination, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|public/).*)'],
};
