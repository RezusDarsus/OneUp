// Lightweight, zero-dependency Prometheus exposition metrics for HTTP requests.

interface RouteCounter {
  count: number;
  durationSumMs: number;
  errors: number;
}

const counters = new Map<string, RouteCounter>();
const startedAtMs = Date.now();

export function recordHttpMetric(method: string, route: string, statusCode: number, durationMs: number): void {
  const statusClass = `${Math.floor(statusCode / 100)}xx`;
  const key = `${method}|${route}|${statusClass}`;
  const entry = counters.get(key) ?? { count: 0, durationSumMs: 0, errors: 0 };
  entry.count++;
  entry.durationSumMs += Math.max(0, durationMs);
  if (statusCode >= 500) entry.errors++;
  counters.set(key, entry);
}

export function renderPrometheusMetrics(): string {
  const lines: string[] = [
    '# HELP oneup_process_uptime_seconds Process uptime in seconds.',
    '# TYPE oneup_process_uptime_seconds gauge',
    `oneup_process_uptime_seconds ${((Date.now() - startedAtMs) / 1000).toFixed(2)}`,
    '# HELP oneup_http_requests_total Total HTTP requests handled.',
    '# TYPE oneup_http_requests_total counter',
  ];
  for (const [key, entry] of counters.entries()) {
    const [method, route, status] = key.split('|');
    const safeRoute = (route ?? 'unknown').replace(/"/g, '\\"');
    lines.push(`oneup_http_requests_total{method="${method}",route="${safeRoute}",status="${status}"} ${entry.count}`);
  }
  lines.push(
    '# HELP oneup_http_request_duration_ms_sum Cumulative HTTP request duration in milliseconds.',
    '# TYPE oneup_http_request_duration_ms_sum counter',
  );
  for (const [key, entry] of counters.entries()) {
    const [method, route, status] = key.split('|');
    const safeRoute = (route ?? 'unknown').replace(/"/g, '\\"');
    lines.push(`oneup_http_request_duration_ms_sum{method="${method}",route="${safeRoute}",status="${status}"} ${entry.durationSumMs.toFixed(2)}`);
  }
  return `${lines.join('\n')}\n`;
}
