import DailyIframe from '@daily-co/daily-js';
import Vapi, { StartCallOptions } from '../vapi';

jest.mock('@daily-co/daily-js', () => ({
  __esModule: true,
  default: { createCallObject: jest.fn() },
}));

describe('Vapi.start request headers', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  let vapi: Vapi;

  function callResponse() {
    return new Response(JSON.stringify({
      id: 'web-call',
      webCallUrl: 'https://example.com/meeting',
    }), { headers: { 'Content-Type': 'application/json' } });
  }

  function headersForRequest(index = 0) {
    return new Headers(fetchMock.mock.calls[index][1]?.headers);
  }

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(callResponse());
    jest.mocked(DailyIframe.createCallObject).mockImplementation(() => ({
      iframe: jest.fn(),
      on: jest.fn(),
      join: jest.fn().mockResolvedValue(undefined),
      destroy: jest.fn(),
      startRemoteParticipantsAudioLevelObserver: jest.fn(),
      updateInputSettings: jest.fn(),
    } as any));
    vapi = new Vapi('public-token');
    vapi.on('error', jest.fn());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('preserves existing five-argument calls and the generated request', async () => {
    const assistantOverrides = { variableValues: { name: 'John' } };
    const workflowOverrides = { variableValues: { name: 'John' } };

    await expect(vapi.start(
      'assistant-id', assistantOverrides, 'squad-id', 'workflow-id', workflowOverrides,
    )).resolves.toMatchObject({ id: 'web-call' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, params] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.vapi.ai/call/web');
    expect(params?.method).toBe('POST');
    expect(JSON.parse(params?.body as string)).toEqual({
      assistantId: 'assistant-id',
      assistantOverrides,
      squadId: 'squad-id',
      workflowId: 'workflow-id',
      workflowOverrides,
    });
    expect([...headersForRequest().entries()]).toEqual([
      ['authorization', 'Bearer public-token'],
      ['content-type', 'application/json'],
    ]);
  });

  it('forwards custom headers while reserving authorization and content type in every case', async () => {
    await vapi.start('assistant-id', undefined, undefined, undefined, undefined, {
      requestHeaders: {
        'X-Consent-Request': 'request-id',
        Authorization: 'override',
        authorization: 'override',
        AUTHORIZATION: 'override',
        aUtHoRiZaTiOn: 'override',
        'Content-Type': 'text/plain',
        'content-type': 'text/plain',
        'CONTENT-TYPE': 'text/plain',
        'cOnTeNt-TyPe': 'text/plain',
      },
    });

    expect([...headersForRequest().entries()]).toEqual([
      ['authorization', 'Bearer public-token'],
      ['content-type', 'application/json'],
      ['x-consent-request', 'request-id'],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
      assistantId: 'assistant-id',
    });
  });

  it.each<Record<string, string>>([
    {},
    { Authorization: 'ignored', 'Content-Type': 'ignored' },
  ])('preserves redirect behavior when no custom headers remain: %j', async (requestHeaders) => {
    await expect(vapi.start('assistant-id', undefined, undefined, undefined, undefined, {
      requestHeaders,
    })).resolves.toMatchObject({ id: 'web-call' });

    const [url, params] = fetchMock.mock.calls[0];
    expect(new Request(url, params).redirect).toBe('follow');
    expect([...headersForRequest().entries()]).toEqual([
      ['authorization', 'Bearer public-token'],
      ['content-type', 'application/json'],
    ]);
  });

  it('rejects redirects for custom headers without retrying or retaining the policy', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Redirect rejected'));

    await expect(vapi.start('first', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'first' },
    })).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [firstUrl, firstParams] = fetchMock.mock.calls[0];
    expect(new Request(firstUrl, firstParams).redirect).toBe('error');
    expect(DailyIframe.createCallObject).not.toHaveBeenCalled();
    await expect(vapi.start('second')).resolves.toMatchObject({ id: 'web-call' });
    const [url, params] = fetchMock.mock.calls[1];
    expect(new Request(url, params).redirect).toBe('follow');
    expect(headersForRequest(1).has('X-Consent-Request')).toBe(false);
  });

  it('snapshots headers before progress listeners and asynchronous HTTP authentication', async () => {
    const requestHeaders = { 'X-Consent-Request': 'original' };
    const options: StartCallOptions = { requestHeaders };
    vapi.on('call-start-progress', () => {
      requestHeaders['X-Consent-Request'] = 'listener-mutation';
    });

    const result = vapi.start('assistant-id', undefined, undefined, undefined, undefined, options);
    requestHeaders['X-Consent-Request'] = 'caller-mutation';
    options.requestHeaders = { 'X-Consent-Request': 'replacement' };

    await result;
    expect(headersForRequest().get('X-Consent-Request')).toBe('original');
  });

  it('isolates overlapping requests across instances with out-of-order responses', async () => {
    const pending: Array<(response: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const otherVapi = new Vapi('public-token');
    otherVapi.on('error', jest.fn());

    const first = vapi.start('first', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'first' },
    });
    const second = otherVapi.start('second', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'second' },
    });
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersForRequest(0).get('X-Consent-Request')).toBe('first');
    expect(headersForRequest(1).get('X-Consent-Request')).toBe('second');
    pending[1](callResponse());
    await second;
    pending[0](callResponse());
    await first;

    await otherVapi.start('ignored', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'ignored' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    otherVapi.stop();
    fetchMock.mockResolvedValue(callResponse());
    await otherVapi.start('third');
    expect(headersForRequest(2).has('X-Consent-Request')).toBe(false);
  });

  it('does not let an already-started invocation replace pending request headers', async () => {
    const first = vapi.start('first', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'first' },
    });
    await expect(vapi.start('ignored', undefined, undefined, undefined, undefined, {
      requestHeaders: { 'X-Consent-Request': 'ignored' },
    })).resolves.toBeNull();

    await first;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(headersForRequest().get('X-Consent-Request')).toBe('first');
  });

  it.each(['http-error', 'network-error', 'abort'])(
    'does not retain headers after %s',
    async (failure) => {
      if (failure === 'http-error') {
        fetchMock.mockResolvedValueOnce(new Response('{}', { status: 403 }));
      } else {
        fetchMock.mockRejectedValueOnce(failure === 'abort'
          ? new DOMException('The operation was aborted.', 'AbortError')
          : new Error('Network error'));
      }
      const result = vapi.start('first', undefined, undefined, undefined, undefined, {
        requestHeaders: { 'X-Consent-Request': 'first' },
      });
      if (failure === 'abort') vapi.stop();

      await expect(result).resolves.toBeNull();
      await expect(vapi.start('second')).resolves.toMatchObject({ id: 'web-call' });

      expect(headersForRequest(0).get('X-Consent-Request')).toBe('first');
      expect(headersForRequest(1).has('X-Consent-Request')).toBe(false);
      expect(headersForRequest(1).get('Authorization')).toBe('Bearer public-token');
    },
  );
});
