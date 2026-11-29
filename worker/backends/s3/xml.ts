/**
 * Small, dependency-free XML reader for S3 responses.
 *
 * The Worker bundle must not pull in an XML library just for the handful of
 * S3 documents we parse, so this module implements the subset we need: a
 * well-formed element tree with text and entity decoding, no attributes.
 * DTDs and external entities are rejected outright.
 */

export interface XmlElement {
  name: string;
  children: XmlElement[];
  text: string;
}

export interface S3ListedObject {
  key: string;
  lastModified: string | null;
  etag: string | null;
  size: number;
  storageClass: string | null;
}

export interface S3ListObjectsResult {
  objects: S3ListedObject[];
  commonPrefixes: string[];
  nextContinuationToken: string | null;
  isTruncated: boolean;
  keyCount: number;
}

export interface ParsedS3Error {
  code: string;
  message: string;
  resource: string | null;
  requestId: string | null;
}

export type ParsedCopyObjectResponse = { kind: 'result'; etag: string; lastModified: string } | { kind: 'error'; error: ParsedS3Error };

export interface ParsedCreateMultipartUploadResponse {
  uploadId: string;
}

export type ParsedCompleteMultipartUploadResponse = { kind: 'result'; etag: string } | { kind: 'error'; error: ParsedS3Error };

export class S3XmlError extends Error {
  constructor() {
    super('Invalid S3 XML response');
    this.name = 'S3XmlError';
  }
}

function normalizeName(name: string): string {
  const separator = name.indexOf(':');
  return separator === -1 ? name : name.slice(separator + 1);
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (_entity, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) throw new S3XmlError();
      return String.fromCodePoint(code);
    }
    switch (body.toLowerCase()) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        throw new S3XmlError();
    }
  });
}

/** Parse an XML document into a single root element. */
export function parseXml(xml: string): XmlElement {
  if (!xml.trim()) throw new S3XmlError();
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new S3XmlError();

  let index = 0;
  const length = xml.length;

  function skipMisc(): void {
    while (index < length) {
      if (xml.startsWith('<?', index)) {
        const end = xml.indexOf('?>', index + 2);
        if (end === -1) throw new S3XmlError();
        index = end + 2;
      } else if (xml.startsWith('<!--', index)) {
        const end = xml.indexOf('-->', index + 4);
        if (end === -1) throw new S3XmlError();
        index = end + 3;
      } else if (/\s/.test(xml[index]!)) {
        index += 1;
      } else {
        return;
      }
    }
  }

  function parseElement(): XmlElement {
    skipMisc();
    if (xml[index] !== '<') throw new S3XmlError();
    index += 1;

    const nameStart = index;
    while (index < length && !/[\s/>]/.test(xml[index]!)) index += 1;
    const rawName = xml.slice(nameStart, index);
    if (!rawName) throw new S3XmlError();
    const name = normalizeName(rawName);

    // Skip attributes (we never read them) until the opening tag closes.
    let selfClosing = false;
    while (index < length) {
      const character = xml[index]!;
      if (character === '"' || character === "'") {
        const end = xml.indexOf(character, index + 1);
        if (end === -1) throw new S3XmlError();
        index = end + 1;
        continue;
      }
      if (character === '/' && xml[index + 1] === '>') {
        index += 2;
        selfClosing = true;
        break;
      }
      if (character === '>') {
        index += 1;
        break;
      }
      index += 1;
    }
    if (index > length) throw new S3XmlError();

    const element: XmlElement = { name, children: [], text: '' };
    if (selfClosing) return element;

    let text = '';
    while (index < length) {
      if (xml.startsWith('</', index)) {
        const end = xml.indexOf('>', index + 2);
        if (end === -1) throw new S3XmlError();
        if (normalizeName(xml.slice(index + 2, end).trim()) !== name) throw new S3XmlError();
        index = end + 1;
        element.text = decodeEntities(text);
        return element;
      }
      if (xml.startsWith('<!--', index)) {
        const end = xml.indexOf('-->', index + 4);
        if (end === -1) throw new S3XmlError();
        index = end + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', index)) {
        const end = xml.indexOf(']]>', index + 9);
        if (end === -1) throw new S3XmlError();
        text += xml.slice(index + 9, end);
        index = end + 3;
        continue;
      }
      if (xml.startsWith('<?', index)) {
        const end = xml.indexOf('?>', index + 2);
        if (end === -1) throw new S3XmlError();
        index = end + 2;
        continue;
      }
      if (xml[index] === '<') {
        element.children.push(parseElement());
        continue;
      }
      const nextTag = xml.indexOf('<', index);
      const end = nextTag === -1 ? length : nextTag;
      text += xml.slice(index, end);
      index = end;
    }
    throw new S3XmlError();
  }

  const root = parseElement();
  skipMisc();
  if (index !== length) throw new S3XmlError();
  return root;
}

