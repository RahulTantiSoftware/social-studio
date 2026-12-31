export const API_BASE =
  typeof window !== "undefined" &&
  window.location.hostname !== "localhost" &&
  window.location.hostname !== "127.0.0.1"
    ? ""
    : process.env.NEXT_PUBLIC_API_URL !== undefined
    ? process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")
    : "http://localhost:8080";

export interface UserDto {
  id: string;
  username: string;
  role: "ADMIN" | "OPERATOR";
  channelName: string;
  active: boolean;
  subscriptionStatus?: "ACTIVE" | "PENDING" | "INACTIVE" | "WAITLIST" | string;
  subscriptionPlan?: string;
  subscriptionExpiresAt?: string | null;
  subscribed?: boolean;
  contactInfo?: string | null;
  email?: string | null;
  fullName?: string | null;
  avatarUrl?: string | null;
  mobileNumber?: string | null;
  contentNiche?: string | null;
  onboardingCompleted?: boolean;
  dailyVideoLimit?: number;
  maxVideoMinutes?: number;
  elevenLabsCreditsUsed?: number;
  elevenLabsAudioSeconds?: number;
  elevenLabsVoiceId?: string | null;
  elevenLabsModelId?: string | null;
  creditBalance?: number;
  totalCreditsPurchased?: number;
  totalCreditsUsed?: number;
  studioTrainingStatus?: "NOT_STARTED" | "TRAINING" | "READY" | "FAILED" | string;
  studioTrainedAt?: string | null;
  acquisitionSource?: string | null;
  referralCount?: number;
  flowStudioEnabled?: boolean;
  flowModel?: "VEO_3_1_LITE" | "OMNI_1_2_FLASH" | "OMNI_1_1" | "OMNI_1_2" | string;
  flowAudioMode?: "ELEVENLABS_VO" | "NATIVE_LIPSYNC" | string;
  flowGenerationMode?: "IMAGE_TO_VIDEO" | "TEXT_TO_VIDEO" | "INGREDIENTS_TO_VIDEO" | string;
  flowScenesGenerated?: number;
  flowCreditsUsed?: number;
  motionFlowEnabled?: boolean;
  motionFlowModel?: string;
  motionFlowGenerationMode?: string;
  motionFlowMaxClips?: number;
  vidiqLinked?: boolean;
  vidiqKeyHint?: string | null;
  vidiqLinkedAt?: string | null;
  deletedAt?: string | null;
  purgeAt?: string | null;
  createdAt: string;
}

export interface StudioCapacityDto {
  maxUsers: number;
  usedSlots: number;
  spotsRemaining: number;
  waitlistOpen: boolean;
  monthlyPriceInr: number;
  defaultDailyVideos: number;
  metaPixelId?: string;
}

export interface LoginResponse {
  token: string;
  user: UserDto;
}

const TOKEN_KEY = "social_studio_token";
const USER_KEY = "social_studio_user";
const PENDING_COUPON_KEY = "ss_pending_coupon";
const REFERRAL_KEY = "ss_referral_code";
const UTM_SOURCE_KEY = "ss_utm_source";

export interface OrganicAttributionContext {
  coupon: string;
  ref: string;
  utmSource: string;
}

export function readOrganicContext(): OrganicAttributionContext {
  if (typeof window === "undefined") {
    return { coupon: "", ref: "", utmSource: "" };
  }
  return {
    coupon: (localStorage.getItem(PENDING_COUPON_KEY) || "").trim().toUpperCase(),
    ref: (localStorage.getItem(REFERRAL_KEY) || "").trim().replace(/^@+/, "").toLowerCase(),
    utmSource: (localStorage.getItem(UTM_SOURCE_KEY) || "").trim(),
  };
}

export function saveOrganicContext(partial: Partial<OrganicAttributionContext>): OrganicAttributionContext {
  if (typeof window !== "undefined") {
    if (partial.coupon !== undefined) {
      const cleanCoupon = partial.coupon.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
      if (cleanCoupon) localStorage.setItem(PENDING_COUPON_KEY, cleanCoupon);
    }
    if (partial.ref !== undefined) {
      const cleanRef = partial.ref.trim().replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 64);
      if (cleanRef) localStorage.setItem(REFERRAL_KEY, cleanRef);
    }
    if (partial.utmSource !== undefined) {
      const cleanUtm = partial.utmSource.trim().replace(/[\r\n\t|]+/g, " ").slice(0, 80);
      if (cleanUtm) localStorage.setItem(UTM_SOURCE_KEY, cleanUtm);
    }
  }
  return readOrganicContext();
}

