import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/env";

/** Stránky dostupné bez přihlášení. Všechno ostatní je za loginem. */
const PUBLIC_PATHS = ["/login", "/auth/confirm", "/auth/error"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** Přenese obnovené auth cookies a no-store hlavičky do jiné odpovědi (redirect, 401). */
function withSessionState(target: NextResponse, source: NextResponse): NextResponse {
  for (const cookie of source.cookies.getAll()) target.cookies.set(cookie);
  for (const header of ["Cache-Control", "Expires", "Pragma"]) {
    const value = source.headers.get(header);
    if (value) target.headers.set(header, value);
  }
  return target;
}

/**
 * Obnoví Supabase session (refresh tokenu) a pustí dál jen přihlášené.
 * Stránky i akce si oprávnění ověřují znovu (requireOwner) – proxy je první vrstva.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const env = getPublicEnv();

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          // Odpověď, která nastavuje auth cookies, se nesmí cachovat v CDN
          for (const [key, value] of Object.entries(headers ?? {})) {
            response.headers.set(key, value);
          }
        },
      },
    },
  );

  // Mezi createServerClient a getClaims nesmí být žádný jiný kód (refresh session)
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!isAuthenticated && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return withSessionState(
        NextResponse.json({ error: "unauthorized" }, { status: 401 }),
        response,
      );
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (pathname !== "/") loginUrl.searchParams.set("next", `${pathname}${search}`);
    return withSessionState(NextResponse.redirect(loginUrl), response);
  }

  if (isAuthenticated && pathname === "/login") {
    const jobsUrl = request.nextUrl.clone();
    jobsUrl.pathname = "/overview";
    jobsUrl.search = "";
    return withSessionState(NextResponse.redirect(jobsUrl), response);
  }

  return response;
}

export const config = {
  matcher: [
    // Vše kromě statických souborů Next.js a obrázků
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
