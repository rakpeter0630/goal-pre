import type { HttpRequest, HttpResponse, HttpTransport } from '@/infrastructure/providers/api-football/transport';

export type FakeReply =
  | { readonly status?: number; readonly body: unknown; readonly headers?: Readonly<Record<string, string>> }
  | { readonly throws: unknown }
  | { readonly hang: true }
  | { readonly invalidJson: true };

/** Scripted transport: replies are consumed in order; the last one repeats. */
export class FakeTransport {
  readonly requests: HttpRequest[] = [];
  private readonly replies: FakeReply[];

  constructor(...replies: FakeReply[]) {
    this.replies = replies;
  }

  get urls(): URL[] {
    return this.requests.map((r) => new URL(r.url));
  }

  readonly transport: HttpTransport = async (request) => {
    this.requests.push(request);
    const reply = this.replies.length > 1 ? this.replies.shift() : this.replies[0];
    if (!reply) throw new Error('FakeTransport has no replies configured');

    if ('throws' in reply) throw reply.throws;
    if ('hang' in reply) {
      return new Promise<HttpResponse>((_, reject) => {
        request.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if ('invalidJson' in reply) {
      return { status: 200, headers: headers({}), json: async () => JSON.parse('{not json') as unknown };
    }
    return { status: reply.status ?? 200, headers: headers(reply.headers ?? {}), json: async () => reply.body };
  };
}

function headers(values: Readonly<Record<string, string>>): HttpResponse['headers'] {
  const lower = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name) => lower.get(name.toLowerCase()) ?? null };
}
