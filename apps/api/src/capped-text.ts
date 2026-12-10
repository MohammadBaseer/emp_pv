/** The start of a response's text: reading stops once `limit` characters have arrived, so a huge file is never held whole. */
export async function cappedText(res: Response, limit: number): Promise<string> {
  if (!res.body) return "";
  const decoder = new TextDecoder();
  let text = "";
  // Leaving the loop early cancels the rest of the download.
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length >= limit) return text.slice(0, limit);
  }
  return (text + decoder.decode()).slice(0, limit);
}