export function clearPendingCoupon(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(PENDING_COUPON_KEY);
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function saveAuth(token: string, user: UserDto): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuth(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getSavedUser(): UserDto | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserDto;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      clearAuth();
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const authApi = {
  login: (username: string, password: string) =>
    apiFetch<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  register: (payload: {
    username: string;
    password: string;
    channelName: string;
    contactInfo?: string;
  }) =>
    apiFetch<LoginResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  requestSubscription: (plan: string, contactInfo?: string) =>
    apiFetch<UserDto>("/api/auth/subscription/request", {
      method: "POST",
      body: JSON.stringify({ plan, contactInfo }),
    }),
  updateProfile: (payload: {
    channelName?: string;
    contactInfo?: string;
    currentPassword?: string;
    newPassword?: string;
  }) =>
    apiFetch<UserDto>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  me: () => apiFetch<UserDto>("/api/auth/me"),
  capacity: () => apiFetch<StudioCapacityDto>("/api/auth/capacity"),
  googleStart: (
    opts?:
      | string
      | { channelName?: string; ref?: string; utmSource?: string }
  ) => {
    const params = new URLSearchParams();
    if (typeof opts === "string") {
      if (opts.trim()) params.set("channelName", opts.trim());
    } else if (opts) {
      if (opts.channelName?.trim()) params.set("channelName", opts.channelName.trim());
      if (opts.ref?.trim()) params.set("ref", opts.ref.trim());
      if (opts.utmSource?.trim()) params.set("utmSource", opts.utmSource.trim());
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiFetch<{ authUrl: string }>(`/api/auth/google/start${qs}`);
  },
  completeOnboarding: (payload: {
    channelName: string;
    mobileNumber: string;
    username?: string;
    contentNiche?: string;
  }) =>
    apiFetch<LoginResponse>("/api/auth/onboarding", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getElevenLabsConfig: (userId?: string) =>
    apiFetch<UserElevenLabsConfigDto>(
      userId
        ? `/api/auth/elevenlabs/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/elevenlabs/config"
    ),
  updateElevenLabsConfig: (
    payload: UpdateElevenLabsConfigPayload,
    userId?: string
  ) =>
    apiFetch<UserElevenLabsConfigDto>(
      userId
        ? `/api/auth/elevenlabs/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/elevenlabs/config",
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  refreshElevenLabsVoices: () =>
    apiFetch<UserElevenLabsConfigDto>("/api/auth/elevenlabs/voices/refresh", {
      method: "POST",
    }),
  getFlowConfig: (userId?: string) =>
    apiFetch<UserFlowConfigDto>(
      userId
        ? `/api/auth/flow/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/flow/config"
    ),
  updateFlowConfig: (payload: UpdateUserFlowConfigPayload, userId?: string) =>
    apiFetch<UserFlowConfigDto>(
      userId
        ? `/api/auth/flow/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/flow/config",
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  getVidiqConfig: (userId?: string) =>
    apiFetch<UserVidiqConfigDto>(
      userId
        ? `/api/auth/vidiq/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/vidiq/config"
    ),
  updateVidiqConfig: (
    payload: { apiKey: string; verify?: boolean },
    userId?: string
  ) =>
    apiFetch<UserVidiqConfigDto>(
      userId
        ? `/api/auth/vidiq/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/vidiq/config",
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),
  verifyVidiqConfig: (userId?: string) =>
    apiFetch<UserVidiqConfigDto>(
      userId
        ? `/api/auth/vidiq/verify?userId=${encodeURIComponent(userId)}`
        : "/api/auth/vidiq/verify",
      {
        method: "POST",
      }
    ),
  deleteVidiqConfig: (userId?: string) =>
    apiFetch<UserVidiqConfigDto>(
      userId
        ? `/api/auth/vidiq/config?userId=${encodeURIComponent(userId)}`
        : "/api/auth/vidiq/config",
      {
        method: "DELETE",
      }
    ),
};

export interface UserVidiqConfigDto {
  targetUserId: string | null;
  channelName: string | null;
  username: string | null;
  linked: boolean;
  keyHint: string | null;
  linkedAt: string | null;
  workerOnline: boolean;
  verified?: boolean;
  error?: string | null;
  balanceSummary?: string | null;
  channelsSummary?: string | null;
}

export interface FlowModelOptionDto {
  id: "VEO_3_1_LITE" | "OMNI_1_2_FLASH" | "OMNI_1_1" | "OMNI_1_2" | string;
  label: string;
  flowUiLabel: string;
  creditsPerScene: number;
  badge: string;
  description: string;
}

export interface FlowPricingConfigDto {
  veo31LiteCredits: number;
  omni12FlashCredits?: number;
  omni11Credits: number;
  omni12Credits: number;
  imageCredits: number;
}

export interface UserFlowConfigDto {
  enabled: boolean;
  model: "VEO_3_1_LITE" | "OMNI_1_2_FLASH" | "OMNI_1_1" | "OMNI_1_2" | string;
  modelLabel: string;
  audioMode: "ELEVENLABS_VO" | "NATIVE_LIPSYNC" | string;
  generationMode: "IMAGE_TO_VIDEO" | "TEXT_TO_VIDEO" | "INGREDIENTS_TO_VIDEO" | string;
  downloadQuality?: "720P" | "1080P" | string;
  creditsPerScene: number;
  imageCredits: number;
  flowScenesGenerated: number;
  flowCreditsUsed: number;
  pricing: FlowPricingConfigDto;
  models: FlowModelOptionDto[];
}

export interface UpdateUserFlowConfigPayload {
  model?: "VEO_3_1_LITE" | "OMNI_1_2_FLASH" | "OMNI_1_1" | "OMNI_1_2" | string;
  audioMode?: "ELEVENLABS_VO" | "NATIVE_LIPSYNC" | string;
  generationMode?: "IMAGE_TO_VIDEO" | "TEXT_TO_VIDEO" | "INGREDIENTS_TO_VIDEO" | string;
  downloadQuality?: "720P" | "1080P" | string;
}

export interface TemplateFieldSpecDto {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | string;
  placeholder?: string;
  options?: string[];
  required?: boolean;
  defaultValue?: string;
}

export interface ProductionTemplateDto {
  id: string;
  slug: string;
  studioScope: "MOTION" | "FLOW" | string;
  category: string;
  categoryLabel: string;
  title: string;
  subtitle: string;
  iconName: string;
  previewImageUrl?: string | null;
  aspectRatio: string;
  targetRoute: "ANALYZE" | "VIDEO" | string;
  creditTier: string;
  creditBadge: string;
  estimatedTimeLabel: string;
  badges: string[];
  visualDna: Record<string, string>;
  fields: TemplateFieldSpecDto[];
  qaGates: string[];
  version: number;
  sortOrder: number;
  builtIn: boolean;
  active: boolean;
  usageCount: number;
  isDefault: boolean;
}

export interface TemplateCatalogDto {
  studioScope: "MOTION" | "FLOW";
  defaultTemplateSlug: string | null;
  isCustomDefault: boolean;
  templatePowerOn: boolean;
  flowDownloadQuality: "720P" | "1080P" | string;
  templates: ProductionTemplateDto[];
}

export interface CompiledTemplateResultDto {
  templateSlug: string;
  templateVersion: number;
  studioScope: "MOTION" | "FLOW" | string;
  targetRoute: "ANALYZE" | "VIDEO" | string;
  creditTier: string;
  estimatedTimeNote: string;
  compiledPrompt: string;
  qaGates: string[];
}

export interface AdminFlowPricingResponseDto {
  pricing: FlowPricingConfigDto;
  models: FlowModelOptionDto[];
  imageCredits: number;
}

export type FlowProgressStatus = "done" | "in_progress" | "pending" | "failed";

export interface FlowProgressStepDto {
  id: number;
  key: string;
  title: string;
  status: FlowProgressStatus;
  detail: string;
  doneCount: number;
  totalCount: number;
  progressPct: number;
}

export interface FlowProgressPartStagesDto {
  script: FlowProgressStatus;
  startFrame: FlowProgressStatus;
  flowVideo: FlowProgressStatus;
  audio: FlowProgressStatus;
  qa: FlowProgressStatus;
}

export interface FlowProgressPartDto {
  partKey: string;
  sceneNumber: number;
  partNumber: number;
  label: string;
  timeRange: string;
  type: string;
  speakerKind: "NARRATOR" | "DIALOGUE";
  speakerName: string;
  tag?: string;
  spokenHindi: string;
  status: FlowProgressStatus;
  activeStage?: string;
  shotType?: "AR" | "BR" | "MG" | string;
  cameraAngle?: string;
  cameraMove?: string;
  eyeline?: string;
  continuityMethod?: string;
  flowDurationSec?: number | null;
  narratorDurationSec?: number | null;
  creditsUsed?: number;
  qaPassed?: boolean;
  nativeDialoguePreserved?: boolean;
  startFrameRelPath?: string;
  startFrameMtimeMs?: number | null;
  startFrameDriveFileId?: string | null;
  stages: FlowProgressPartStagesDto;
}

export interface FlowProgressSceneDto {
  sceneKey: string;
  sceneNumber: number;
  title: string;
  status: FlowProgressStatus;
  doneParts: number;
  totalParts: number;
  progressPct: number;
  qaPassed?: boolean;
  qaStartsRelPath?: string;
  qaStartsDriveFileId?: string | null;
  startFramesReady?: number;
  previewOutput?: string | null;
  parts: FlowProgressPartDto[];
}

export interface FlowProgressCharacterDto {
  id: string;
  nameHi: string;
  nameEn: string;
  role: string;
  faceHairLock?: string;
  wardrobeLock: string;
  voiceProfile: string;
  voiceTimbreLock?: string;
  forbiddenDrift?: string[];
  refPath: string;
  imageRelPath?: string;
  imageMtimeMs?: number | null;
  driveFileId?: string | null;
  status: FlowProgressStatus;
  qaPassed: boolean;
}

export interface FlowProgressEnvironmentDto {
  id: string;
  nameHi: string;
  nameEn: string;
  description: string;
  refPath: string;
  imageRelPath?: string;
  imageMtimeMs?: number | null;
  driveFileId?: string | null;
  status: FlowProgressStatus;
  qaPassed: boolean;
}

export interface FlowProgressQaSheetDto {
  id: string;
  title: string;
  relPath: string;
  mtimeMs?: number | null;
  driveFileId?: string | null;
  kind: "cinema_3d_qa" | "characters_env" | "scene_starts" | "scene_videos" | "other" | string;
}

export interface FlowProgressThumbnailDto {
  id: string;
  title: string;
  fileName: string;
  relPath: string;
  mtimeMs?: number | null;
  sizeBytes?: number | null;
  driveFileId?: string | null;
  imageModel?: string;
  resolution?: string;
  titleOnThumbnail?: string;
  youtubeVideoId?: string;
  qaPassed?: boolean;
  isPrimary?: boolean;
}

export interface FlowProgressLinkedShortDto {
  id: string;
  title: string;
  fileName: string;
  relPath: string;
  projectRelDir?: string;
  shortSubDir?: string;
  aspectRatio?: string;
  linkMode?: "linked" | "standalone";
  engine?: string;
  overallPct?: number;
  status: "done" | "script_ready" | "in_progress" | "pending";
  sizeBytes?: number | null;
  mtimeMs?: number | null;
  driveFileId?: string | null;
  driveFolderUrl?: string | null;
  posterRelPath?: string;
  posterMtimeMs?: number | null;
  posterDriveFileId?: string | null;
  linkedLongTitle?: string;
  linkedLongSlug?: string;
  linkedLongYoutubeId?: string;
  sourceWindow?: string;
  hookText?: string;
}

export interface FlowDriveSyncStatusDto {
  videoFolderName?: string | null;
  videoFolderUrl?: string | null;
  syncedCount: number;
  totalCount: number;
  syncing: boolean;
  lastSyncedAt?: string | null;
  error?: string | null;
}

export interface FlowProgressVideoOptionDto {
  projectRelDir: string;
  storySlug: string;
  titleHi: string;
  titleEn?: string;
  videoKind?: "LONG" | "SHORT";
  linkMode?: "linked" | "standalone" | null;
  linkedLongSlug?: string;
  linkedLongTitle?: string;
  engine?: string;
  status: string;
  stage?: string;
  format?: string;
  completedParts: number;
  totalPartsPlanned: number;
  overallPct: number;
  updatedAt: string;
  hasThumbnail?: boolean;
  linkedShortsCount?: number;
  driveFolderUrl?: string | null;
  isLatest?: boolean;
  isCurrent?: boolean;
}

export interface FlowProgressSnapshotDto {
  studioScope?: StudioScope;
  conversationId: string;
  baseConversationId: string;
  projectRelDir?: string;
  storySlug: string;
  titleHi: string;
  titleEn?: string;
  videoKind?: "LONG" | "SHORT";
  linkMode?: "linked" | "standalone" | null;
  linkedLongSlug?: string;
  linkedLongTitle?: string;
  engine?: string;
  format: string;
  model: string;
  status: string;
  stage?: string;
  flowProjectUrl?: string | null;
  creditsPerPart: number;
  totalCreditsUsed: number;
  remainingCredits?: number | null;
  totalScenesPlanned: number;
  totalPartsPlanned: number;
  completedParts: number;
  activeParts: number;
  startFramesDone?: number;
  overallPct: number;
  isTurnRunning: boolean;
  updatedAt: string;
  characters: FlowProgressCharacterDto[];
  environments: FlowProgressEnvironmentDto[];
  qaSheets?: FlowProgressQaSheetDto[];
  thumbnails?: FlowProgressThumbnailDto[];
  primaryThumbnail?: FlowProgressThumbnailDto | null;
  linkedShorts?: FlowProgressLinkedShortDto[];
  linkedShortsCount?: number;
  standaloneShorts?: FlowProgressLinkedShortDto[];
  standaloneShortsCount?: number;
  linkedShortsScriptRelPath?: string | null;
  linkedLongYoutubeId?: string;
  assetCount?: number;
  steps: FlowProgressStepDto[];
  scenes: FlowProgressSceneDto[];
  finalPreviewOutput?: string | null;
  finalPreviewQa?: Record<string, unknown> | null;
  driveSync?: FlowDriveSyncStatusDto | null;
  isLatestVideo?: boolean;
  availableVideos?: FlowProgressVideoOptionDto[];
}

export interface ElevenLabsVoiceConfigDto {
  voiceId: string;
  modelId: string;
  stability: number;
  similarityBoost: number;
  style: number;
  useSpeakerBoost: boolean;
  outputFormat: string;
  voiceEnergy?: string;
}

export interface ElevenLabsVoiceDto {
  voiceId: string;
  name: string;
  category: string;
  accent: string;
  gender: string;
  description: string;
  previewUrl: string;
}

export interface UserElevenLabsConfigDto {
  targetUserId?: string;
  effective: ElevenLabsVoiceConfigDto;
  flowEffective?: ElevenLabsVoiceConfigDto;
  studioDefault: ElevenLabsVoiceConfigDto;
  userOverride: Partial<ElevenLabsVoiceConfigDto>;
  hasUserOverride: boolean;
  flowUserOverride?: Partial<ElevenLabsVoiceConfigDto>;
  hasFlowUserOverride?: boolean;
  voices: ElevenLabsVoiceDto[];
  voicesFetchedAt?: string | null;
  workerOnline: boolean;
}

export interface AdminElevenLabsConfigDto {
  studioDefault: ElevenLabsVoiceConfigDto;
  hasCustomApiKey: boolean;
  apiKeyHint: string;
  updatedAt?: string | null;
  voices: ElevenLabsVoiceDto[];
  voicesFetchedAt?: string | null;
  workerOnline: boolean;
  syncedToWorker?: boolean;
}

export interface UpdateElevenLabsConfigPayload {
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
  useSpeakerBoost?: boolean;
  outputFormat?: string;
  voiceEnergy?: string;
  resetToDefault?: boolean;
  scope?: "MOTION" | "FLOW" | "BOTH";
  applyToBoth?: boolean;
}

export interface UpdateAdminElevenLabsConfigPayload {
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
  useSpeakerBoost?: boolean;
  outputFormat?: string;
  voiceEnergy?: string;
  apiKey?: string;
  clearCustomApiKey?: boolean;
}

export interface PaymentConfigDto {
  enabled: boolean;
  testMode: boolean;
  keyId: string;
  amountInr: number;
  amountPaise: number;
  currency: string;
  planId: string;
  planName: string;
  spotsRemaining: number;
  waitlistOpen: boolean;
}

export interface RazorpayOrderDto {
  orderId: string;
  keyId: string;
  testMode: boolean;
  amountPaise: number;
  amountInr: number;
  currency: string;
  name: string;
  description: string;
  prefillName: string;
  prefillEmail: string;
  prefillContact: string;
}

export const paymentsApi = {
  config: () => apiFetch<PaymentConfigDto>("/api/payments/config"),
  createOrder: () =>
    apiFetch<RazorpayOrderDto>("/api/payments/razorpay/order", {
      method: "POST",
    }),
  verifyPayment: (payload: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) =>
    apiFetch<{ verified: boolean; paymentId: string; testMode: boolean; user: UserDto }>(
      "/api/payments/razorpay/verify",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
};

export interface DiscoveredConversation {
  id: string;
  title: string;
  updatedAt: string;
}

export interface ConnectorStatusDto {
  online: boolean;
  pcName: string;
  lastSeenAt: string | null;
  availableConversations: DiscoveredConversation[];
}

export interface RenderRuntimeDto {
  gpuOnline: boolean;
  gpuTier: "L4" | "T4" | "A100" | "GPU" | "CPU";
  gpuName: string;
  vramTotalGb: number;
  activeWorkers?: number;
  renderProfile: "AUTO" | "TURBO" | "QUALITY";
  activeMode: string;
  speedMultiplier: number;
  queueDepth: number;
  state: "IDLE" | "RENDERING" | "CPU_ONLY";
  updatedAtEpochMs: number;
}

export interface ConversationDto {
  id: string;
  userId: string;
  username: string;
  agyConversationId: string;
  title: string;
  watchedVideoDir: string | null;
  runState: "IDLE" | "RUNNING";
  executionMode?: "LOCAL" | "REMOTE";
  model?: string | null;
  chatType?: "VIDEO" | "ANALYZE" | "PROMPT_ENGINEER" | "FLOW_PROMPT" | "FLOW_ANALYZE" | "FLOW_VIDEO";
  lastSyncedOffset: number;
  linkedAt: string;
  liveStatus?: string | null;
  liveText?: string | null;
  liveStartedAt?: number | null;
}

export interface ChatMessageDto {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  mediaAssetId: string | null;
  createdAt: string;
}

export interface ChatMessagePageDto {
  messages: ChatMessageDto[];
  hasMore: boolean;
  nextBeforeCreatedAt: string | null;
  nextBeforeId: string | null;
  totalCount: number;
}

export const adminUsersApi = {
  list: () => apiFetch<UserDto[]>("/api/admin/users"),
  create: (payload: {
    username: string;
    password: string;
    channelName: string;
    role?: "ADMIN" | "OPERATOR";
  }) =>
    apiFetch<UserDto>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  update: (
    id: string,
    payload: {
      channelName?: string;
      email?: string;
      active?: boolean;
      newPassword?: string;
      subscriptionStatus?: "ACTIVE" | "PENDING" | "INACTIVE" | "WAITLIST";
      subscriptionPlan?: string;
      subscriptionDays?: number;
      dailyVideoLimit?: number;
      maxVideoMinutes?: number;
      resetElevenLabsCredits?: boolean;
      flowStudioEnabled?: boolean;
      motionFlowEnabled?: boolean;
      motionFlowModel?: string;
      motionFlowGenerationMode?: string;
      motionFlowMaxClips?: number;
    }
  ) =>
    apiFetch<UserDto>(`/api/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  remove: (id: string, permanent = false) =>
    apiFetch<void>(`/api/admin/users/${id}${permanent ? "?permanent=true" : ""}`, {
      method: "DELETE",
    }),
  restore: (id: string) =>
    apiFetch<UserDto>(`/api/admin/users/${id}/restore`, {
      method: "POST",
    }),
  trainStudio: (id: string) =>
    apiFetch<{ status: string; conversationId: string; folderName: string }>(
      `/api/admin/users/${id}/train-studio`,
      { method: "POST" }
    ),
  trainFlowStudio: (id: string, upgradeRules = false) =>
    apiFetch<{ status: string; conversationId: string; folderName: string; upgradeRules: boolean }>(
      `/api/admin/users/${id}/train-flow-studio${upgradeRules ? "?upgradeRules=true" : ""}`,
      { method: "POST" }
    ),
  transferFlowStudio: (payload: {
    sourceUserId: string;
    targetUserId: string;
    moveSocialAccounts?: boolean;
    disableFlowOnSource?: boolean;
    sourceWorkspaceFolder?: string;
    targetWorkspaceFolder?: string;
    clearTargetExistingFlow?: boolean;
  }) =>
    apiFetch<Record<string, unknown>>("/api/admin/users/transfer-flow-studio", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export const connectorApi = {
  status: () => apiFetch<ConnectorStatusDto>("/api/connector/status"),
  renderRuntime: () => apiFetch<RenderRuntimeDto>("/api/connector/render-runtime"),
};

export type StudioScope = "MOTION" | "FLOW";

export interface MediaAssetDto {
  id: string;
  userId: string;
  conversationId: string | null;
  studioScope?: StudioScope;
  fileName: string;
  displayTitle?: string | null;
  storageProvider?: string | null;
  durationSec: number | null;
  fileSizeBytes: number | null;
  fps?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  resolution: string | null;
  aspectRatio: string | null;
  syncStatus: "PENDING" | "UPLOADING" | "READY" | "FAILED";
  videoUrl: string | null;
  thumbUrl: string | null;
  driveUrl?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface StorageStatusDto {
  provider: string;
  studioScope?: StudioScope;
  folderName?: string;
  sharedDrive?: boolean;
  configured: boolean;
  reachable: boolean;
  bucket: string;
  error: string;
  totalBytes?: number;
  usedBytes?: number;
  remainingBytes?: number;
  usedInDriveBytes?: number;
  usedInTrashBytes?: number;
}

export interface CleanDriveResultDto {
  deletedVideos: number;
  deletedDriveFiles: number;
  freedBytes: number;
  remainingVideos: number;
  storage: StorageStatusDto;
}

export type SocialPlatform = "YOUTUBE" | "INSTAGRAM" | "FACEBOOK" | "GOOGLE_DRIVE";

export interface SocialProviderDto {
  platform: SocialPlatform;
  configured: boolean;
  callbackUri: string;
}

export interface SocialAccountDto {
  id: string;
  userId: string;
  platform: SocialPlatform;
  studioScope?: StudioScope;
  platformAccountId: string;
  accountName: string;
  status: "CONNECTED" | "EXPIRED";
  tokenExpiresAt: string | null;
}

export interface PendingOAuthCandidate {
  id: string;
  name: string;
  subtitle: string;
}

export interface PendingOAuthSelectionDto {
  pickId: string;
  platform: SocialPlatform;
  studioScope?: StudioScope;
  candidates: PendingOAuthCandidate[];
}

export interface MetaRecentPostDto {
  id: string;
  message?: string;
  createdTime?: string;
  permalinkUrl?: string;
  likesCount?: number;
  commentsCount?: number;
}

export interface MetaAccountSummaryDto {
  accountId: string;
  platform: SocialPlatform;
  accountName: string;
  fetchedAt?: string;
  name?: string;
  username?: string;
  category?: string;
  followersCount?: number;
  fanCount?: number;
  mediaCount?: number;
  recentPostsCount?: number;
  totalLikes?: number;
  totalComments?: number;
  recentPosts?: MetaRecentPostDto[];
  warning?: string;
}

export const socialApi = {
  providers: () => apiFetch<SocialProviderDto[]>("/api/social/providers"),
  accounts: (scope?: StudioScope, userId?: string) => {
    const qs = new URLSearchParams();
    if (scope) qs.set("scope", scope);
    if (userId) qs.set("userId", userId);
    const query = qs.toString();
    return apiFetch<SocialAccountDto[]>(
      query ? `/api/social/accounts?${query}` : "/api/social/accounts"
    );
  },
  metaSummary: (id: string) =>
    apiFetch<MetaAccountSummaryDto>(`/api/social/accounts/${id}/meta-summary`),
  startOAuth: (
    platform: SocialPlatform,
    scope: StudioScope = "MOTION",
    userId?: string
  ) =>
    apiFetch<{ authUrl: string; studioScope?: StudioScope }>(
      `/api/oauth/${platform.toLowerCase()}/start?scope=${encodeURIComponent(scope)}${
        userId ? `&userId=${encodeURIComponent(userId)}` : ""
      }`
    ),
  getPendingSelection: (pickId: string) =>
    apiFetch<PendingOAuthSelectionDto>(`/api/social/oauth/pending/${pickId}`),
  selectPendingCandidate: (pickId: string, candidateId: string) =>
    apiFetch<SocialAccountDto>(`/api/social/oauth/pending/${pickId}/select`, {
      method: "POST",
      body: JSON.stringify({ candidateId }),
    }),
  connectManual: (payload: {
    platform: SocialPlatform;
    platformAccountId: string;
    accountName: string;
    accessToken: string;
    refreshToken?: string;
    studioScope?: StudioScope;
  }) =>
    apiFetch<SocialAccountDto>("/api/social/accounts/manual", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  disconnect: (id: string) =>
    apiFetch<void>(`/api/social/accounts/${id}`, { method: "DELETE" }),
};

export interface PublishJobDto {
  id: string;
  mediaAssetId: string;
  socialAccountId: string;
  platform: SocialPlatform;
  accountName: string;
  title: string;
  caption: string;
  visibility: "PUBLIC" | "UNLISTED" | "PRIVATE";
  status: "QUEUED" | "UPLOADING" | "PROCESSING" | "PUBLISHED" | "FAILED";
  platformPostId: string | null;
  platformPostUrl: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: string;
  publishedAt: string | null;
  scheduledAt?: string | null;
}

export const publishApi = {
  publishNow: (
    mediaId: string,
    payload: {
      socialAccountIds: string[];
      title: string;
      caption: string;
      scheduledAt?: string | null;
      visibility: "PUBLIC" | "UNLISTED" | "PRIVATE";
      containsSyntheticMedia?: boolean | null;
    }
  ) =>
    apiFetch<PublishJobDto[]>(`/api/media/${mediaId}/publish`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  publishViaChat: (
    mediaId: string,
    payload: {
      socialAccountIds?: string[];
      platforms: SocialPlatform[];
      prompt: string;
      conversationId?: string;
      containsSyntheticMedia?: boolean | null;
      scheduledAt?: string | null;
      visibility: "PUBLIC" | "UNLISTED" | "PRIVATE";
    }
  ) =>
    apiFetch<{ conversationId: string; jobs: PublishJobDto[] }>(
      `/api/media/${mediaId}/publish-via-chat`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  listJobs: (userId?: string) =>
    apiFetch<PublishJobDto[]>(
      userId
        ? `/api/publish-jobs?userId=${encodeURIComponent(userId)}`
        : "/api/publish-jobs"
    ),
  retry: (jobId: string) =>
    apiFetch<PublishJobDto>(`/api/publish-jobs/${jobId}/retry`, {
      method: "POST",
    }),
  uploadThumbnail: async (jobId: string, file: File) => {
    const token = getToken();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE}/api/publish-jobs/${jobId}/thumbnail`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // ignore non-json
    }
    if (!res.ok) {
      const msg =
        (typeof parsed.message === "string" && parsed.message) ||
        (typeof parsed.error === "string" && parsed.error) ||
        text ||
        `Thumbnail upload failed (${res.status})`;
      throw new Error(msg);
    }
    return parsed as {
      ok: boolean;
      youtubeVideoId: string;
      accountName: string;
      postUrl: string;
      thumbnailUrl: string;
    };
  },
};

export const mediaApi = {
  storageStatus: (scope?: StudioScope, userId?: string) => {
    const qs = new URLSearchParams();
    if (scope) qs.set("scope", scope);
    if (userId) qs.set("userId", userId);
    const query = qs.toString();
    return apiFetch<StorageStatusDto>(
      query ? `/api/media/storage/status?${query}` : "/api/media/storage/status"
    );
  },
  list: (scope?: StudioScope, userId?: string) => {
    const qs = new URLSearchParams();
    if (scope) qs.set("scope", scope);
    if (userId) qs.set("userId", userId);
    const query = qs.toString();
    return apiFetch<MediaAssetDto[]>(
      query ? `/api/media?${query}` : "/api/media"
    );
  },
  presignUpload: (payload: {
    fileName: string;
    conversationId?: string;
    durationSec?: number;
    fileSizeBytes?: number;
    resolution?: string;
    aspectRatio?: string;
  }) =>
    apiFetch<{ mediaId: string; videoPutUrl: string; thumbPutUrl: string }>(
      "/api/media/presign-upload",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  completeUpload: (mediaId: string) =>
    apiFetch<MediaAssetDto>(`/api/media/${mediaId}/complete`, {
      method: "POST",
    }),
  remove: (id: string) =>
    apiFetch<void>(`/api/media/${id}`, { method: "DELETE" }),
  cleanDrive: (keepLatest: number, scope?: StudioScope, userId?: string) =>
    apiFetch<CleanDriveResultDto>("/api/media/storage/clean", {
      method: "POST",
      body: JSON.stringify({
        keepLatest,
        ...(scope ? { scope } : {}),
        ...(userId ? { userId } : {}),
      }),
    }),
  syncDrive: (scope?: StudioScope, userId?: string) => {
    const qs = new URLSearchParams();
    if (scope) qs.set("scope", scope);
    if (userId) qs.set("userId", userId);
    const query = qs.toString();
    return apiFetch<{ importedCount: number; totalVideos: number; videos: MediaAssetDto[] }>(
      query ? `/api/media/sync-drive?${query}` : "/api/media/sync-drive",
      { method: "POST" }
    );
  },
};

export interface ChatAttachmentRef {
  fileName: string;
  contentType: string;
  r2Key: string;
  sizeBytes?: number;
}

export const conversationsApi = {
  list: () => apiFetch<ConversationDto[]>("/api/conversations"),
  listAllAdmin: () => apiFetch<ConversationDto[]>("/api/admin/conversations"),
  listForUserAdmin: (userId: string) =>
    apiFetch<ConversationDto[]>(`/api/admin/conversations/by-user/${userId}`),
  link: (payload: {
    agyConversationId: string;
    title?: string;
    userId?: string;
    watchedVideoDir?: string;
    replaceExisting?: boolean;
    reassign?: boolean;
  }) =>
    apiFetch<ConversationDto>("/api/conversations/link", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  restoreHistory: (id: string) =>
    apiFetch<{ status: string; conversationIds: string[] }>(
      `/api/admin/conversations/${id}/restore-history`,
      { method: "POST" }
    ),
  unlink: (id: string) =>
    apiFetch<void>(`/api/conversations/${id}`, { method: "DELETE" }),
  setExecutionMode: (id: string, executionMode: "LOCAL" | "REMOTE") =>
    apiFetch<ConversationDto>(`/api/admin/conversations/${id}/execution-mode`, {
      method: "PATCH",
      body: JSON.stringify({ executionMode }),
    }),
  setModel: (id: string, model: string) =>
    apiFetch<ConversationDto>(`/api/admin/conversations/${id}/model`, {
      method: "PATCH",
      body: JSON.stringify({ model }),
    }),
  messages: (id: string, limit?: number) => {
    const qs = limit && limit > 0 ? `?limit=${Math.floor(limit)}` : "";
    return apiFetch<ChatMessageDto[]>(`/api/conversations/${id}/messages${qs}`);
  },
  messagesPage: (
    id: string,
    opts?: {
      limit?: number;
      beforeCreatedAt?: string | null;
      beforeId?: string | null;
    }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit && opts.limit > 0) qs.set("limit", String(Math.floor(opts.limit)));
    if (opts?.beforeCreatedAt) qs.set("beforeCreatedAt", opts.beforeCreatedAt);
    if (opts?.beforeId) qs.set("beforeId", opts.beforeId);
    const query = qs.toString();
    return apiFetch<ChatMessagePageDto>(
      `/api/conversations/${id}/messages/page${query ? `?${query}` : ""}`
    );
  },
  flowProgress: (id: string, projectRelDir?: string | null) => {
    const qs =
      projectRelDir && projectRelDir.trim()
        ? `?projectRelDir=${encodeURIComponent(projectRelDir.trim())}`
        : "";
    return apiFetch<{ available: boolean; progress: FlowProgressSnapshotDto | null }>(
      `/api/conversations/${id}/flow-progress${qs}`
    );
  },
  flowAssetUrl: (id: string, relPath: string, mtimeMs?: number | null) => {
    const token = getToken();
    const qs = new URLSearchParams();
    qs.set("path", relPath);
    if (mtimeMs) qs.set("v", String(mtimeMs));
    if (token) qs.set("access_token", token);
    return `${API_BASE}/api/conversations/${encodeURIComponent(id)}/flow-asset?${qs.toString()}`;
  },
  flowDriveImageUrl: (id: string, fileId: string, mtimeMs?: number | null) => {
    const token = getToken();
    const qs = new URLSearchParams();
    if (mtimeMs) qs.set("v", String(mtimeMs));
    if (token) qs.set("access_token", token);
    const query = qs.toString();
    return `${API_BASE}/api/conversations/${encodeURIComponent(id)}/flow-drive-image/${encodeURIComponent(fileId)}${query ? `?${query}` : ""}`;
  },
  syncFlowDrive: (id: string, force = true) =>
    apiFetch<{ ok: boolean; status: string }>(
      `/api/conversations/${encodeURIComponent(id)}/flow-drive-sync?force=${force ? "true" : "false"}`,
      { method: "POST" }
    ),
  uploadAttachment: async (id: string, file: File): Promise<ChatAttachmentRef> => {
    const token = getToken();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE}/api/conversations/${id}/attachments`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Upload failed (${res.status})`);
    }
    return data as ChatAttachmentRef;
  },
  sendMessage: (
    id: string,
    content: string,
    attachments?: ChatAttachmentRef[]
  ) =>
    apiFetch<{ requestId: string; message: ChatMessageDto }>(
      `/api/conversations/${id}/messages`,
      {
        method: "POST",
        body: JSON.stringify({
          content,
          attachments: attachments || [],
        }),
      }
    ),
  stop: (id: string) =>
    apiFetch<{
      ok: boolean;
      stopped: boolean;
      dispatched: boolean;
      conversationId: string;
    }>(`/api/conversations/${id}/stop`, {
      method: "POST",
    }),
  undoLast: (id: string) =>
    apiFetch<{
      ok: boolean;
      conversationId: string;
      deletedIds: string[];
      deletedCount: number;
      restoredPrompt: string;
    }>(`/api/conversations/${id}/undo-last`, {
      method: "POST",
    }),
};

export interface CreditPackDto {
  id: string;
  code: string;
  name: string;
  tagline: string | null;
  credits: number;
  bonusCredits: number;
  effectiveCredits: number;
  regularPriceInr: number;
  offerPriceInr: number | null;
  effectivePriceInr: number;
  offerEnabled: boolean;
  offerActive: boolean;
  offerBadge: string | null;
  offerEndsAt: string | null;
  discountPercent: number;
  popular: boolean;
  active: boolean;
  sortOrder: number;
}

export interface PackQuoteDto {
  packCode: string;
  packName: string;
  baseCredits: number;
  bonusCredits: number;
  totalCredits: number;
  regularPriceInr: number;
  basePayableInr: number;
  finalPriceInr: number;
  discountInr: number;
  offerActive: boolean;
  offerBadge: string | null;
  appliedCouponCode: string | null;
  couponSummary: string | null;
}

export interface CreditTransactionDto {
  id: string;
  delta: number;
  balanceAfter: number;
  type:
    | "PURCHASE"
    | "TTS_DEDUCTION"
    | "VIDEO_RENDER_FEE"
    | "ANALYZE_FEE"
    | "REFUND_CRASH"
    | "ADMIN_ADJUSTMENT"
    | "MIGRATION_BONUS"
    | "COUPON_BONUS"
    | string;
  referenceId: string | null;
  description: string | null;
  createdAt: string;
}

export interface ElevenLabsAccountDto {
  connected: boolean;
  workerOnline: boolean;
  tier: string;
  status: string;
  stage?: string;
  usedCredits: number;
  limitCredits: number;
  remainingCredits: number;
  usedPercent: number;
  estAudioMinutesLeft: number;
  nextResetAt: string | null;
  currency: string;
  fetchedAt: string | null;
  error: string;
  refreshed?: boolean;
}

export interface ElevenLabsPoolHealthDto {
  known: boolean;
  remainingElevenLabsCredits: number;
  limitElevenLabsCredits: number;
  usedElevenLabsCredits: number;
  trackedUserElevenLabsCredits: number;
  unattributedElevenLabsCredits: number;
  totalCreatorWalletLiability: number;
  surplusOrDeficit: number;
  estVideosLeftOnPool: number;
  healthy: boolean;
  lowAlert: boolean;
  alertMessage: string;
}

export interface UserCreditBreakdownDto {
  userId: string;
  username: string;
  channelName: string | null;
  role: "ADMIN" | "OPERATOR" | string;
  unlimited: boolean;
  elevenLabsCreditsUsed: number;
  elevenLabsAudioSeconds: number;
  shareOfTrackedPercent: number;
  shareOfElevenLabsLimitPercent: number;
  studioCreditBalance: number;
  totalCreditsPurchased: number;
  totalCreditsUsed: number;
  walletUsedPercent: number;
  estShortsRemaining: number;
  maxVideoMinutes: number;
  studioTrainingStatus: string;
}

export interface CreditSummaryDto {
  paidRevenueInr: number;
  paidOrdersCount: number;
  totalCreditsPurchased: number;
  totalCreditsUsed: number;
  totalCreatorBalanceLiability: number;
  totalElevenLabsCreditsUsed: number;
  totalElevenLabsAudioSeconds: number;
  estElevenLabsCostInr: number;
  videoRenderFeeCredits: number;
  analyzeFeeCredits: number;
  elevenLabsAccount?: ElevenLabsAccountDto;
  poolHealth?: ElevenLabsPoolHealthDto;
  userBreakdown?: UserCreditBreakdownDto[];
}

export interface ElevenLabsApiKeyDto {
  id: string;
  label: string;
  apiKeyHint: string;
  active: boolean;
  createdAt?: string | null;
  lastActivatedAt?: string | null;
}

export interface AdminElevenLabsKeysResponseDto {
  keys: ElevenLabsApiKeyDto[];
  activeKeyId: string | null;
  activeKeyLabel: string;
  activeKeyHint: string;
  usingWorkerDefault: boolean;
  workerOnline: boolean;
  syncedToWorker: boolean;
  summary: CreditSummaryDto;
}

export interface PromoCouponDto {
  id: string;
  code: string;
  discountType: "PERCENT" | "FLAT_INR" | "BONUS_CREDITS";
  discountValue: number;
  minPackPriceInr: number;
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  active: boolean;
  usableNow: boolean;
  createdAt: string;
}

export interface PendingPaymentOrderDto {
  id: string;
  razorpayOrderId: string;
  userId: string;
  username: string;
  channelName: string | null;
  packCode: string;
  packName: string;
  creditsToGrant: number;
  amountInr: number;
  status: string;
  stage?: string;
  createdAt: string | null;
}

export const creditsApi = {
  packs: () =>
    apiFetch<{
      enabled: boolean;
      testMode: boolean;
      keyId: string;
      currency: string;
      creditBalance: number;
      unlimited: boolean;
      videoRenderFeeCredits: number;
      videoMinBalanceCredits: number;
      analyzeFeeCredits: number;
      packs: CreditPackDto[];
    }>("/api/credits/packs"),
  previewCoupon: (packCode: string, couponCode?: string) =>
    apiFetch<PackQuoteDto>("/api/credits/coupon/preview", {
      method: "POST",
      body: JSON.stringify({ packCode, couponCode }),
    }),
  createOrder: (packCode: string, couponCode?: string) =>
    apiFetch<{
      orderId: string;
      keyId: string;
      testMode: boolean;
      amountPaise: number;
      amountInr: number;
      regularPriceInr: number;
      currency: string;
      packCode: string;
      packName: string;
      creditsToGrant: number;
      appliedCouponCode: string | null;
      prefillName: string;
      prefillEmail: string;
      prefillContact: string;
    }>("/api/credits/order", {
      method: "POST",
      body: JSON.stringify({ packCode, couponCode }),
    }),
  verify: (payload: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) =>
    apiFetch<{
      status: string;
  stage?: string;
      alreadyFulfilled: boolean;
      creditsGranted: number;
      packName: string;
      message?: string;
      user: UserDto;
    }>("/api/credits/verify", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncPendingOrders: () =>
    apiFetch<{
      reconciledCount: number;
      creditsGranted: number;
      pendingCount: number;
      user: UserDto;
    }>("/api/credits/orders/sync", {
      method: "POST",
    }),
  history: (limit = 50) =>
    apiFetch<{
      creditBalance: number;
      totalCreditsPurchased: number;
      totalCreditsUsed: number;
      unlimited: boolean;
      transactions: CreditTransactionDto[];
    }>(`/api/credits/history?limit=${limit}`),
};

export const adminCreditsApi = {
  summary: () => apiFetch<CreditSummaryDto>("/api/admin/credits/summary"),
  refreshElevenLabsQuota: () =>
    apiFetch<CreditSummaryDto>("/api/admin/credits/elevenlabs/refresh", {
      method: "POST",
    }),
  getElevenLabsConfig: () =>
    apiFetch<AdminElevenLabsConfigDto>("/api/admin/credits/elevenlabs/config"),
  updateElevenLabsConfig: (payload: UpdateAdminElevenLabsConfigPayload) =>
    apiFetch<AdminElevenLabsConfigDto>("/api/admin/credits/elevenlabs/config", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listElevenLabsKeys: () =>
    apiFetch<AdminElevenLabsKeysResponseDto>("/api/admin/credits/elevenlabs/keys"),
  addElevenLabsKey: (payload: {
    label?: string;
    apiKey: string;
    activateNow?: boolean;
  }) =>
    apiFetch<AdminElevenLabsKeysResponseDto>("/api/admin/credits/elevenlabs/keys", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  activateElevenLabsKey: (id: string) =>
    apiFetch<AdminElevenLabsKeysResponseDto>(
      `/api/admin/credits/elevenlabs/keys/${encodeURIComponent(id)}/activate`,
      { method: "POST" }
    ),
  useWorkerDefaultElevenLabsKey: () =>
    apiFetch<AdminElevenLabsKeysResponseDto>(
      "/api/admin/credits/elevenlabs/keys/use-worker-default",
      { method: "POST" }
    ),
  deleteElevenLabsKey: (id: string) =>
    apiFetch<AdminElevenLabsKeysResponseDto>(
      `/api/admin/credits/elevenlabs/keys/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),
  adjustUser: (userId: string, delta: number, reason?: string) =>
    apiFetch<UserDto>(`/api/admin/credits/users/${userId}/adjust`, {
      method: "POST",
      body: JSON.stringify({ delta, reason }),
    }),
  resetUserBilling: (userId: string) =>
    apiFetch<UserDto>(`/api/admin/credits/users/${userId}/reset-billing`, {
      method: "POST",
    }),
  userHistory: (userId: string, limit = 50) =>
    apiFetch<CreditTransactionDto[]>(
      `/api/admin/credits/users/${userId}/history?limit=${limit}`
    ),
  listPacks: () => apiFetch<CreditPackDto[]>("/api/admin/credits/packs"),
  updatePack: (
    id: string,
    payload: {
      name?: string;
      tagline?: string;
      credits?: number;
      bonusCredits?: number;
      regularPriceInr?: number;
      offerPriceInr?: number;
      offerEnabled?: boolean;
      offerBadge?: string;
      offerEndsAt?: string;
      clearOfferEndsAt?: boolean;
      popular?: boolean;
      active?: boolean;
      sortOrder?: number;
    }
  ) =>
    apiFetch<CreditPackDto>(`/api/admin/credits/packs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  toggleAllOffers: (payload: {
    offerEnabled: boolean;
    offerBadge?: string;
    offerEndsAt?: string;
    clearOfferEndsAt?: boolean;
  }) =>
    apiFetch<CreditPackDto[]>("/api/admin/credits/offers/toggle-all", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listCoupons: () => apiFetch<PromoCouponDto[]>("/api/admin/credits/coupons"),
  createCoupon: (payload: {
    code: string;
    discountType: "PERCENT" | "FLAT_INR" | "BONUS_CREDITS";
    discountValue: number;
    minPackPriceInr?: number;
    maxRedemptions?: number;
    expiresAt?: string;
    active?: boolean;
  }) =>
    apiFetch<PromoCouponDto>("/api/admin/credits/coupons", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCoupon: (
    id: string,
    payload: {
      active?: boolean;
      discountValue?: number;
      minPackPriceInr?: number;
      maxRedemptions?: number;
      expiresAt?: string;
      clearExpiresAt?: boolean;
    }
  ) =>
    apiFetch<PromoCouponDto>(`/api/admin/credits/coupons/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteCoupon: (id: string) =>
    apiFetch<void>(`/api/admin/credits/coupons/${id}`, { method: "DELETE" }),
  getFlowPricing: () =>
    apiFetch<AdminFlowPricingResponseDto>("/api/admin/credits/flow-pricing"),
  updateFlowPricing: (payload: {
    veo31LiteCredits?: number;
    omni12FlashCredits?: number;
    omni11Credits?: number;
    omni12Credits?: number;
  }) =>
    apiFetch<AdminFlowPricingResponseDto>("/api/admin/credits/flow-pricing", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listPendingOrders: () =>
    apiFetch<PendingPaymentOrderDto[]>("/api/admin/credits/orders/pending"),
  reconcilePendingOrder: (razorpayOrderId: string) =>
    apiFetch<{
      status: string;
  stage?: string;
      razorpayOrderId: string;
      razorpayPaymentId?: string;
      creditsGranted?: number;
      alreadyFulfilled?: boolean;
      paymentStatus?: string;
      message?: string;
    }>(`/api/admin/credits/orders/${encodeURIComponent(razorpayOrderId)}/reconcile`, {
      method: "POST",
    }),
};

export type CloudGpuProvider = "NONE" | "COLAB_ULTRA_L4" | "RUNPOD" | "VASTAI" | "WEBHOOK";
export type CloudGpuRenderProfile = "AUTO" | "TURBO" | "QUALITY";

export interface ColabWorkerNodeDto {
  workerId: string;
  gpuName: string;
  gpuTier: "T4" | "L4" | "A100" | "GPU" | string;
  vramTotalMb: number;
  vramUsedMb: number;
  utilizationPct: number;
  state: string;
  activeJobLabel?: string | null;
  completedJobs: number;
  heartbeatAgeSec: number;
}

export interface AdminCloudGpuStatusDto {
  configured: boolean;
  provider: CloudGpuProvider;
  instanceId: string | null;
  label: string;
  apiKeySet: boolean;
  apiKeyHint: string | null;
  startWebhookUrl: string | null;
  stopWebhookUrl: string | null;
  colabT4NotebookUrl?: string | null;
  renderProfile?: CloudGpuRenderProfile;
  hourlyRateInr: number;
  autoStopMinutes: number;
  autoStopPaused?: boolean;
  autoStopPausedUntil?: string | null;
  autoStopPausedRemainingSeconds?: number | null;
  desiredState: "ON" | "OFF";
  status: "RUNNING" | "RENDERING" | "STARTING" | "STOPPING" | "STOPPED" | "ERROR" | "UNCONFIGURED";
  startedAt: string | null;
  currentSessionSeconds: number;
  totalSecondsUsed: number;
  estimatedSessionCostInr: number;
  estimatedTotalCostInr: number;
  autoStopInSeconds: number | null;
  activeTurns: number;
  workerOnline: boolean;
  workerPcName: string | null;
  lastActionMsg: string | null;
  livePolled: boolean;
  colabLive?: boolean;
  colabActiveWorkers?: number;
  colabTotalVramMb?: number;
  colabWorkers?: ColabWorkerNodeDto[];
  colabHeartbeatAgeSec?: number | null;
  colabGpuName?: string | null;
  colabGpuTier?: "T4" | "L4" | "A100" | "GPU" | null;
  colabActiveMode?: string | null;
  colabEstUnitsPerHr?: string | null;
  colabVramTotalMb?: number;
  colabVramUsedMb?: number;
  colabUtilizationPct?: number;
  colabQueueDepth?: number;
  colabCompletedJobs?: number;
  colabActiveJobLabel?: string | null;
  colabPendingCommand?: string | null;
  targetTier?: "T4" | "L4";
  launchUrl?: string;
  switchedFromTier?: string | null;
}

export interface UpdateAdminCloudGpuConfigPayload {
  provider?: CloudGpuProvider;
  instanceId?: string;
  label?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  startWebhookUrl?: string;
  stopWebhookUrl?: string;
  colabT4NotebookUrl?: string;
  renderProfile?: CloudGpuRenderProfile;
  hourlyRateInr?: number;
  autoStopMinutes?: number;
}

export const adminCloudGpuApi = {
  status: (live = false) =>
    apiFetch<AdminCloudGpuStatusDto>(`/api/admin/cloud-gpu/status?live=${live ? "true" : "false"}`),
  updateConfig: (payload: UpdateAdminCloudGpuConfigPayload) =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/config", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  setPower: (action: "ON" | "OFF", force = false) =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/power", {
      method: "POST",
      body: JSON.stringify({ action, force }),
    }),
  resetUsage: () =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/reset-usage", {
      method: "POST",
    }),
  setAutoStopPause: (paused: boolean) =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/auto-stop-pause", {
      method: "POST",
      body: JSON.stringify({ paused }),
    }),
  switchTier: (targetTier: "T4" | "L4", force = false) =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/switch-tier", {
      method: "POST",
      body: JSON.stringify({ targetTier, force }),
    }),
  setRenderProfile: (profile: CloudGpuRenderProfile) =>
    apiFetch<AdminCloudGpuStatusDto>("/api/admin/cloud-gpu/render-profile", {
      method: "POST",
      body: JSON.stringify({ profile }),
    }),
};

export const templatesApi = {
  list: (scope: "MOTION" | "FLOW", userId?: string) => {
    const qs = new URLSearchParams({ scope });
    if (userId) qs.set("userId", userId);
    return apiFetch<TemplateCatalogDto>(`/api/templates?${qs.toString()}`);
  },
  setDefault: (studioScope: "MOTION" | "FLOW", templateSlug: string | null, userId?: string) =>
    apiFetch<TemplateCatalogDto>("/api/templates/default", {
      method: "PUT",
      body: JSON.stringify({ studioScope, templateSlug, userId }),
    }),
  setPower: (studioScope: "MOTION" | "FLOW", enabled: boolean, userId?: string) =>
    apiFetch<TemplateCatalogDto>("/api/templates/power", {
      method: "PUT",
      body: JSON.stringify({ studioScope, enabled, userId }),
    }),
  compile: (
    slug: string,
    payload: {
      inputs: Record<string, string>;
      downloadQuality?: "720P" | "1080P" | string;
      activeStorySlug?: string | null;
      userId?: string;
    }
  ) =>
    apiFetch<CompiledTemplateResultDto>(`/api/templates/${encodeURIComponent(slug)}/compile`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
