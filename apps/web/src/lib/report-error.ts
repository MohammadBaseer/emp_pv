// Tells the server that something went wrong in the page. The server cleans it and passes it to error reporting,
// when that is set up. Only for signed-in people; nothing is sent from the sign-in pages.
let sent = 0;
/** A broken page can fail in a loop, so only the first few of each visit are sent. */
const MAX_PER_PAGE = 5;

export function reportError(error: unknown) {
  if (sent >= MAX_PER_PAGE) return;
  sent++;
  const e = error instanceof Error ? error : new Error(String(error));
  void fetch("/api/v1/client-errors", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: e.name.slice(0, 100), message: e.message.slice(0, 2_000), stack: e.stack?.slice(0, 8_000), page: window.location.pathname.slice(0, 300) }),
  }).catch(() => undefined);
}
