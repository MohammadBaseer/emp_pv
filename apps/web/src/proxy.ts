// Gives every page its own script policy with a fresh nonce, so that a script slipped into a page cannot run.
// Next.js reads the nonce from the request's header and puts it on its own scripts.
import { NextResponse, type NextRequest } from "next/server";
import { pagePolicy } from "./security-headers";

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = pagePolicy(nonce, process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

// Pages only: the API answers with its own headers, and files in _next/static are not pages.
export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
