export type AiProtocolId = "openai" | "openai-responses" | "gemini" | "anthropic";

export interface ProtocolEndpoint {
  protocol?: string;
  baseUrl: string;
  apiKey?: string;
  model?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const AI_PROTOCOLS: ReadonlyArray<{ id: AiProtocolId; label: string; exampleUrl: string }>;

export function normalizeProtocol(protocol?: string, rawBaseUrl?: string): AiProtocolId;
export function normalizeBaseUrl(rawUrl?: string, protocol?: string): string;
export function appendQueryParam(url: string, key: string, val: string): string;
export function parseLlmJson(text: string): unknown;
export function diagnoseLlmError(status: number, detail?: string, opts?: { isBrowser?: boolean }): string;
export function buildProtocolRequest(
  endpoint: ProtocolEndpoint,
  messages: ChatMessage[],
  opts?: { temperature?: number; maxTokens?: number; isBrowser?: boolean; referer?: string },
): { url: string; headers: Record<string, string>; body: Record<string, unknown>; protocol: AiProtocolId };
export function buildModelsRequest(
  endpoint: ProtocolEndpoint,
  opts?: { isBrowser?: boolean },
): { url: string; headers: Record<string, string>; protocol: AiProtocolId };
export function extractModelIds(json: unknown, protocol: AiProtocolId): string[];
export function extractProtocolContent(json: unknown, protocol: AiProtocolId): string;
export function isReasoningProbeAlive(json: unknown, protocol: AiProtocolId): boolean;
export function readJsonResponse(res: Response): Promise<unknown>;
export function probeProtocolEndpoint(
  endpoint: ProtocolEndpoint,
  opts?: { fetchImpl?: typeof fetch; isBrowser?: boolean; timeoutMs?: number },
): Promise<{ ok: boolean; status: number; latencyMs: number; diagnosis: string }>;
export function fetchProtocolModels(
  endpoint: ProtocolEndpoint,
  opts?: { fetchImpl?: typeof fetch; isBrowser?: boolean; timeoutMs?: number },
): Promise<string[]>;
export function buildDeepReadPrompt(title: string, bodyText: string): string;
export function formatDeepReadResponse(rawContent: string): string;
