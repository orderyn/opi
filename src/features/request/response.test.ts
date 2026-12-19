import { describe, expect, it } from 'vitest'
import type { HttpResponse } from '#/lib/tauri'
import {
  decodeBody,
  formatBytes,
  headerValue,
  prettyJson,
  readProblem,
  statusText,
  statusTone,
  suggestedFileName,
} from './response'

const response = (patch: Partial<HttpResponse> = {}): HttpResponse => ({
  status: 200,
  headers: [],
  body: '',
  bodyIsBase64: false,
  durationMs: 5,
  sizeBytes: 0,
  ...patch,
})

describe('prettyJson', () => {
  it('indents objects and arrays', () => {
    expect(prettyJson('{"a":1,"b":[1,2],"c":{"d":null}}')).toBe(
      '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ],\n  "c": {\n    "d": null\n  }\n}',
    )
  })

  it('keeps empty objects and arrays on one line', () => {
    expect(prettyJson('{"a":{},"b":[ ],"c":{ }}')).toBe(
      '{\n  "a": {},\n  "b": [],\n  "c": {}\n}',
    )
  })

  it('leaves numbers exactly as the server wrote them', () => {
    expect(prettyJson('{"id":9007199254740993,"x":1.10,"e":1E5}')).toBe(
      '{\n  "id": 9007199254740993,\n  "x": 1.10,\n  "e": 1E5\n}',
    )
  })

  it('does not touch braces, commas or escaped quotes inside strings', () => {
    const text = '{"s":"a,{b}\\"c\\\\","t":"x"}'
    expect(prettyJson(text)).toBe('{\n  "s": "a,{b}\\"c\\\\",\n  "t": "x"\n}')
  })

  it('keeps key order, even for integer-like keys', () => {
    expect(prettyJson('{"2":"b","1":"a"}')).toBe(
      '{\n  "2": "b",\n  "1": "a"\n}',
    )
  })

  it('reformats text that is already pretty, and handles scalars', () => {
    expect(prettyJson('{\n   "a" :   1\n}')).toBe('{\n  "a": 1\n}')
    expect(prettyJson('"text"')).toBe('"text"')
    expect(prettyJson(' 42 ')).toBe('42')
  })

  it('throws on invalid JSON', () => {
    expect(() => prettyJson('{"a":')).toThrow()
    expect(() => prettyJson('<html>')).toThrow()
  })
})

describe('decodeBody', () => {
  it('pretty-prints JSON by content type, including problem+json', () => {
    const json = decodeBody(
      response({
        headers: [['Content-Type', 'application/problem+json']],
        body: '{"a":1}',
      }),
    )
    expect(json).toEqual({ kind: 'json', text: '{\n  "a": 1\n}' })
  })

  it('treats a JSON-looking body with no content type as JSON', () => {
    expect(decodeBody(response({ body: '[1]' })).kind).toBe('json')
  })

  it('shows invalid JSON, and other text, as it came', () => {
    expect(
      decodeBody(
        response({
          headers: [['content-type', 'application/json']],
          body: '{oops',
        }),
      ),
    ).toEqual({ kind: 'text', text: '{oops' })
    expect(
      decodeBody(
        response({ headers: [['content-type', 'text/plain']], body: 'hello' }),
      ),
    ).toEqual({ kind: 'text', text: 'hello' })
    expect(decodeBody(response({ body: '' }))).toEqual({
      kind: 'text',
      text: '',
    })
  })

  it('says binary for a base64 body', () => {
    expect(decodeBody(response({ bodyIsBase64: true, body: 'AAEC' }))).toEqual({
      kind: 'binary',
    })
  })
})

describe('readProblem', () => {
  const body = (value: unknown) =>
    decodeBody(
      response({
        headers: [['content-type', 'application/problem+json']],
        body: JSON.stringify(value),
      }),
    )

  it('reads a problem with its validation errors', () => {
    expect(
      readProblem(
        body({
          status: 400,
          title: 'Validation Failed',
          code: 'core.validation_failed',
          errors: { rawPassword: 'size must be between 6 and 30' },
          requestId: 'r1',
        }),
      ),
    ).toEqual({
      status: 400,
      type: undefined,
      title: 'Validation Failed',
      detail: undefined,
      code: 'core.validation_failed',
      errors: [['rawPassword', 'size must be between 6 and 30']],
      requestId: 'r1',
    })
  })

  it('reads a plain RFC 9457 answer without a code', () => {
    expect(
      readProblem(
        body({
          type: 'https://example.com/probs/out-of-credit',
          title: 'You do not have enough credit.',
          status: 403,
          detail: 'Your balance is 30.',
          traceId: 't-9',
        }),
      ),
    ).toMatchObject({
      status: 403,
      type: 'https://example.com/probs/out-of-credit',
      detail: 'Your balance is 30.',
      code: undefined,
      requestId: 't-9',
    })
  })

  it('reads errors given as a list', () => {
    const problem = readProblem(
      body({
        status: 422,
        title: 'Invalid',
        errors: [{ field: 'email', message: 'must be an address' }, 'plain'],
      }),
    )
    expect(problem?.errors).toEqual([
      ['email', 'must be an address'],
      ['#2', 'plain'],
    ])
  })

  it('needs a numeric status and something to say', () => {
    expect(readProblem(body({ code: 'x' }))).toBeNull()
    expect(readProblem(body({ status: 500 }))).toBeNull()
    expect(readProblem(body({ status: '500', title: 'x' }))).toBeNull()
    expect(readProblem(body([1]))).toBeNull()
    expect(
      readProblem({ kind: 'text', text: '{"code":"x","status":1}' }),
    ).toBeNull()
  })
})

describe('small helpers', () => {
  it('finds a header in any case', () => {
    expect(headerValue([['Content-Type', 'a']], 'content-type')).toBe('a')
    expect(headerValue([], 'x')).toBeUndefined()
  })

  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('picks a colour per status class', () => {
    expect([200, 204, 302, 404, 401, 500, 503].map(statusTone)).toEqual([
      'success',
      'success',
      'info',
      'warning',
      'warning',
      'danger',
      'danger',
    ])
  })

  it('names common statuses and leaves unknown ones blank', () => {
    expect(statusText(404)).toBe('Not Found')
    expect(statusText(299)).toBe('')
  })

  it('suggests a file name from the header, then the URL, then a default', () => {
    expect(
      suggestedFileName(
        response({
          headers: [
            ['content-disposition', 'attachment; filename="report 1.pdf"'],
          ],
        }),
        'https://a.test/x',
      ),
    ).toBe('report 1.pdf')
    expect(
      suggestedFileName(response(), 'https://a.test/api/files/logo.png?v=1'),
    ).toBe('logo.png')
    expect(suggestedFileName(response(), 'https://a.test/')).toBe(
      'response.bin',
    )
    expect(suggestedFileName(response(), 'nonsense')).toBe('response.bin')
  })
})
