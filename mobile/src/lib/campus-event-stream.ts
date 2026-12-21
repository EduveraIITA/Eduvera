/** The existing DT Core SSE endpoint emits complete JSON envelopes and cursor
 * checkpoints. Parse transport frames independently of HTTP chunk boundaries. */
export interface CampusEventFrame {
  event: string;
  cursor?: string;
  data: unknown;
}

const MAX_FRAME_CHARACTERS = 256 * 1024;
const cursorPattern = /^(?:v2-\d+|v3-[A-Za-z0-9_-]{16}-\d+)$/;

export function campusEventCursor(value: string): boolean {
  return value.length <= 100 && cursorPattern.test(value);
}

export async function consumeCampusEventStream(
  body: ReadableStream<Uint8Array>,
  assertCurrent: () => void,
  onFrame: (frame: CampusEventFrame) => void,
  onActivity: () => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '', event = '', cursor: string | undefined;
  let data: string[] = [], frameLength = 0;
  let complete = false;

  function acceptLine(line: string) {
    frameLength += line.length + 1;
    if (frameLength > MAX_FRAME_CHARACTERS) throw new Error('A campus live update exceeded its transport limit.');
    if (line === '') {
      if (data.length) {
        if (!event || !/^[a-z][a-z0-9_.-]{0,127}$/i.test(event)) throw new Error('The campus live update type is invalid.');
        const payload: unknown = JSON.parse(data.join('\n'));
        assertCurrent();
        onFrame({ event, cursor, data: payload });
      }
      event = ''; cursor = undefined; data = []; frameLength = 0;
      return;
    }
    if (line.startsWith(':')) return;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    const raw = separator < 0 ? '' : line.slice(separator + 1);
    const value = raw.startsWith(' ') ? raw.slice(1) : raw;
    if (field === 'event') event = value;
    if (field === 'data') data.push(value);
    if (field === 'id') {
      if (!campusEventCursor(value)) throw new Error('The campus live update cursor is invalid.');
      cursor = value;
    }
  }

  function acceptText(text: string, final = false) {
    pending += text;
    let start = 0;
    for (let index = 0; index < pending.length; index++) {
      const char = pending[index];
      if (char !== '\n' && char !== '\r') continue;
      // A CR may be the first half of CRLF split across HTTP chunks.
      if (char === '\r' && index === pending.length - 1 && !final) break;
      acceptLine(pending.slice(start, index));
      if (char === '\r' && pending[index + 1] === '\n') index++;
      start = index + 1;
    }
    pending = pending.slice(start);
    if (pending.length + frameLength > MAX_FRAME_CHARACTERS) throw new Error('A campus live update exceeded its transport limit.');
  }

  try {
    while (true) {
      const chunk = await reader.read();
      assertCurrent();
      if (chunk.done) {
        // An unterminated event belongs to the reconnect replay, not this read.
        acceptText(decoder.decode(), true);
        complete = true;
        break;
      }
      if (chunk.value.byteLength) {
        onActivity();
        acceptText(decoder.decode(chunk.value, { stream: true }));
      }
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
