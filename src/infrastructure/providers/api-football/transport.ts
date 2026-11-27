/** Minimal HTTP abstraction so the client can be tested and mocked without the network. */
export interface HttpRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>;

export const fetchTransport: HttpTransport = (request) =>
  fetch(request.url, {
    method: 'GET',
    headers: request.headers,
    signal: request.signal,
    // Caching is handled explicitly by ApiFootballClient, never by fetch.
    cache: 'no-store',
  });