function childElement(parent: XmlElement, name: string): XmlElement | null {
  return parent.children.find((child) => child.name === name) ?? null;
}

function childElements(parent: XmlElement, name: string): XmlElement[] {
  return parent.children.filter((child) => child.name === name);
}

function elementText(parent: XmlElement, name: string): string | null {
  const child = childElement(parent, name);
  return child === null ? null : child.text.trim();
}

function requiredText(parent: XmlElement, name: string): string {
  const value = elementText(parent, name);
  if (value === null || !value) throw new S3XmlError();
  return value;
}

function nonNegativeInteger(value: string | null, fallback: number): number {
  if (value === null || value === '') return fallback;
  if (!/^\d+$/.test(value)) throw new S3XmlError();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new S3XmlError();
  return parsed;
}

function decodeUrlEncodedField(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new S3XmlError();
  }
}

function parseErrorElement(element: XmlElement): ParsedS3Error {
  return {
    code: requiredText(element, 'Code'),
    message: requiredText(element, 'Message'),
    resource: elementText(element, 'Resource'),
    requestId: elementText(element, 'RequestId'),
  };
}

export function parseListObjectsV2Xml(xml: string): S3ListObjectsResult {
  const root = parseXml(xml);
  if (root.name !== 'ListBucketResult') throw new S3XmlError();

  const encodingType = elementText(root, 'EncodingType');
  if (encodingType !== null && encodingType !== '' && encodingType !== 'url') throw new S3XmlError();
  const decode = encodingType === 'url' ? decodeUrlEncodedField : (value: string) => value;

  const objects = childElements(root, 'Contents').map(
    (item): S3ListedObject => ({
      key: decode(requiredText(item, 'Key')),
      lastModified: elementText(item, 'LastModified'),
      etag: elementText(item, 'ETag'),
      size: nonNegativeInteger(elementText(item, 'Size'), 0),
      storageClass: elementText(item, 'StorageClass'),
    }),
  );

  const commonPrefixes = childElements(root, 'CommonPrefixes').map((item) => decode(requiredText(item, 'Prefix')));

  const isTruncated = elementText(root, 'IsTruncated') ?? 'false';
  if (isTruncated !== 'true' && isTruncated !== 'false') throw new S3XmlError();

  return {
    objects,
    commonPrefixes,
    nextContinuationToken: elementText(root, 'NextContinuationToken'),
    isTruncated: isTruncated === 'true',
    keyCount: nonNegativeInteger(elementText(root, 'KeyCount'), objects.length),
  };
}

export function parseS3ErrorXml(xml: string): ParsedS3Error {
  const root = parseXml(xml);
  if (root.name !== 'Error') throw new S3XmlError();
  return parseErrorElement(root);
}

export function parseCopyObjectResponseXml(xml: string): ParsedCopyObjectResponse {
  const root = parseXml(xml);
  if (root.name === 'Error') return { kind: 'error', error: parseErrorElement(root) };
  if (root.name !== 'CopyObjectResult') throw new S3XmlError();
  return {
    kind: 'result',
    etag: requiredText(root, 'ETag'),
    lastModified: elementText(root, 'LastModified') ?? '',
  };
}

export function parseCreateMultipartUploadResponseXml(xml: string): ParsedCreateMultipartUploadResponse {
  const root = parseXml(xml);
  if (root.name !== 'InitiateMultipartUploadResult') throw new S3XmlError();
  return { uploadId: requiredText(root, 'UploadId') };
}

export function parseCompleteMultipartUploadResponseXml(xml: string): ParsedCompleteMultipartUploadResponse {
  const root = parseXml(xml);
  if (root.name === 'Error') return { kind: 'error', error: parseErrorElement(root) };
  if (root.name !== 'CompleteMultipartUploadResult') throw new S3XmlError();
  return { kind: 'result', etag: requiredText(root, 'ETag') };
}

export function parseDeleteObjectsResponseXml(xml: string): ParsedS3Error[] {
  if (!xml.trim()) return [];
  const root = parseXml(xml);
  if (root.name === 'Error') return [parseErrorElement(root)];
  if (root.name !== 'DeleteResult') throw new S3XmlError();
  return childElements(root, 'Error').map(parseErrorElement);
}

/** Escape text for XML element content. Quotes stay literal so multipart ETags arrive quoted. */
export function escapeXml(value: string): string {
  return value.replace(
    /[&<>]/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
      })[character]!,
  );
}
