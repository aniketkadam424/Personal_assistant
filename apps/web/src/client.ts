import { QueryClient } from "@tanstack/react-query";
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30000 } },
});
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/"))
      void cache.invalidateQueries({ queryKey: ["account"] });
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      data.error ?? "Could not reach your workspace.",
      response.status,
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
