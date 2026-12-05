export interface HealthResponse {
  status: 'ok';
  service: 'my-notes';
  protocolVersion: 1;
}

export function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  return data.status === 'ok' && data.service === 'my-notes' && data.protocolVersion === 1;
}
