const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('orkestra.adminToken');
}

export function setToken(t: string | null): void {
  if (typeof window === 'undefined') return;
  if (t === null) localStorage.removeItem('orkestra.adminToken');
  else localStorage.setItem('orkestra.adminToken', t);
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try { body = await res.json(); } catch { body = await res.text().catch(() => ''); }
    const msg =
      (body && typeof body === 'object' && 'error' in body && (body as { error?: { message?: string } }).error?.message) ||
      `HTTP ${res.status}`;
    throw new Error(String(msg));
  }
  return (await res.json()) as T;
}

export async function api<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json');
  const t = getToken();
  if (t) headers.set('authorization', `Bearer ${t}`);
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  return handle<T>(res);
}
