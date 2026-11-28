import { describe, expect, it } from 'vitest';
import {
  S3XmlError,
  escapeXml,
  parseCompleteMultipartUploadResponseXml,
  parseCopyObjectResponseXml,
  parseCreateMultipartUploadResponseXml,
  parseDeleteObjectsResponseXml,
  parseListObjectsV2Xml,
  parseS3ErrorXml,
  parseXml,
} from '../../../../../worker/backends/s3/xml';

describe('parseXml', () => {
  it('parses nested elements, attributes and namespace-prefixed names', () => {
    const root = parseXml(
      '<?xml version="1.0"?><Root a="1" b=\'>\'><Child>value</Child><Empty/></Root>',
    );
    expect(root.name).toBe('Root');
    expect(root.children.map((child) => child.name)).toEqual(['Child', 'Empty']);
    expect(root.children[0]!.text).toBe('value');
    expect(root.children[1]!.children).toEqual([]);
    expect(parseXml('<s3:ListBucketResult/>').name).toBe('ListBucketResult');
  });

  it('decodes entities, concatenates CDATA with text and does not trim raw text', () => {
    expect(parseXml('<R>&amp;&lt;&gt;&quot;&apos;&#65;&#x42;&#x1F331;</R>').text).toBe('&<>"\'AB🌱');
    // Source note: decodeEntities runs over the whole accumulated text, CDATA included.
    expect(parseXml('<R>a<![CDATA[<b>&amp;]]>c</R>').text).toBe('a<b>&c');
    expect(parseXml('<R>  spaced  </R>').text).toBe('  spaced  ');
  });

  it('ignores comments, processing instructions and whitespace outside the root', () => {
    const root = parseXml('\n<!-- c -->\n<?pi x?><R>ok</R>\n<!-- tail -->\n');
    expect(root.name).toBe('R');
    expect(root.text).toBe('ok');
  });

  it('rejects DTDs, entities and invalid code points', () => {
    for (const xml of [
      '<!DOCTYPE R><R/>',
      '<!doctype R><R/>',
      '<R><!ENTITY x "y"></R>',
      '<R>&nbsp;</R>',
      '<R>&#x110000;</R>',
      '<R>&#1114112;</R>',
    ]) {
      expect(() => parseXml(xml)).toThrow(S3XmlError);
    }
  });

  it('rejects malformed documents', () => {
    for (const xml of [
      '',
      '   ',
      '<R>',
      '<R></S>',
      '<R/>trailing',
      '<R><A></R>',
      '<>x</>',
      '<R a="unterminated></R>',
      '<R><!-- unterminated</R>',
      '<R><![CDATA[unterminated</R>',
    ]) {
      expect(() => parseXml(xml)).toThrow(S3XmlError);
    }
  });
});

