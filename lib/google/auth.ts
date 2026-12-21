import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";

export class GoogleNotConnectedError extends Error {
  constructor(public userId: string) {
    super("Google account not connected / needs reconnect");
    this.name = "GoogleNotConnectedError";
  }
}

/**
 * Returns an authenticated OAuth2 client for the user.
 * Refreshes access tokens automatically and marks the integration as
 * "needs reconnect" when the refresh token is revoked (invalid_grant).
 */
export async function getAuthedClient(userId: string): Promise<OAuth2Client> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new GoogleNotConnectedError(userId);

  const refreshToken = decrypt(user.googleRefreshTokenEnc);
  if (!refreshToken) {
    await prisma.user.update({
      where: { id: userId },
      data: { needsReconnect: true },
    });
    throw new GoogleNotConnectedError(userId);
  }

  const client = new google.auth.OAuth2(
    process.env.AUTH_GOOGLE_ID,
    process.env.AUTH_GOOGLE_SECRET
  );
  client.setCredentials({ refresh_token: refreshToken });

  // Persist a rotated refresh token if Google issues one.
  client.on("tokens", (tokens) => {
    if (tokens.refresh_token) {
      prisma.user
        .update({
          where: { id: userId },
          data: { googleRefreshTokenEnc: encrypt(tokens.refresh_token) },
        })
        .catch(() => {});
    }
  });

  return client;
}

/** Wrap a Google call; flips needsReconnect on invalid_grant. */
export async function withGoogle<T>(
  userId: string,
  fn: (client: OAuth2Client) => Promise<T>
): Promise<T> {
  const client = await getAuthedClient(userId);
  try {
    // force an access token so invalid_grant surfaces here
    await client.getAccessToken();
    return await fn(client);
  } catch (err: unknown) {
    const e = err as { response?: { data?: { error?: string } }; message?: string };
    const code = e?.response?.data?.error || e?.message || "";
    if (String(code).includes("invalid_grant")) {
      await prisma.user.update({
        where: { id: userId },
        data: { needsReconnect: true, gmailConnected: false, calendarConnected: false, sheetsConnected: false },
      });
      throw new GoogleNotConnectedError(userId);
    }
    throw err;
  }
}
