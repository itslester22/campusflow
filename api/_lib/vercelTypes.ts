import type { IncomingHttpHeaders } from 'node:http'

export interface VercelRequest {
  method?: string
  headers: IncomingHttpHeaders
  body?: unknown
}

export interface VercelResponse {
  status(code: number): VercelResponse
  setHeader(name: string, value: string): VercelResponse
  json(body: unknown): void
}
