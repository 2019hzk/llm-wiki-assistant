import createClient from "openapi-fetch";

import type { components, paths } from "@/api/schema";
import { ApiBusinessError, parseHttpError } from "@/api/sse";

export { ApiBusinessError } from "@/api/sse";
export type { components, paths } from "@/api/schema";

/** Convenience schema aliases derived directly from OpenAPI SSOT (zero manual duplication). */
export type ApiSchemas = components["schemas"];
export type AuthUser = ApiSchemas["AuthUserResponse"];
export type LoginPayload = ApiSchemas["LoginRequest"];
export type LogoutResult = ApiSchemas["LogoutResponse"];
export type VoiceOption = ApiSchemas["VoiceOption"];
export type WelcomeCue = ApiSchemas["WelcomeCue"];
export type WelcomeGuide = ApiSchemas["WelcomeGuideResponse"];
export type CustomBgmResult = ApiSchemas["CustomBgmResponse"];
export type SkyThemeMode = ApiSchemas["SettingsResponse"]["sky_theme"];
export type AsrProviderMode = ApiSchemas["SettingsResponse"]["asr_provider"];
export type RuntimeSettings = ApiSchemas["SettingsResponse"];
export type SettingsUpdatePayload = ApiSchemas["SettingsUpdateRequest"];
export type HealthResponse = ApiSchemas["ReadyStatus"];
export type IngestJob = ApiSchemas["IngestJobResponse"];
export type WikiTreeResponse = ApiSchemas["WikiTreeResponse"];
export type WikiPageDetail = ApiSchemas["WikiPageDetailResponse"];
export type WikiSearchHit = ApiSchemas["WikiSearchHit"];
export type WikiGraphResponse = ApiSchemas["WikiGraphResponse"];
export type GraphNode = ApiSchemas["GraphNode"];
export type GraphLink = ApiSchemas["GraphLink"];
export type CommitSummary = ApiSchemas["CommitSummary"];
export type CommitDiff = ApiSchemas["CommitDiffResponse"];
export type MediaVideoItem = ApiSchemas["VideoItemResponse"];
export type MediaVideoDetail = ApiSchemas["VideoDetailResponse"];
export type WechatCandidateItem = ApiSchemas["WechatCandidateItem"];
export type WechatCandidateListResponse = ApiSchemas["WechatCandidateListResponse"];
export type ImportWechatVideoPayload = ApiSchemas["ImportWechatVideoRequest"];
export type ImportDouyinVideoPayload = ApiSchemas["ImportDouyinVideoRequest"];
export type OpenVideoFolderPayload = ApiSchemas["OpenVideoFolderRequest"];
export type OpenVideoFolderResult = ApiSchemas["OpenVideoFolderResponse"];
export type LintReport = ApiSchemas["LintReportResponse"];
export type LintHistoryItem = ApiSchemas["LintReportHistoryItem"];
export type AskCitation = ApiSchemas["AskCitation"];
export type AskResponse = ApiSchemas["AskResponse"];
export type ConversationSummary = ApiSchemas["ConversationSummary"];
export type ConversationDetail = ApiSchemas["ConversationDetailResponse"];
export type MessageItem = ApiSchemas["MessageItem"];

export const apiClient = createClient<paths>({
  baseUrl: "",
  fetch: (request) => fetch(request, { cache: "no-store" }),
});

interface OpenApiResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

export function unwrapApi<T>(result: OpenApiResult<T>): T {
  if (result.error !== undefined || !result.response.ok) {
    const errObj =
      result.error && typeof result.error === "object"
        ? (result.error as { code?: unknown; message?: unknown; detail?: unknown })
        : {};
    const status = result.response.status;
    const code = typeof errObj.code === "string" && errObj.code ? errObj.code : `HTTP_${status}`;
    const message =
      typeof errObj.message === "string" && errObj.message
        ? errObj.message
        : typeof errObj.detail === "string" && errObj.detail
          ? errObj.detail
          : `请求失败 (HTTP ${status})`;
    throw new ApiBusinessError(status, code, message, errObj.detail ?? {});
  }
  return result.data as T;
}

export async function uploadMultipart<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!response.ok) {
    throw await parseHttpError(response);
  }
  return (await response.json()) as T;
}
