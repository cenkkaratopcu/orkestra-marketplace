/**
 * Backend REST + WS client. Extension tarafinda fetch ve WebSocket kullanir.
 */
export class ApiClient {
  constructor(
    private readonly baseUrl: () => string,
    private readonly token: () => string | undefined,
  ) {}

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = {
      'content-type': 'application/json',
      ...extra,
    };
    const t = this.token();
    if (t) h['authorization'] = `Bearer ${t}`;
    return h;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async post<T = any>(path: string, body?: unknown): Promise<T> {
    const init: RequestInit = {
      method: 'POST',
      headers: this.headers(),
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await fetch(`${this.baseUrl()}${path}`, init);
    return await this.handle<T>(res);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async get<T = any>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(`${this.baseUrl()}${path}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    const res = await fetch(url.toString(), { headers: this.headers() });
    return await this.handle<T>(res);
  }

  private async handle<T>(res: Response): Promise<T> {
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = await res.text().catch(() => '');
      }
      const message =
        (body && typeof body === 'object' && 'error' in body && (body as { error: { message?: string } }).error?.message) ||
        `HTTP ${res.status}`;
      throw new Error(String(message));
    }
    return (await res.json()) as T;
  }

  openSessionWs(sessionId: string): WebSocket {
    const base = this.baseUrl().replace(/^http/, 'ws');
    const t = this.token();
    const qs = t ? `?token=${encodeURIComponent(t)}` : '';
    // VS Code's webworker WebSocket doesn't natively support headers; fastify-jwt
    // by default reads the Authorization header. To support browsers, we'll
    // configure the backend to also accept ?token=... query param if needed.
    // Burada kullanilan kosul: Node 20+ WebSocket Authorization headerini kabul eder.
    const url = `${base}/ws/sessions/${sessionId}${qs}`;
    return new WebSocket(url);
  }
}
