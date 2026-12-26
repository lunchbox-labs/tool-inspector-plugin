export function errorText(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const record = error as { message?: unknown; data?: { message?: unknown } };
    if (typeof record.message === "string") {
      return record.message;
    }
    if (typeof record.data?.message === "string") {
      return record.data.message;
    }
    return JSON.stringify(error);
  }
  return String(error);
}
