import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";

// Edge-safe auth instance (no Prisma adapter). Route protection lives in the
// `authorized` callback of authConfig.
const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const { pathname } = req.nextUrl;
  if (pathname === "/") {
    return Response.redirect(new URL("/crm", req.nextUrl.origin));
  }
  if (req.auth && pathname === "/login") {
    return Response.redirect(new URL("/crm", req.nextUrl.origin));
  }
});

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
