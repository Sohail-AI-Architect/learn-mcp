export function logEvent(event: string, fields: Record<string, unknown>) {
  const safe: Record<string, unknown> = { event, ts: new Date().toISOString() };
  for (const [k, v] of Object.entries(fields)) {
    const lk = k.toLowerCase();
    if (["password", "secret", "token", "authorization", "cookie", "access_token", "refresh_token"].some(s => lk.includes(s))) continue;
    safe[k] = v;
  }
  console.log(JSON.stringify(safe));
}

export async function withSpan<T>(name: string, fields: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    const result = await fn();
    logEvent("span.ok", { span: name, durationMs: Date.now() - start, ...fields });
    return result;
  } catch (err) {
    logEvent("span.error", { span: name, durationMs: Date.now() - start, errorType: (err as Error)?.name ?? "Error", ...fields });
    throw err;
  }
}
