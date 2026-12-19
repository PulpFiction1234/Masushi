import { createMiddlewareClient } from "@supabase/auth-helpers-nextjs";
import { NextRequest, NextResponse } from "next/server";

export async function middleware(req: NextRequest) {
  const res = NextResponse.next();
  const supabase = createMiddlewareClient({ req, res });
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return new NextResponse("Auth required", { status: 401 });
    }

    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = req.nextUrl.pathname === "/admin/pedidos-local" ? "/acceso-local" : "/login";
    redirectUrl.search = "";
    return NextResponse.redirect(redirectUrl);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_admin")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error("[admin middleware] Failed to verify administrator profile", profileError.code);
    return new NextResponse("Unable to verify access", { status: 503 });
  }
  if (!profile || (profile.role !== "admin" && profile.is_admin !== true)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*"],
};
