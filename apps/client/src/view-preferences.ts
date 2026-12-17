export function readViewPreference(key: string): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (stored && typeof stored === 'object') return stored as Record<string, unknown>;
  } catch {
    // Use defaults if the saved preference cannot be read.
  }
  return {};
}

export function saveViewPreference(key: string, value: Record<string, unknown>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The view can still be used when preferences cannot be saved.
  }
}
