import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { connectClient } from "@/lib/google/oauth";
import { hasGmail, hasCalendar, hasSheets } from "@/lib/google/scopes";

export const dynamic = "force-dynamic";

/** OAuth callback — exchanges the code for a refresh token and stores it on the user. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const done = (qs: string) => NextResponse.redirect(new URL(`/settings/integrations?${qs}`, origin));

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));

  const err = url.searchParams.get("error");
  if (err) return done(`error=${encodeURIComponent(err)}`);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = cookies().get("g_oauth_state")?.value;
  cookies().delete("g_oauth_state");
  if (!code || !state || !cookieState || state !== cookieState) {
    return done("error=oauth");
  }

  try {
    const client = connectClient();
    const { tokens } = await client.getToken(code);
    const scope = tokens.scope ?? "";

    const data: Record<string, unknown> = {
      gmailConnected: hasGmail(scope),
      calendarConnected: hasCalendar(scope),
      sheetsConnected: hasSheets(scope),
      needsReconnect: false,
    };
    if (tokens.refresh_token) {
      data.googleRefreshTokenEnc = encrypt(tokens.refresh_token);
    }
    await prisma.user.update({ where: { id: user.id }, data });

    if (!tokens.refresh_token) {
      // Google only returns a refresh token on first consent; prompt=consent forces it,
      // but guard just in case the account had a lingering grant.
      return done("error=norefresh");
    }
    return done("connected=1");
  } catch {
    return done("error=exchange");
  }
}
