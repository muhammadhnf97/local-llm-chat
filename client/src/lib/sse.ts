/** Read a server-sent event stream, invoking onEvent for each parsed
 *  `data:` payload. Handles chunked delivery — events split across
 *  network reads are reassembled before parsing. */
export async function readSSE(
  body: ReadableStream<Uint8Array>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onEvent: (data: any) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split('\n\n')
    buffer = events.pop() ?? ''
    for (const event of events) {
      if (!event.startsWith('data:')) continue
      onEvent(JSON.parse(event.slice(5)))
    }
  }
  await reader.cancel().catch(() => {})
}
