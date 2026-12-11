/** Structured tool failure carrying a stable code. */
export class ToolError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.code = code
    this.name = 'ToolError'
  }
}
