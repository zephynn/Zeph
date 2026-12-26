// The admin password and the requests that carry it.

const STORAGE_KEY = "admin-password";

// Kept in sessionStorage so a refresh doesn't log you out. It's gone when the
// tab closes, and it's only ever sent as the Authorization header.
let password = sessionStorage.getItem(STORAGE_KEY) ?? "";

export const hasPassword = () => password !== "";

export function setPassword(value: string) {
  password = value;
  if (value) sessionStorage.setItem(STORAGE_KEY, value);
  else sessionStorage.removeItem(STORAGE_KEY);
}

export const authHeaders = (): Record<string, string> => ({ Authorization: `Bearer ${password}` });

export type ApiResult = { ok: true; data: any } | { ok: false; status: number; error: string };

/** GETs, or POSTs when there's a body. Never throws. */
export async function api(path: string, body?: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? authHeaders() : { ...authHeaders(), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data } : { ok: false, status: res.status, error: data.error ?? "Something went wrong." };
  } catch {
    return { ok: false, status: 0, error: "Couldn't reach the server. Check your connection." };
  }
}
