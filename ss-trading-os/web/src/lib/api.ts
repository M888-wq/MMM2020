export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Thrown when the server cannot be reached at all (offline, laptop off, power cut). */
export class OfflineError extends Error {
  constructor() {
    super("offline");
  }
}

export type Fetch = typeof fetch;

let device: { id: string; label: string } | null = null;
export function setDevice(d: { id: string; label: string }): void {
  device = d;
}

/** CSRF and device headers for requests that do not go through api() (file uploads). */
export function deviceHeaders(): Record<string, string> {
  const h: Record<string, string> = { "x-sstos": "1" };
  if (device) {
    h["x-device-id"] = device.id;
    h["x-device-label"] = device.label;
  }
  return h;
}

/** JSON API call with the CSRF header and this device's id on every request. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}, f: Fetch = fetch): Promise<T> {
  const headers: Record<string, string> = { "x-sstos": "1", accept: "application/json" };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (device) {
    headers["x-device-id"] = device.id;
    headers["x-device-label"] = device.label;
  }
  let res: Response;
  try {
    res = await f(path, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
    });
  } catch {
    throw new OfflineError();
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // The app shell or a proxy page instead of JSON: treat as server unreachable.
    throw new OfflineError();
  }
  if (!res.ok) {
    const j = (json ?? {}) as { error?: string; message?: string };
    throw new ApiError(res.status, j.error ?? "error", j.message ?? `Request failed (${res.status})`);
  }
  return json as T;
}
