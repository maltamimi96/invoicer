import { NextResponse } from "next/server";

export const PRIVATE_NO_STORE = "private, no-store";

export function markPrivateNoStore<T extends NextResponse>(response: T): T {
  response.headers.set("Cache-Control", PRIVATE_NO_STORE);
  return response;
}

export function privateRedirect(
  url: URL,
  status: 307 | 308,
  source?: NextResponse,
) {
  const response = NextResponse.redirect(url, status);

  // Supabase may refresh more than one cookie. Copy every response cookie,
  // including its expiry/security attributes, onto the actual redirect.
  for (const cookie of source?.cookies.getAll() ?? []) {
    response.cookies.set(cookie);
  }

  return markPrivateNoStore(response);
}