describe('parseListObjectsV2Xml', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
      <Name>bucket</Name>
      <IsTruncated>true</IsTruncated>
      <NextContinuationToken>token/1</NextContinuationToken>
      <KeyCount>2</KeyCount>
      <Contents>
        <Key>folder/a.txt</Key>
        <LastModified>2024-01-02T03:04:05.000Z</LastModified>
        <ETag>&quot;abc&quot;</ETag>
        <Size>12</Size>
        <StorageClass>STANDARD</StorageClass>
      </Contents>
      <Contents>
        <Key>folder/b.txt</Key>
        <Size>0</Size>
      </Contents>
      <CommonPrefixes><Prefix>folder/sub/</Prefix></CommonPrefixes>
    </ListBucketResult>`;

  it('parses objects, prefixes and continuation state', () => {
    const result = parseListObjectsV2Xml(xml);
    expect(result.objects).toEqual([
      {
        key: 'folder/a.txt',
        lastModified: '2024-01-02T03:04:05.000Z',
        etag: '"abc"',
        size: 12,
        storageClass: 'STANDARD',
      },
      {
        key: 'folder/b.txt',
        lastModified: null,
        etag: null,
        size: 0,
        storageClass: null,
      },
    ]);
    expect(result.commonPrefixes).toEqual(['folder/sub/']);
    expect(result.nextContinuationToken).toBe('token/1');
    expect(result.isTruncated).toBe(true);
    expect(result.keyCount).toBe(2);
  });

  it('defaults optional state and decodes url encoded keys', () => {
    const minimal = parseListObjectsV2Xml('<ListBucketResult><Contents><Key>k</Key></Contents></ListBucketResult>');
    expect(minimal.isTruncated).toBe(false);
    expect(minimal.nextContinuationToken).toBeNull();
    expect(minimal.keyCount).toBe(1);
    expect(minimal.objects[0]!.size).toBe(0);

    const encoded = parseListObjectsV2Xml(
      `<ListBucketResult>
        <EncodingType>url</EncodingType>
        <Contents><Key>a%20b/%E6%8A%A5.txt</Key></Contents>
        <CommonPrefixes><Prefix>a%20b/</Prefix></CommonPrefixes>
      </ListBucketResult>`,
    );
    expect(encoded.objects[0]!.key).toBe('a b/报.txt');
    expect(encoded.commonPrefixes).toEqual(['a b/']);
  });

  it('rejects unsupported encoding types, invalid sizes, invalid flags and wrong roots', () => {
    expect(() =>
      parseListObjectsV2Xml('<ListBucketResult><EncodingType>base64</EncodingType></ListBucketResult>'),
    ).toThrow(S3XmlError);
    expect(() =>
      parseListObjectsV2Xml('<ListBucketResult><Contents><Key>k</Key><Size>-1</Size></Contents></ListBucketResult>'),
    ).toThrow(S3XmlError);
    expect(() => parseListObjectsV2Xml('<ListBucketResult><IsTruncated>yes</IsTruncated></ListBucketResult>')).toThrow(
      S3XmlError,
    );
    expect(() => parseListObjectsV2Xml('<Other/>')).toThrow(S3XmlError);
  });
});

describe('parseS3ErrorXml', () => {
  const errorXml = `<Error>
    <Code>NoSuchKey</Code>
    <Message>The specified key does not exist.</Message>
    <Resource>/bucket/missing</Resource>
    <RequestId>req-1</RequestId>
  </Error>`;

  it('parses error documents and validates required fields and the root', () => {
    expect(parseS3ErrorXml(errorXml)).toEqual({
      code: 'NoSuchKey',
      message: 'The specified key does not exist.',
      resource: '/bucket/missing',
      requestId: 'req-1',
    });
    expect(() => parseS3ErrorXml('<Error><Code>X</Code></Error>')).toThrow(S3XmlError);
    expect(() => parseS3ErrorXml('<NotAnError><Code>X</Code><Message>m</Message></NotAnError>')).toThrow(
      S3XmlError,
    );
  });
});

describe('copy, multipart and delete responses', () => {
  it('parses copy results and copy errors, defaulting a missing LastModified', () => {
    expect(
      parseCopyObjectResponseXml(
        '<CopyObjectResult><ETag>&quot;etag&quot;</ETag><LastModified>2024-01-01T00:00:00Z</LastModified></CopyObjectResult>',
      ),
    ).toEqual({ kind: 'result', etag: '"etag"', lastModified: '2024-01-01T00:00:00Z' });
    expect(parseCopyObjectResponseXml('<CopyObjectResult><ETag>"e"</ETag></CopyObjectResult>')).toEqual({
      kind: 'result',
      etag: '"e"',
      lastModified: '',
    });
    expect(parseCopyObjectResponseXml('<Error><Code>AccessDenied</Code><Message>no</Message></Error>')).toEqual({
      kind: 'error',
      error: { code: 'AccessDenied', message: 'no', resource: null, requestId: null },
    });
  });

  it('parses multipart upload ids and completion results, rejecting missing identifiers', () => {
    expect(
      parseCreateMultipartUploadResponseXml(
        '<InitiateMultipartUploadResult><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>',
      ),
    ).toEqual({ uploadId: 'upload-1' });
    expect(
      parseCompleteMultipartUploadResponseXml(
        '<CompleteMultipartUploadResult><ETag>"multi-3"</ETag></CompleteMultipartUploadResult>',
      ),
    ).toEqual({ kind: 'result', etag: '"multi-3"' });
    expect(() => parseCreateMultipartUploadResponseXml('<InitiateMultipartUploadResult/>')).toThrow(S3XmlError);
    expect(() => parseCompleteMultipartUploadResponseXml('<CompleteMultipartUploadResult/>')).toThrow(S3XmlError);
  });

  it('parses per-key delete errors, top-level errors and accepts an empty body', () => {
    expect(parseDeleteObjectsResponseXml('  ')).toEqual([]);
    expect(
      parseDeleteObjectsResponseXml(
        `<DeleteResult>
          <Deleted><Key>ok.txt</Key></Deleted>
          <Error><Key>bad.txt</Key><Code>AccessDenied</Code><Message>no</Message></Error>
        </DeleteResult>`,
      ),
    ).toEqual([{ code: 'AccessDenied', message: 'no', resource: null, requestId: null }]);
    expect(parseDeleteObjectsResponseXml('<Error><Code>X</Code><Message>m</Message></Error>')).toHaveLength(1);
  });
});

describe('escapeXml', () => {
  it('escapes markup characters, keeps quotes, unicode and newlines literal', () => {
    expect(escapeXml('a&b<c>d"e\'f')).toBe('a&amp;b&lt;c&gt;d"e\'f');
    expect(escapeXml('报告\n第二行')).toBe('报告\n第二行');
    expect(escapeXml('&amp;')).toBe('&amp;amp;');
  });
});
