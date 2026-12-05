// Errors look like { error: { code, message, details? } } with a sensible status
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message) }
}

export const notFound = (what = "note") => new ApiError(404, "not_found", `That ${what} doesn't exist, or you can't see it`)
export const forbidden = (message: string) => new ApiError(403, "forbidden", message)
export const conflict = (message: string) => new ApiError(409, "conflict", message)
