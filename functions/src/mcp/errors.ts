// What a tool says when it can't do something. The agent sees { code, message }.

export type McpCode = "not_found" | "forbidden" | "conflict_rev" | "label_scope" | "label_required" | "invalid" | "rate_limited" | "server_error"

export class McpError extends Error {
  constructor(public code: McpCode, message: string) { super(message) }
}

/** The one message for anything a token can't see, so hidden notes can't be told from missing ones */
export const hidden = () => new McpError("not_found", "That note doesn't exist, or this token can't see it")
