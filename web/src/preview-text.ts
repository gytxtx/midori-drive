const MAX_TEXT_BYTES = 1024 * 1024;

export async function readPreviewText(response: Response): Promise<string> {
  if (Number(response.headers.get('content-length')) > MAX_TEXT_BYTES) throw new Error('文件超过 1 MB，请下载后查看');
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_TEXT_BYTES) {
        await reader.cancel();
        throw new Error('文件超过 1 MB，请下载后查看');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

export function csvPreview(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let complete = true;
  const endField = () => {
    if (row.length < 30) row.push(field);
    else complete = false;
    field = '';
  };

  for (let index = 0; index < text.length; index += 1) {
    if (rows.length === 200) return { rows, complete: false };
    const char = text[index];
    if (char === '"' && (quoted || !field)) {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && char === ',') {
      endField();
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endField();
      rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (row.length || field || (text.length > 0 && !/[\r\n]$/.test(text))) {
    endField();
    rows.push(row);
  }
  return { rows, complete };
}
