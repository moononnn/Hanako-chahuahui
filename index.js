import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { splitReply, stripTimeHeader } from "./lib/split.js";
import { planTurn, DEFAULT_RHYTHM } from "./lib/rhythm.js";
import { analyzeUserRhythm, timeRecallCue, userRhythmText } from "./lib/user-rhythm.js";
import { loadPersona, renderPersona, readPersonaUsage } from "./lib/persona.js";
import { resolveUserDisplayName } from "./lib/host-user.js";
import { isValidPartnerId } from "./lib/partner-id.js";
import {
  applyVerdictToDraft,
  buildDerivativePrompt,
  buildDraftColorsPrompt,
  buildEvidencePrompt,
  buildPalettePrompt,
  buildRefillPrompt,
  buildReplaceTestPrompt,
  buildSelfPortraitPrompt,
  flattenDraftRows,
  normalizeColorPalette,
  normalizePortrait,
  normalizeDerivatives,
  normalizeDraftColors,
  parseEvidence,
  parseJsonLoose,
  parseReplaceTest,
  summarizeDraft,
  summarizeRun,
} from "./lib/analyze.js";
import { hasPalette, isPaletteDone, normalizePalette, paletteToText } from "./lib/palette.js";
import { createAvatarReader, looksLikeImage, toBytes } from "./lib/avatar.js";
import { registerTavernImportService, renderImportedPersona } from "./lib/character-import.js";
import { buildSystemPrompt, replyScene, buildTeaseText, identityBlock, PAGE_TOOL_TEXT, SUBMIT_TEST_TOOL_TEXT, pickVoiceSamples, replyChoiceBlock, searchToolText, shouldQuietClose, threadToMessages, voiceSamplesBlock, RELATION_RESET_TEXT, VOICE_REQUEST_TEXT } from "./lib/prompt.js";
import { selectMemesForAgent, markMemeUsed, formatMemePrompt } from "./lib/meme-pool.js";
// 口吻漂移守卫（2026-11-30）：每轮生成前算一次，只读本地文本，不调模型。
import { detectRelationDefense, detectVoiceDrift } from "./lib/voice-drift.js";
import { buildAmbientContextText, buildDaybookText, buildFestivalResponseText, daybookAvailable, daybookEntry, daybookHash, daybookQueryTopics, periodNoteDecision, previousAssistantBeforeUser, readDaybook, readDaybookVerbose, shouldUseDaybook } from "./lib/daybook.js";
// 茶话会自己的一天（2026-10-31）：天气与节日不借拾光记，自己查自己记。
import {
  buildOwnDayContext,
  decideWeatherMention,
  ownFestivalHasHint,
  ownFestivalOf,
  ownWeatherEvents,
  probeOwnWeather,
  takeFestivalHint,
} from "./lib/day-context.js";
// 天气模块要的是「返回 JSON 的 fetcher」，宿主给的 fetch 回的是 Response。
// 少套这一层，天气就永远读不出 current —— 表现就是「查不到」。
import { createWeatherFetcher } from "./lib/weather.js";
import { usableWeatherReminder, weatherReminderFallback } from "./lib/weather-alert.js";
// 地区下拉：省 / 市 / 区县三层，页面按层来取。
import { regionOptions, lifeCityOptions } from "./lib/weather-regions.js";
import { formatAdministrativeRegion, getAdministrativeRegion } from "./lib/administrative-divisions.js";
import { dueTodosFromSnapshot, nudgeKey, nudgeSeen, pickTodoNudger, todoNudgeText } from "./lib/todo-nudge.js";
import { hasProposal, confirmProposal, makeProposal, proposalAskText, proposeFromMessage } from "./lib/todo-propose.js";
import { isMorningPart, spokenClock, timeBlock, zonedTimestamp } from "./lib/clock.js";
import {
  askUtility,
  classifyModelFailure,
  generateReply,
  normalizeModelRef,
  chatModelOptions,
  visionModelOptions,
  groupModelsByProvider,
  modelKey,
  resolveModelChoice,
  resolveModelChain,
  resolveMemoryModelChoice,
  setUsageObserver,
  withModelDeadline,
} from "./lib/model.js";
import { createStore, createDiagnostics } from "./lib/store.js";
import { BUBBLE_SKINS, BUBBLE_SKIN_GROUPS, normalizeBubbleSkin, PARTNER_SKIN_IDS } from "./lib/bubble-skins.js";
import { pickPartnerSkin } from "./lib/bubble-skin-mood.js";
import { planSkinChange, bubbleContextText, parseSkinChange, noteSelfSkinChange, noteHerSkin, herSkinJustChanged, asksBubbleChange } from "./lib/skin-change.js";
import { registerUsageQuery } from "./lib/usage-query.js";
import { collectUsage } from "./lib/usage-stats.js";
import { recordUsageCall } from "./lib/usage-book.js";
import { registerPersonalityTool } from "./lib/personality-tool.js";
import { FEED_EMOJIS, FEED_FOODS, FEED_MOODS, normalizeFeedEmotionTheme, isNegativeFeedEmoji, feedEmojiLabel } from "./lib/reactions.js";
import { registerListenTogetherTool } from "./lib/listen-together-tool.js";
import { readCallAction, nextInvite, withdrawsInvite, promisedTrack, requestedSong, callSceneNote } from './lib/call-actions.js';
import { callHangupGuidance } from './lib/call-hangup.js';
import { TOGETHER_TOOL, TOGETHER_TOOL_NAME, createTogetherChatTool, asksMusicInvite, unconfirmedInvite } from "./lib/listen-together-chat.js";
import { makeTogetherInviteId, togetherInviteId } from "./lib/listen-together-core.js";
import { MUSIC_LOOKUP_TOOL, createMusicLookupTool } from "./lib/music-lookup-tool.js";
import {
  createTogetherInviteBook,
  togetherInviteSpec,
  parseTogetherInviteReply,
  togetherInviteChance,
  INVITE_TTL_MS,
} from "./lib/together-invite.js";
// ta 自己想打电话过来（2026-12-13）：共享池、拒接降温、3 分钟期限都在这本账上。
import {
  createCallInviteBook,
  callChance,
  decideCallInvite,
  callInviteSpec,
  parseCallInviteReply,
} from "./lib/call-invite.js";
// 她在聊天里开口要的那通电话（2026-12-14）：走同一本账、同一条邀请，另开一个拨号口。
import { CALL_TOOL, createCallChatTool, decideManualCall } from "./lib/call-chat.js";
// 她拨出去，ta 接不接、几秒接（2026-12-14）：睡着、忙、刚认识都算进去。
import { planIncomingCall, dialMissLine, callAnswerSpec } from "./lib/call-dial.js";
// 她放歌时 ta 要不要问一句一起听（2026-12-14）：看心情、关系、这首喜不喜欢。
import { likesHerTrack, shouldConsiderAsking, togetherAskSpec, parseTogetherAskReply } from "./lib/together-ask.js";
import { createTogetherAskBook, TOGETHER_ASK_GAP_MS, TOGETHER_ASK_DAILY } from "./lib/together-ask-book.js";
// 一起听时 ta 自己掂量要不要先走（2026-12-15）：跟主动挂电话一样，把去留交给 ta 自己。
import { createTogetherLeaveBook, togetherLeaveSpec, parseTogetherLeaveReply } from "./lib/together-leave.js";
// 来电铃声（2026-12-14 晚补）：六段名单一处定，保存校验、下发和手机端都认这一份。
import { RINGTONE_IDS, RINGTONE_LABELS, normalizeRingtone, pickRingtone } from "./lib/call-ringtone.js";
import { judgeByTitle, judgeTrack } from "./lib/music-judge.js";
import { createMusicPlays } from "./lib/music-plays.js";
import { createFocusCompanion, focusReminderSpec, focusChatText } from "./lib/focus-companion.js";
import { createMobileAccess } from "./lib/mobile-access.js";
import { normalizeComposerDraft } from "./lib/composer-draft.js";
import { createInterruptibleComposer, hasNewerUserMessage, isSpeechMessage } from "./lib/turn-window.js";
import { createThreadRebuildScheduler } from "./lib/rebuild-queue.js";
import { protectKey, unprotectKey, isProtectedKey, encryptionStatus } from "./lib/crypto.js";
// 网易云（2026-11-30）：搜索与歌词走官方接口，直链借 Meting 节点。
import { normalizeMusicConfig, searchSongs, fetchLyric, resolveAudioUrl, fetchAccount, cleanCookie, urlLooksFresh, inspectAudioBytes } from "./lib/netease.js";
import { registerMusicRange } from "./lib/music-range.js";
import { listBackgrounds, readBackgroundBytes, writeBackground, removeBackgroundFile, normalizeOpacity, normalizeTone, isBackgroundFile, fileTypeOf, detectImageType } from "./lib/background.js";
import { pruneStickerUsage, recordStickerUsage } from "./lib/sticker-usage.js";
import {
  DEFAULT_CONTEXT,
  buildMemoryBlock,
  recallMemoryEntries,
  conversationMessages,
  dropUnansweredProactive,
  isConversationMessage,
  makeArchiveEntry,
  planRollup,
  renderForSummary,
  splitForContext,
  selectReplyContext,
} from "./lib/memory.js";
import { boundMaterialRows, dailySpec, dailyRevisionSpec, isProfileIdentitySafe, profileSpec, runSummary, segmentSpec } from "./lib/summarize.js";
import { buildWorkfeedText, normalizeWorkEvent, recentWorkActivity, relatedWorkfeedText } from "./lib/workfeed.js";
import { SELF_APPEARANCE_FILE, normalizeAppearance, selfAppearancePrompt, selfAppearanceVisionHint } from "./lib/self-appearance.js";
import { createWorkBusy, noteWorkBusyEnd, noteWorkBusyStart, workBusyDelay, workBusyJustFinished, workBusyLevel, workBusyPrompt, workBusyRecentlyActive } from "./lib/work-busy.js";
import { toggleFeed, toggleFeedForPiece, removeEmojiFromPieces, normalizeFeed, normalizeFeedByPiece } from "./lib/feed.js";
import {
  activeFeedMomentum,
  addPartnerFeed,
  buildFeedHint,
  detectFeedSignal,
  FEED_MOMENTUM_MIN_GAP_MS,
  FEED_BACK_MIN_GAP_MS,
  FEED_BACK_MAX_PER_DAY,
  FEED_BACK_FRESH_MS,
  FEED_BACK_STALE_MS,
  feedAssetText,
  feedBackSpec,
  FEED_SCAN_LIMIT,
  gateFeed,
  gateFeedLike,
  isFeedableTarget,
  looksHeavyForFeed,
  noteFeed,
  noteFeedMomentum,
  normalizeFeedBackPending,
  normalizeFeedMomentum,
  normalizePartnerFeed,
  parseFeedMarker,
  pickPartnerReaction,
  planFeedBack,
} from "./lib/partner-feed.js";
import { parseFactsResult } from "./lib/facts.js";
import { buildLongtermSpec, parseLongtermResult, memoryFeedbackPrompt, extractMemoryFeedback, longtermBlock, rankByOverlap } from "./lib/longterm.js";
import { migrateLegacyFacts } from "./lib/fact-migration.js";
import { applyAdaptationCorrection, buildAdaptationCorrectionSpec, listAdaptationForUser, parseAdaptationCorrection, revokeAdaptationGuide } from "./lib/adaptation-correction.js";
import { inferObservedGuide } from "./lib/observed.js";
import { dayKey } from "./lib/days.js";
import { normalizeLifeDay, pickProfileHits, touchProfileHits, touchDayHits, promoteProfileRows, lifeDayText, lifeProfileText } from "./lib/life-log.js";
import { advanceRelationship, disclosureRatio, getStage, mergeRelationship, relationshipNote, retractRelationshipSource, SEED_PICK_TIERS, SEED_TIER_IDS, seedByPick, seedFromTrace, traceSizeFromFiles, zeroSeed } from "./lib/relationship.js";
import {
  adaptationCandidate,
  applyGuideOperation,
  buildGuideReconcileSpec,
  buildRelationshipAdaptationBlock,
  effectiveClaimEntries,
  observeAdviceStyle,
  parseGuideReconcileResult,
  pruneExpiredTemporaryGuides,
} from "./lib/adaptation.js";
import { attributeFeedback, buildAdaptationFeedbackRuntime, commitWakeOutcome, consolidateHabitChanges, finalizeWakeReply, resolveDeferredWake, resolveSleepPolicy } from "./lib/plasticity.js";
import {
  PERSONALITY_PRESETS,
  TEMPERAMENT_TAGS,
  addHobby,
  applyPersonalityPreset,
  buildDraftMaterial,
  buildKnowingText,
  hasPersonality,
  needsMotifs,
  needsNativeInterestRefresh,
  replaceBornHobbies,
  layerTagProblem,
  motifsOf,
  setHobbyOffers,
  topicSourcesOf,
  normalizePersonality,
  parseDraftReply,
  personalityDraftSpec,
  personalityStanding,
  tagProblemText,
} from "./lib/knowing.js";
import {
  bornHobbySpec,
  canGrow,
  grownHobbySpec,
  motifHobbySpec,
  nativeInterestSeed,
  parseHobbyReply,
  parseNativeHobbyReply,
  validateNativeHobbies,
} from "./lib/growth.js";
import {
  needsWorldInterests,
  parseWorldInterestReply,
  replaceWorldInterests,
  validateWorldInterests,
  worldInterestSpec,
  WORLD_SEED_RETRY_MS,
} from "./lib/world-interests.js";
import {
  addNewsItems,
  markNewsFetched,
  markNewsOffered,
  markNewsShared,
  newsFetchDue,
  newsQueryFor,
  newsQuotaAvailable,
  newsShareBubble,
  newsShareLimit,
  newsText,
  newsTopicFor,
  nextNewsItem,
  normalizeNewsBook,
  noteNewsSent,
  pickDomainForNews,
  rejectNewsItem,
} from "./lib/news-feed.js";
import { cleanVoice, farewellSpec, hasOpenHook, inspectVoice, isAbstractOnlyProactive, isLowSignalProactive, isNighttimeSleepQuestion, isNoReply, isStickerOnlyReply, isUsableVoice, musicDropbySpec, nightSpec, proactiveHasFollowup, proactiveSpec, stirredSpec } from "./lib/compose.js";
import { cityIllustrationPrompt, pickCityIllustration } from "./lib/city-illustration.js";
import { formatSearchContext, isSafeSearchQuery } from "./lib/topic-search.js";
import { searchVideos, fetchPopularVideos, collectVideoMaterials, readVideoCredential, writeVideoCredential, clearVideoCredential } from "./lib/video-source.js";
import { packMaterials } from "./lib/video-materials.js";
import { collectInboundVideo } from "./lib/video-inbound.js";
import {
  READ_VIDEO_TOOL,
  READ_VIDEO_TOOL_NAME,
  VIDEO_TOOL_EMPTY_TEXT,
  VIDEO_TOOL_UNSUPPORTED_TEXT,
  formatVideoShelf,
  listVideoShelf,
} from "./lib/video-tool.js";
import { createVideoLogin } from "./lib/video-login.js";
import { createVideoUnderstanding } from "./lib/video-understanding.js";
import { createAudioUnderstanding } from "./lib/audio-enhance.js";
import { createAudioQuota } from "./lib/audio-quota.js";
// 歌单与播放（2026-11-30）：歌单按人分，播放状态只管「听到哪一句」。
import { createMusicLists, MAX_TRACKS_PER_LIST } from "./lib/music-lists.js";
import {
  createMusicTasteBook,
  musicTasteSpec,
  musicGrowSpec,
  parseMusicTasteReply,
  parseMusicGrowReply,
  verifyMusicTaste,
  normalizeForMatch,
  firstArtist,
  MIN_TASTE_TRACKS,
  TASTE_RETRY_MS,
  GROW_TARGET_TRACKS,
  GROW_MIN_TRACKS,
  GROW_INTERVAL_MS,
  GROW_LIST_FULL,
  GROW_MAX_LISTS,
  GROW_RETRY_MS,
  NEW_LIST_GAP_MS,
  SPLIT_MIN_TRACKS,
  SPLIT_MIN_MOVED,
  SPLIT_MIN_KEEP,
  musicSplitSpec,
  parseMusicSplitReply,
  matchSplitPicks,
} from "./lib/music-taste.js";
import { createMusicPlayback, DEFAULT_PLAYBACK, playbackLine } from "./lib/music-playback.js";
import { createPartnerPlaying } from "./lib/partner-playing.js";
import { createMusicDropby, pickTogetherCandidates } from "./lib/music-dropby.js";
import { createMusicQueue } from "./lib/music-queue.js";
import { createMusicSolo, captureSoloSnapshot, restoreSoloQueue, queueIsSessionQueue } from "./lib/music-solo.js";
import { createMusicCache } from "./lib/music-cache.js";
import {
  isBiliTrackId,
  parseBiliTrackId,
  searchBiliMusic,
  biliVideoToTracks,
  resolveBiliAudioUrl,
} from "./lib/bilibili-music.js";
import {
  AUDIO_PRESETS,
  DEFAULT_AUDIO_PER_DAY,
  canUnderstandAudio,
  classifyAudioFailure,
  describeAudioBytes,
  globalAudioConfig,
  normalizeAudioConfig,
  silentProbeWav,
} from "./lib/audio-understanding.js";
// 她那句语音交给谁转成字（2026-12-12）：宿主那条路可以指定供应商/模型，
// 也可以自己填一个 OpenAI 兼容地址（本地模型走同一条）。
import {
  classifyTranscriptFailure,
  customTranscriptReady,
  normalizeTranscriptConfig,
  transcribeWithCustomEndpoint,
} from "./lib/voice-transcript.js";
import { normalizeVideoBook, makeVideoCandidate, addVideoCandidate, nextVideoCandidate, offerVideoCandidate, recordVideoShare,
  arrangeShareBubbles,
  selectVideoShares, videoRecallText, videoCognitions, applyVideoFeedback, videoShareLimit, videoQuotaAvailable, noteVideoSent, matchVideoStop,
  hasVideoShareLink, selectVideoResults } from "./lib/video-sharing.js";
import { findPreviousSearchContext, filterRelevantSearchResults, isChatSearchCandidate, isFreshEnough, searchForChat } from "./lib/chat-search.js";
import { createHistoryLookup, shouldOfferHistoryLookup } from "./lib/history-lookup.js";
import { SEARCH_TOOL, SEARCH_TOOL_NAME, TOOL_EMPTY_TEXT, TOOL_UNSAFE_TEXT, formatToolResults, sanitizeToolQuery } from "./lib/search-tool.js";
import {
  OPEN_PAGE_TOOL,
  SUBMIT_TEST_TOOL,
  createPageTools,
  hasPendingTest,
  takePendingShot,
  urlsInText,
} from "./lib/web-page.js";
import {
  createSearchSession,
  engineAllowsUndated,
  listSearchEngines,
  normalizeSearchOrder,
  normalizeSearchEnhancement,
  normalizeSearchEngine,
  recordSearchUsage,
  searchWeb,
  searchWithEngine,
  usageCount,
} from "./lib/search-engine.js";
import {
  addDiscovery,
  explorationDue,
  explorationSpec,
  heldDiscoveryText,
  markDiscoveryOffered,
  markDiscoveryShared,
  mentionsDiscovery,
  nextDiscovery,
  offerableDiscovery,
  videoTopUpDue,
  discoveryForProactiveMessage,
  parseExplorationPlan,
  pickInterestForExploration,
  readInterestLearning,
  scheduleExploration,
} from "./lib/interest-exploration.js";
import {
  addSeeds,
  emptySeedBook,
  markSeedUsed,
  parseSeedReply,
  pickMotifForSeeds,
  pickSeed,
  readSeedBook,
  recentSeedMotifs,
  seedHistoryFor,
  seedSpec,
  usableSeeds,
} from "./lib/topic-seeds.js";
import { needsClarityReview, reviewProactiveClarity, persistClarityRejection } from "./lib/proactive-clarity.js";
import {
  OFFER_WARM_FLOOR,
  cooldownByMotif,
  moodSummary,
  mutedMotifIds,
  readMoodBook,
  recomputeMood,
  reviveMentioned,
} from "./lib/topic-mood.js";
import {
  buildCatalog,
  buildStickerHint,
  encodeStickerBubble,
  hasUsableTags,
  isStickerBubble,
  parseStickerMarker,
  pickSticker,
  readCatalog,
  readCatalogWithReason,
  readStickerBytes,
  recentStickerIds,
  resolveStickerPolicy,
  readSourceCatalog,
  sourceRowById,
  stickerLabelMap,
  stickerLabelText,
  stickerIdFromBubble,
} from "./lib/stickers.js";
import {
  buildStickerNudge,
  bumpNudgeState,
  latestUserSignal,
  nudgeStateForToday,
  stickerSilenceRounds,
} from "./lib/sticker-nudge.js";
import {
  createStickerGroup,
  importStickerBytes,
  listStickerLibrary,
  moveStickerToEdge,
  ownStickerPath,
  readOwnSticker,
  readStickerBytesOf,
  readStickerLibrary,
  readStickerRow,
  removeSticker,
  removeStickerGroup,
  renameStickerGroup,
  reorderStickers,
} from "./lib/sticker-library.js";
import {
  conversationStickerCandidates,
  conversationStickerIds,
  parseStickerChoice,
  stickerChoicePrompt,
} from "./lib/sticker-inspiration.js";
import { applyStickerCorrections, correctedSticker, normalizeStickerCorrections, stickerCorrectionFrom } from "./lib/sticker-corrections.js";
import {
  createUsageSyncer,
  isSyncableCorrection,
  mentionsLocalOnly,
  USAGE_SYNC_TARGET,
  USAGE_SYNC_TIMEOUT_MS,
} from "./lib/sticker-usage-sync.js";
import { COLLECT_TARGET, collectStickerImage } from "./lib/sticker-collect.js";
import { ensureStickerThumb, startThumbWarmup } from "./lib/sticker-thumb.js";
import { contentHash, isReusableAttachment, touchAttachmentMeta } from "./lib/attachment-hash.js";
import { writeJsonAtomic } from "./lib/persistence.js";
import { catalogRowSupportsImage } from "./lib/model.js";
import { modelSupportsImage } from "./lib/vision.js";
import { IMAGE_TOOL, IMAGE_TOOL_EMPTY_TEXT, IMAGE_TOOL_NAME, formatImageMatches, pickCollectedImageRows, pickImageMessages, resolveImageRange } from "./lib/image-tool.js";
import {
  OLD_IMAGE_CANDIDATE_LIMIT,
  availableAttachmentMetas,
  detectGiftIntent,
  findGiftTarget,
  formatOldImageCandidates,
  isCollectedSticker,
  latestGiftIntents,
  parseOldImageProtocol,
  requestsResend,
  selectOldImageCandidates,
} from "./lib/image-collection.js";
import { activeImagePairs, formatImagePairPrompt, imageSourceRecalled, registerImagePairTool } from "./lib/image-pairs.js";
import { sharedPlayBook, sharedPlayPrompt, extractSharedPlay, applySharedPlay, forgetSharedPlaySource } from "./lib/shared-play.js";
import { NATIVE_IMAGE_BODY_ROWS, NATIVE_IMAGE_BYTES_PER_TURN, NATIVE_IMAGE_PER_TURN, MARK_RE, hasNativeImageMark, rewriteNativeImageMarks } from "./lib/native-vision.js";
import { normalizeRetentionDays, planCleanup, summarizeStorage } from "./lib/image-retention.js";
import { canAnswerPoke } from "./lib/poke.js";
import { DEFAULT_BADGE, USER_STATUSES, badgeGuide, badgeText, musicBadge, normalizeBadge, normalizeUserBadge, parseBadgeMarker, resolvePartnerBadge, resolveUserBadge, sameBadge, userMusicBadge, userStatusPrompt } from "./lib/badges.js";
import {
  classifyVisionFailure,
  globalVisionConfig,
  imageBytesMatchMime,
  isStrictBase64,
  normalizeVisionConfig,
  partnerOfflineNotice,
  shouldTryVisionFallback,
  splitVisionNote,
  visionUnavailableNotice,
} from "./lib/vision.js";
import { prepareVisionFrames } from "./lib/gif-frames.js";
import {
  RECOGNITION_QUESTIONS,
  applyRecognitionAnswer,
  applyRecognitionDraft,
  emptyRecognition,
  isRecognitionComplete,
  parseRecognitionSuggestions,
  questionById,
  recognitionSuggestionSpec,
  recognitionForResume,
  sanitizeSuggestions,
} from "./lib/recognition.js";
import { inspectPersona, renderDossier } from "./lib/persona-standard.js";
import {
  MAX_SUGGESTIONS,
  advanceAfterApply,
  applySuggestions,
  chatSpec,
  commitChange,
  describeChange,
  diagnosisSpec,
  emptySession,
  listHistory,
  mergeSuggestions,
  normalizeSession,
  parseChatReply,
  parseDiagnosis,
  revertTo,
  touchSession,
} from "./lib/persona-review.js";
import { activePanelSeenAt, applyPresence, PANEL_OPEN_MS, bannerText, mergeBatch, shouldAnnounce } from "./lib/notify.js";
import {
  MAX_SAY,
  appendTurn,
  applyTurn,
  coCreateExpired,
  coCreateProgress,
  coCreateTurnSpec,
  emptyCoCreate,
  mergeDraft,
  normalizeCoCreate,
  parseTurnReply,
  withIntent,
} from "./lib/co-create.js";
import {
  ACTION_STYLES,
  ACTION_VOICE,
  actionLabel,
  actionTailFromTemplate,
  actionTemplateFromTail,
  actionTemplateSpec,
  cleanActionTemplate,
  fallbackActionTemplate,
  isSafeActionText,
  isValidActionTemplate,
  needsRotation,
  nextRotationAt,
  parseToneReply,
  readMyTemplateEntry,
  readStyleId,
  readTemplateEntry,
  renderActionLine,
  renderMyActionLine,
} from "./lib/actions.js";
import { SLEEP_SHAPE, baseHoursFor, dozingNow, formatSleep, hoursToday, isSleepSet, parseSleep, sleepSpec, sleepWindows } from "./lib/sleep.js";
import { moodBrief, parseMoodMarker } from "./lib/mood-daily.js";
import { readMoodLog } from "./lib/mood-log.js";
import { buildMoodProbe } from "./lib/mood-probe.js";
import { DOZE_SLOWDOWN, mergeDueAt, planReply } from "./lib/reply.js";
import { recallEligibility, shouldCancelScheduledReply } from "./lib/recall.js";
import {
  DEFAULT_QUIET,
  dailyKey,
  decideForm,
  applyProactiveInterval,
  askBudgetSpent,
  dueNow,
  gateCheck,
  hasUnseenUserMessage,
  isDirectReplyToProactive,
  isRepeatedPhrasing,
  lastUserVoiceAt,
  noteSent,
  conversationBuffer,
  proactiveAnchor,
  proactiveDelayFactor,
  proactiveSilenceContext,
  proactiveContextFor,
  inFarewellWindow,
  shouldSendFarewell,
  stirredUp,
  morningOpening,
  isFirstProactiveOfLifeDay,
  WORK_ACTIVE_WINDOW_MS,
  wakeEchoFor,
  recentSceneFor,
  PHOTO_SCENE_MAX_AGE_MS,
  quietNow,
  resolveProactivePolicy,
  scheduleNext,
  takeIntent,
  windowStartDate,
} from "./lib/proactive.js";
import {
  enrichReasonContext,
  introducedTextFrom,
  pickReason,
} from "./lib/proactive-reasons.js";
// __PROACTIVE_MIX_20261029__ 来源交错：素材、种子、关系式三类轮着上，别让一类连着占住。
import { groupsFromMessages, noteSentSource, planSourceMix, recentMixGroups, sourceGroupOf } from "./lib/proactive-mix.js";
import {
  claimWeatherOwner,
  dayOf as publicEventDayOf,
  didMentionFestival,
  festivalOf,
  intimacyWeight,
  markWeatherReported,
  noteFestivalSent,
  pickWeatherEvent,
  readPublicAlerts,
  shouldSendFestival,
  weatherEventReported,
} from "./lib/public-events.js";
import {
  correctionsFor,
  noteReview,
  noteTone,
  noteWatch,
  reviewDue,
  reviewSpec,
  watchSummary,
} from "./lib/selfwatch.js";
import { ECHO_MIN_STREAK, buildStanceText, echoStreak, hobbyInPlay, stanceAnchors } from "./lib/stance.js";
import {
  VOICE_PRESETS,
  VOICE_TIERS,
  activeVoiceModel,
  activeVoiceProfileId,
  chunkTimings,
  speakableChunks,
  speakableText,
  voiceChoicesForModel,
  voiceGroupsForModel,
  cleanVoiceText,
  isExplicitVoiceRequest,
  nextTextRuntime,
  nextVoiceRuntime,
  resolveVoicePolicy,
  shouldGenerateVoice,
  normalizeVoiceModelConfig,
  normalizeVoiceProfiles,
  audioDurationMs,
  synthesizeVoice,
} from "./lib/voice.js";
// 生图走宿主：她用 Hana 里已经登录的账号，茶话会不再自己接 API。
import {
  HOST_IMAGE_QUALITIES,
  HOST_IMAGE_RATIOS,
  generateViaHost,
  listHostImageProviders,
  mimeOfImageBytes,
} from "./lib/host-image.js";
import { normalizeImageTier, chatImagePrompt, parseChatImage, pickPhotoShare, pickPhotoOpportunity, pickPhotoMoment, pickReasonPhoto, pickSelfSticker, hasImagePromise, stripImagePromises, hasStickerPromise, photoSharePrompt, streetViewPhotoPrompt, shouldDegradePhotoShare, photoShareBlockers, imageSceneExclusions, IMAGE_TIERS, GLOBAL_IMAGE_LIMITS } from "./lib/chat-image.js";
// 她按住说话的语音条（2026-12-07）：录音落盘 + 宿主转写，伙伴读到的是字。
import { normalizeUserVoice, transcribeUserVoice, tidyTranscript, TRANSCRIPT_TOLERANCE_TEXT } from "./lib/voice-input.js";
// 今日穿搭（2026-11-26）：一天一套，跨天作废；只负责状态与提示词，不另开生图通道。
import { readTodayLook, shouldShareOutfit, outfitPhotoPrompt, outfitConsistencyHint, apparelContextText } from "./lib/outfit.js";
import { createImageQuota } from "./lib/image-quota.js";
// 此刻能拍的具体画面（2026-11-27）：发图窗口与候选拍图。
import {
  buildPhotoCandidates,
  buildProactiveCandidates,
  formatPhotoCandidates,
  hasExplicitPhotoAsk,
  isPhotoFollowup,
  resolvePhotoPick,
  shouldOfferPhotoWindow,
} from "./lib/photo-candidates.js";
// 生图委托（2026-11-27）：这一轮不等图，图在后台拍，好了再单独发一条。
import {
  COMMISSION_CAP,
  STICKER_DELIVERY_FALLBACK,
  photoDeliveryFallback,
  stickerCommissionStatusText,
  stickerDeliveryText,
  stickerOpeningText,
  commissionOpeningText,
  commissionStillValid,
  usablePhotoDeliveryLine,
} from "./lib/photo-commission.js";
import { imageReviewPrompt, parseImageReviewVerdict, shouldRepaintAfterReview } from "./lib/image-review.js";
// 自制表情的标签（2026-12-03）：做出来的表情要能当正常表情包搜到。
import { hasStickerLabel, parseStickerLabel, stickerDisplayName, stickerLabelPrompt } from "./lib/sticker-label.js";
import {
  PENDING_SHARE_BACKOFF_MS,
  PENDING_SHARE_CAP,
  PENDING_SHARE_FILL_GAP_MS,
  PENDING_SHARE_PHOTO_CAP,
  PENDING_SHARE_STICKER_CAP,
  PENDING_PHOTO_NUDGE_LINE,
  dropStalePendingShares,
  formatPendingShareCandidates,
  imageCaptionPrompt,
  pendingSharePrompt,
  pendingStockNudge,
  pickPendingShareSource,
  selectPendingShareCandidates,
  shouldStockOutreach,
  stickerDesignFromReply,
  stickerDraftPrompt,
} from "./lib/pending-shares.js";
import { detectSelfStickerErrand, errandDone, errandGaveUp, errandOwedLine, errandRipe, errandTryFailed, normalizeErrand } from "./lib/self-sticker-errand.js";
import {
  CLOSET_OWN_ID,
  CLOSET_STYLES,
  closetFirstPrompt,
  closetIsOwn,
  closetRedoPrompt,
  closetStyleOf,
  closetSummary,
  normalizeCloset,
} from "./lib/closet.js";
import {
  normalizeUserProfile,
  parseUserProfileVision,
  userAppearanceVisionHint,
  userProfileBrief,
  userProfileVisionPrompt,
} from "./lib/user-profile.js";
import {
  normalizeReferenceUse,
  pickReferenceUseSources,
  referenceUseAllowed,
} from "./lib/image-reference-use.js";
import { createImageReferences } from "./lib/image-reference.js";
import { registerImageReferenceRoutes } from "./lib/image-reference-routes.js";
import { createStreetViewLibrary, STREET_VIEW_CHANCE, STREET_VIEW_COOLDOWN_MS } from "./lib/street-view.js";
import { normalizeLifeCity, normalizeStreetViewConsent, lifeCityBlockers, lifePlacesPrompt, cityDiscoveryQuery, cityDiscoveryResults, effectiveLifeCity, partnerCityOverride, PARTNER_CITY_KEYS } from "./lib/life-city.js";
import {
  MAX_NUDGE_BUBBLES,
  nudgeDelay,
  nudgeHistoryContext,
  nudgeSpec,
  parseNudgeChoice,
  planNudge,
  temperamentOf,
} from "./lib/awaiting.js";
import {
  advanceTopics,
  correctTopic,
  dropTopic,
  existingTitles,
  markTopicUsed,
  mergeTopics,
  removeTopicAngleByMessage,
  parseTopics,
  pruneTopics,
  refreshUsedTopics,
  topicSpec,
} from "./lib/topics.js";

export const name = "chahuahui";

/** 版本号从 manifest.json 读，不写死在代码里——写死过，日志骗了我一次。 */
function readManifestVersion() {
  try {
    const raw = fs.readFileSync(new URL("./manifest.json", import.meta.url), "utf8");
    return JSON.parse(raw).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export const version = readManifestVersion();

/**
 * __LAB_BUDGET_20261028__ 主动消息配比实验
 *
 * 起因：视频分享（2026-10-17）和新闻（2026-10-20）是后加进来的两条通道，各自带着
 * 「有货就发、发到上限为止」的配额，而兴趣种子只有一个「每天最多 1 条」的天花板。
 * 一个是保底的量，一个是封顶的闸，跑满八天的结果是视频 34 条、新闻 23 条、兴趣种子 1 条，
 * 关系式由头（没事也想找她）被挤到几乎为零。
 *
 * 这一块只改「每类能拿几条」和「这一轮谁先挑」，不动任何通道自己的取材、提示词与门禁。
 * 回滚：把 capDailyQuota 改回 true，下一个 tick 就回到实验配比，不用改别的行。
 * 回滚与验收步骤见 EXPERIMENT-daily-budget-20261028.md。
 *
 * 2026-11-26 定：视频和新闻的上限不再压，主动消息频率回到实验前。
 * 兴趣话题每天 2 条与种子优先这两条留着——它们只给 ta 自己想的话题腾位置，不压频率。
 */
export const LAB_BUDGET = Object.freeze({
  /**
   * 视频与新闻要不要再压一道实验上限。
   * 关着时：视频按用户自己设的条数发（默认 0 即不开，最多 5），
   * 新闻按用户设置（没配就是 NEWS_MAX_PER_DAY 4 条）。
   */
  capDailyQuota: false,
  /** 每天最多几条视频。只在 capDailyQuota 开着时生效。原值来自 videoShareMaxPerDay（默认 5）。 */
  video: 2,
  /** 每天最多几条新闻。只在 capDailyQuota 开着时生效。原值 NEWS_MAX_PER_DAY（4）。 */
  news: 1,
  /** 每天目标几条兴趣（种子 / 探索发现）。这条不跟着 capDailyQuota 走，关掉压额不影响它。 */
  interest: 2,
  /** 当天兴趣还没发够时，让种子先挑这一轮，视频退到下一个落点。同样不跟 capDailyQuota 走。 */
  seedFirst: true,
});

/**
 * 来源交错（2026-10-29）：素材、种子、关系式三类轮着上，同一类不连续占两轮。
 * 回滚：把这里改成 false，下一个 tick 就回到原来的优先级排队，其余代码一行不用动。
 * 回滚与验收步骤见 EXPERIMENT-source-mix-20261029.md。
 */
export const PROACTIVE_MIX = true;

const PERSONA_TTL_MS = 10 * 60 * 1000;
/**
 * 用户的名字：启动时从这台机器的配置里读，**不写死**。
 * 分享版换个人装，ta 的伙伴要叫的就是那个人自己的名字——叫错了比不说话更伤。
 * 读不到就退回一个中性称呼：宁可叫得平淡，也不能把人叫错。
 */
let USER_NAME = "对方";
const USER_NAME_FALLBACK = "对方";
/** 头像图片的读取范围：伙伴的、她自己的。30 分钟一轮就行，她不会整天换头像（2026-12-17） */
const AVATAR_TTL_MS = 30 * 60 * 1000;
function describeError(error) {
  if (error == null) return { message: "null/undefined error" };
  if (typeof error === "string") return { message: error };
  return { name: error.name ?? null, message: error.message ?? String(error), code: error.code ?? null };
}

// 默认不启用精简；本地试点赋值在发布时剥离，不扫描伙伴清单扩范围。
let compactReplyPilotId = "";

// 本机生图测试档位是否挂上（空串就是没挂；公开构建里这一块整个剥掉）。
// 单独留一个变量而不写档位名，是为了公开源码扫描时不出现那个字面量。
// __CHAHUAHUI_DEV_ONLY__
let devImageTierActive = "";
// __CHAHUAHUI_DEV_ONLY_END__
// 调试入口总开关对外的一个只读影子：公开构建里恒为 false，页面据此隐藏那几个入口。
// 开关本身只在下面成对的构建标记里赋值，公开构建剥完就只剩这个恒假的影子。
let devToolsFlag = false;

// __CHAHUAHUI_DEV_ONLY__
/**
 * 内测入口总开关。
 *
 * 本地正式版开着：`/probe`、`/probe/taste`、`/analyze/personality`、`/notify/test`、
 * `/proactive/tick`（手动催一次主动巡检）和三个内测工具，
 * 验收时要拿它们摆档位、冒提醒、催一条主动消息、看链路通不通。
 *
 * **发布副本构建时把它改成 false**，把这一整面关掉——这些入口能触发模型调用和后台写盘，
 * 不该暴露给只是装着玩的人（数据与流程上看，它们对普通使用者也毫无意义）。
 */
const DEV_TOOLS = true;
devToolsFlag = true;
// CHF-20261012-01~04：仅本地普通回复试点；设为空字符串即可回旧版。
compactReplyPilotId = DEV_TOOLS ? "hanako" : "";
let localDevHooks = null;
let videoDiagnosisHooks = null;
if (DEV_TOOLS && fs.existsSync(new URL("./lib/dev-video-diagnose.js", import.meta.url))) {
  videoDiagnosisHooks = await import("./lib/dev-video-diagnose.js");
}
if (DEV_TOOLS && fs.existsSync(new URL("./lib/local-dev.js", import.meta.url))) {
  localDevHooks = await import("./lib/local-dev.js");
}
// 本机生图测试档位：数值在本机私有模块里，公开构建没有这个文件和这段调用。
// 发布前若发现 test 档进了包，按 PUBLISHING.md「红线与坑」拦下（见 AGENTS.md 同名一节）。
if (DEV_TOOLS && fs.existsSync(new URL("./lib/dev-image-tier.js", import.meta.url))) {
  try {
    const { DEV_IMAGE_TIER, DEV_IMAGE_TIER_ACTIVE } = await import("./lib/dev-image-tier.js");
    if (DEV_IMAGE_TIER_ACTIVE) devImageTierActive = DEV_IMAGE_TIER.id;
  } catch { /* 私有模块形状不对就当没有这个档位，不影响正常生图 */ }
}
// __CHAHUAHUI_DEV_ONLY_END__

export function videoLoginNoticeDue(login, noted, now = new Date()) {
  if (login?.status !== "expired") return false;
  if (noted?.episodeId !== (login.episodeId || "expired")) return true;
  if (noted.day === dayKey(now) && noted.sentAt) return false;
  return !noted.offeredAt || now.getTime() - Date.parse(noted.offeredAt) >= 6 * 3600000;
}

export function apply(ctx) {
  try { registerUsageQuery(ctx); }
  catch { ctx.logger?.error?.("[chahuahui] 用量查询工具注册失败，其余功能继续装载"); }
  const diagnostics = createDiagnostics(ctx.dataDir);
  let archiveIdleCalls = null;
  // 电脑那边手上有没有活（2026-11-28）：宿主每一轮开工与收尾的事件配对推断。
  // 只存在内存里：重启后回到“手上没事”，比带着一个过期的“忙”强。
  let workBusy = createWorkBusy();
  // __CHAHUAHUI_DEV_ONLY__
  // 本机测试档位真的挂上了才记一条：发布构建里这一块整个剥掉。
  if (devImageTierActive) diagnostics({ event: "image.dev-tier.active", tier: devImageTierActive, global: GLOBAL_IMAGE_LIMITS[devImageTierActive] });
  // __CHAHUAHUI_DEV_ONLY_END__
  // 宿主账本只记到「茶话会」这一层，伙伴这一维由我们自己补：
  // 每次发模型请求都会报一个 requestId 过来，落到 usage-calls.json。
  setUsageObserver((entry) => {
    try {
      recordUsageCall(ctx.dataDir, entry);
    } catch (error) {
      diagnostics({ event: "usage.book.write.failed", error: describeError(error) });
    }
  });
  const videoUnderstanding = createVideoUnderstanding(ctx, { diagnostics });
  const audioUnderstanding = createAudioUnderstanding(ctx, { diagnostics });
  const store = createStore(ctx.dataDir);
  // 听音额度按生活日算，上限跟着设置走。她没改过就是默认每天五首。
  const audioQuota = createAudioQuota(ctx.dataDir, {
    getMaxPerDay: () => normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding).maxPerDay,
  });
  // 歌单（她的 + 每位伙伴的）与播放状态。都落在 app-data 里，跟设置分开。
  const musicLists = createMusicLists(ctx.dataDir);
  /** 伙伴自己在听什么（2026-12-04）：分别听，不是一起听。 */
  const partnerPlaying = createPartnerPlaying(ctx.dataDir);
  /** 她放歌时 ta 路过搭一句的账（2026-12-04）：该不该开口由 lib/music-dropby.js 定。 */
  const musicDropby = createMusicDropby(ctx.dataDir);
  const musicPlayback = createMusicPlayback(ctx.dataDir);
  // 队列与「她自己的队列」那本账（2026-12-05）：接受 ta 的邀请会把队列换成 ta 的，散场按账还回。
  const musicQueue = createMusicQueue(ctx.dataDir);
  const musicSolo = createMusicSolo(ctx.dataDir);
  /** ta 自己想起来邀她听歌的账（2026-12-04）。跟「放歌时搭一句」是两本账。 */
  const togetherInviteBook = createTogetherInviteBook(ctx.dataDir);
  /** ta 自己想打电话过来的账（2026-12-13）。开了主动消息的伙伴共用一天 2 通、一周 7 通。 */
  const callInviteBook = createCallInviteBook(ctx.dataDir);
  /*
   * 开机把上一场一起听收掉（2026-12-04）。
   *
   * 来处：她重载 App 改代码，声音断了、ta 那边也重来一遍，可 joined 那条状态还挂在盘上：
   * 面板上写着「和 ta 一起听」，她得先手动点一下「不听了」才退得出来、才邀得了下一次。
   *
   * 一起听本来就是两端同时在才算数：她这边没在放，ta 那边也重开过，这条就名存实亡。
   * 所以每次 App 起来先把 joined 清掉，想听就重新邀。清成 null 而不是标 declined，
   * 是因为 declined 会被卡片说成「ta 这回没来」—— ta 明明来过。
   *
   * 2026-12-04 她追加：正在等回话的 invited 别一并扫掉——那是真实发生过的邀请，
   * 重载一下就没了她找不回。所以 invited 还在有效期内就留着；过期的让 expireStaleTogether
   * 作掉。不凭空造、也不复活旧的。
   */
  try {
    const together = musicPlayback.get()?.together;
    if (together?.state === "joined") {
      // ta 发起的一场：队列还是 ta 的，先按账还回她自己的（2026-12-05）。
      if (together.by === "partner") restoreSessionQueueIfNeeded(together);
      musicPlayback.set({ together: null });
    } else if (together?.state === "invited") {
      // 只有「真有效」的待回邀请才留：没记下对方或没记下时刻的，不清掉只会一直挂着。
      const usable = Boolean(together.agentId) && Boolean(together.since);
      if (!usable) musicPlayback.set({ together: null });
      else expireStaleTogether();
    }
    // 旧版本留下的漏队列：不在一场正当的一起听里，就从她的界面清掉（不动歌单）。
    repairLeakedPartnerQueue();
  } catch { /* 读不到就当没有，不挡开机 */ }

  /**
   * 认出没主的旧队列（2026-12-05）。
   *
   * 老版本接受 ta 的邀请后散场只改状态，队列还是 ta 那份；重载、下次打开面板都一直摆着。
   * 只在运行路径上认：空来源不动，她自己歌单的不动，正在一场 ta 发起的合听里、
   * 且就是这一场那份歌单，也不动——那是正当的。清掉只碰队列与播放账，绝不动歌单本身。
   */
  function repairLeakedPartnerQueue() {
    const queue = musicQueue.get();
    const listId = String(queue?.source?.listId ?? "");
    if (!listId) return null;
    const list = musicLists.get(listId);
    if (!list || !list.agentId) return null;
    const together = musicPlayback.get()?.together ?? null;
    if (together?.state === "joined" && together.by === "partner"
      && String(together.listId ?? "") === listId) return null;
    const cleared = musicQueue.clear();
    const playback = musicPlayback.set({
      listId: "", index: 0, trackId: "", playing: false,
      progress: 0, durationMs: 0, lyricsLine: "", lyricsAt: 0, steer: null,
    });
    diagnostics({ event: "music.queue.repaired.partner", listId, state: together?.state ?? "", by: together?.by ?? "" });
    return { queue: cleared, playback, repaired: true };
  }

  /**
   * 收一场 ta 发起的合听（2026-12-05）。
   *
   * 只有队列还是这一场 ta 的那份时才把是她自己的还回去；她中途自己点了歌，
   * 队列已经换成她的了，那就只改状态，谁也不许动。
   */
  function restoreSessionQueueIfNeeded(together) {
    // fromAsk（2026-12-14 晚）：她放歌时 ta 问「我也能一起听吗」那一场，队列本来就是她的，散场不许动。
    const live = together && together.state === "joined" && together.by === "partner" && !together.fromAsk;
    return live && queueIsSessionQueue(musicQueue.get(), together)
      ? restoreSoloQueue({ musicQueue, musicPlayback, solo: musicSolo })
      : null;
  }

  /** 今天每首放了几遍（2026-12-03）：退场门槛靠这本账说话。 */
  const musicPlays = createMusicPlays(ctx.dataDir);
  // 听过的完整版留在盘上，下次点同一首不用再下载一遍。
  const musicCache = createMusicCache(ctx.dataDir);
  // ta 自己那份歌单的生成账（什么时候试过、核对了几首、丢了几首）。
  const musicTasteBook = createMusicTasteBook(ctx.dataDir);

  /**
   * 她在听什么、听到哪一句、在不在邀 ta 一起听（2026-12-01）。
   *
   * 每轮现算。伙伴要的不是一个同步时钟，是她此刻的坐标：
   * 哪首歌、第几句、是不是正放着。之前 `playbackLine()` 写好了却没人用，
   * 所以「一起听」一直只是个空按钮。
   *
   * 三态：invited（她发了邀请、等 ta 答）、joined（在一起听）、
   * declined（ta 拒了，状态留着但不再催）。没邀请时只说她自己在听。
   */
  /**
   * ta 发起的那一场，要放的是 ta 自己歌单里的哪一首（2026-12-02）。
   *
   * 她还没答应的时候队列里没这首歌（队列还是她之前放的东西），
   * 所以得从歌单里直接把那一首捞出来，不然 ta 在注入里看不到自己邀的是哪首。
   */
  function togetherSource(together, trackId) {
    const queue = musicQueue.get();
    if (!queueIsSessionQueue(queue, together)) return "";
    const list = musicLists.get(queue.source.listId);
    const owner = together.fromAsk || together.by === "user" ? "" : together.agentId;
    if (!list || list.agentId !== owner || !list.tracks.some(t => String(t.id) === String(trackId))) return "";
    return (owner ? "你的歌单" : "她的歌单") + (list.name ? "《" + list.name + "》" : "");
  }

  function togetherTrack(together) {
    if (!together || together.by !== "partner" || !together.listId || !together.trackId) return null;
    const list = musicLists.get(together.listId);
    if (!list) return null;
    return list.tracks.find((one) => one.id === together.trackId) ?? null;
  }

  /**
   * 一首歌的「像不像那种俗气改编」（2026-12-03）。
   *
   * 她原话：听到广场舞、DJ 版这种，看名字或听个开头就切了。
   * 判据在 lib/music-judge.js，写死的常量，不交给模型即兴——不然今天讨厌 DJ、
   * 明天又爱听，那种飘移最出戏。这里只把线索递过去，骂不骂、切不切归它自己。
   */
  function dirtHint(track) {
    if (!track) return "";
    let judged = null;
    try { judged = judgeTrack(track); } catch { judged = null; }
    if (!judged || judged.verdict === "clean") return "";
    const what = judged.hits.join("、");
    if (judged.verdict === "dirty") {
      return `这首看名字（${what}）就是一眼你听不下去的那种，不用硬着头皮夸。真不想听就直说，别装着爱听。`;
    }
    return `名字里有点可疑的味道（${what}），真听了不对再说。`;
  }

  /*
   * 队列里留着的那首旧歌，不等于她此刻在听（2026-12-04）。
   *
   * 来处：她下午把《大裂缝》加进队列听了一段就停了，晚上 ta 忽然问「你这会儿在听陈粒的《大裂缝》？」。
   * 病根是下面那行只要队列有 current 就写成「她正在听」——playing、trackId、最后更新时间一概没看，
   * 那首就一直在注入里挂着，挂到半夜还在「正在听」。
   *
   * 现在以播放器上报的那份为准：真在放才说在听；刚停下的说「停在播放器里」；
   * 停久了的整段不给——她根本没在听，ta 不该凭空找个话题。
   */
  const LISTENING_STALE_MS = 20 * 60 * 1000;

  /**
   * 她这会儿真在放的那一首（2026-12-04）。
   *
   * 队列和 dropby 那几本账都只记「排过哪首」「换过哪首」，不记「还开着没」，
   * 拿去判她在不在听，就能把下午那首当现在的事。
   * 所以三处（注入、伙伴自己的对照、要不要邀她一起听）统一走这一个口。
   */
  function herListeningNow() {
    const playback = musicPlayback.get();
    const at = Date.parse(playback.updatedAt ?? "");
    const fresh = Number.isFinite(at) && Date.now() - at <= LISTENING_STALE_MS;
    const playing = fresh && playback.playing === true && Boolean(playback.trackId);
    return { playing, fresh, playback, trackId: playing ? String(playback.trackId) : "" };
  }

  /** 队列里真正对上播放器那一首；对不上就退回队列当前那首。 */
  function nowPlayingTrack(queue, playback) {
    const rows = Array.isArray(queue?.tracks) ? queue.tracks : [];
    const id = String(playback?.trackId || "");
    if (id) {
      const hit = rows.find((one) => String(one.id ?? "") === id);
      if (hit) return hit;
    }
    return queue?.current ?? null;
  }

  function herListeningLine(track, playback, playingNow) {
    const title = String(track.title ?? "");
    const who = track.artists ? `（${track.artists}）` : "";
    // 不带主语：外面统一拼 `${USER_NAME}`，否则名字会被拼两遍（2026-12-04 实测）
    return playingNow
      ? `正在听《${title}》${who}`
      : `把《${title}》${who}停在播放器里，这会儿没在放`;
  }

  function musicContextText(agentId, partnerName = "", playback = musicPlayback.get()) {
    const together = playback.together && playback.together.agentId === agentId ? playback.together : null;
    const invited = together?.state === "invited" ? togetherTrack(together) : null;
    const queue = musicQueue.get();
    const reported = nowPlayingTrack(queue, playback);
    const track = invited ?? reported;
    const state = together?.state ?? "";

    /*
     * 播放器每五秒上报一次进度，所以「最后更新时间」本身也是一条证据：
     * 二十分钟没动静，要么她早停了，要么 App 已经关了、上次那条 playing:true 是残留。
     */
    const reportedAt = Date.parse(playback.updatedAt ?? "");
    const fresh = Number.isFinite(reportedAt) && Date.now() - reportedAt <= LISTENING_STALE_MS;
    const playingNow = fresh
      && playback.playing === true
      && String(playback.trackId || "") === String(reported?.id ?? "");
    if (!track) {
      // 一首都没在放。ta 至少该知道自己手上有没有能邀她的东西。
      if (state === "invited" && together?.by === "partner") {
        return `${USER_NAME}还没回你那条一起听的邀请，别重复发。`;
      }
      return "";
    }

    // 「一起听」那半句自己拼，不让 playbackLine 代劳：它只知道有个 joined，不知道是谁邀的。
    /*
     * 既没在一起听、也不在等她回邀请，那就只剩「她自己在听」这件事可说：
     * 真在放、或者刚刚才停下（二十分钟内）才提；停了很久的整段不给，
     * 否则一首下午听过的歌能在注入里挂到半夜，ta 就会拿它当开场白（2026-12-04 实机）。
     */
    if (!playingNow && !invited && state !== "invited" && !fresh) return "";

    /*
     * 歌词和进度只给在一起听的那一场（2026-12-04 她定的）。
     *
     * 没在一起听时，ta 最多知道她在听哪一首、谁唱的——那是「隔墙听见」，
     * 不该精确到第几句。不然它说得像坐在旁边，她一看状态还是「等 ta 回话」，就对不上了。
     */
    const base = state === "joined"
      ? playbackLine({ ...playback, together: null }, track, {})
      : herListeningLine(track, playback, playingNow);
    if (!base) return "";
    /*
     * 别名也算一条线索（2026-12-03）：官方不给单曲曲风标签，本地实测过，
     * 所以「DJ 版」「慢摇」「remix」这些能看出来的东西就藏在别名和标题里。
     * 只把这个事实交给它，不爱听判断是它自己的事。
     */
    const line = [
      base,
      track.alias ? `这首歌的别名写着「${track.alias}」。` : "",
      dirtHint(track),
    ].join("");

    if (state === "asked") return `${USER_NAME}${line}。你问过能否一起听，正在等她回应。`;
    if (state === "invited" && together.by === "partner") {
      /*
       * 这一支讲的是 ta 自己邀的那首，不是她播放器里的状态。
       * 以前拿同一句「她在听《x》」去套，套到 ta 邀的那首上就是自己打自己。
       * 现在分开：她真在放才提一句，没在放就不提。
       */
      const live = playingNow ? `${USER_NAME}${herListeningLine(reported, playback, true)}。` : "";
      return [
        `你刚把《${track.title}》${track.artists ? `（${track.artists}）` : ""} 发给她听了（这是你自己歌单里的），还等她回一句。`,
        live,
        "那首是你邀的，不是她现在在放的；别重复邀同一首，她没回就当没看见，不要催。",
      ].join("");
    }
    if (state === "invited") {
      return [
        `${USER_NAME}${line}。`,
        "她刚把这首放给你听，还等你一句回话。这一轮请真的用 chahuahui_listen_together 表个态：",
        "想听就 accept，不想听就 decline。光在嘴上说「我跟着听」不算，状态过不去，",
        "她那边会一直看到「等 ta 回话」（2026-12-03 实机就是这样）。可以先说两句再调工具。",
      ].join("");
    }
    if (state === "joined") {
      const source = togetherSource(together, track.id);
      const whose = source ? `这一场放的是${source}` : "按当前队列播放";
      const cuts = Math.max(0, Number(together.cuts) || 0);
      return [
        `${USER_NAME}${line}。`,
        `你们现在是一起听的（${whose}）。`,
        "上面那个「听到哪一句」就是两边共用的坐标，就着那一句接话就行，不用报时。",
        "不想听这首就用 chahuahui_listen_together 的 next 切掉（要指定哪首就用 pick），切的是这一场那份歌单里的歌，不跳到别的歌单去。",
        "一看就是改编舞曲（DJ 版那类）的可以开头就切；其余的先放够一分钟再说，不然叫手抽筋，不叫有主见。",
        cuts >= 3
          ? `这一场你已经切了 ${cuts} 首，到上限了，接下来只能好好听或者自己退出。`
          : `这一场还能切 ${3 - cuts} 首。`,
        "真不想继续听了，想走就自己用 leave，不用等她开口，也不用她批准；走了这一场就散了，回话里用自己的话说一声（为啥走、道个别都行），别悄悄消失。",
        "别拿退出当脾气：只是这一首不对味就先用 next 切，还愿意听就继续陪着；真觉得这一场不想待了再走。",
        "不切也能说：嫌难听就明说，觉得好听就说哪一句好，别每首都要点评。",
      ].join("");
    }
    return `${USER_NAME}${line}。`;
  }
  /**
   * 这位伙伴这会儿在听什么（2026-12-04）。
   *
   * 惰性刷新：她开着 App 才有意义，所以不另起定时器，/partners 每轮顺手看一眼。
   * 睡了就不在听，歌单空了也不在听。
   * 讲清是「分别听」：她点「我也要听」只动她自己的播放器，不碰 together。
   */
  function partnerPlayingFor(agentId) {
    try {
      const settings = store.getPartnerSettings(agentId);
      const awake = !dozingNow(new Date(), settings.sleep).dozing;
      const lists = musicLists.of(agentId);
      const tracks = (Array.isArray(lists) ? lists : [])
        .flatMap((one) => (Array.isArray(one.tracks) ? one.tracks : []));
      const one = partnerPlaying.refresh(agentId, tracks, { awake });
      return one ? { ...one.track, since: one.since } : null;
    } catch {
      return null;
    }
  }

  /**
   * 伙伴自己这会儿在听什么（2026-12-04）。
   *
   * 她问过：ta 应该知道自己当前在听歌吧？——是，不然“我也在听”就成了凭空编的。
   * 只给事实，不催它报幕：聊到就接，别每轮都提。
   */
  function selfMusicContextText(agentId) {
    const one = partnerPlayingFor(agentId);
    const title = String(one?.title ?? "").trim();
    if (!title) return "";
    const parts = [`你桌边这会儿放着《${title}》${one.artists ? `（${one.artists}）` : ""}`];
    const hers = herListeningNow();
    if (hers.playing && String(hers.trackId) === String(one.id)) parts.push("她那边也在放同一首");
    parts.push("这是你自己在听的东西，不用主动报幕；她问起或者聊到歌的时候接一句就行");
    return `${parts.join("，")}。`;
  }

  function isListeningTogetherWith(agentId) {
    const together = musicPlayback.get()?.together;
    return together?.state === "joined" && together.agentId === agentId;
  }

  const imageReferences = createImageReferences(ctx.dataDir);
  let imageQuota = null;
  let imageQuotaError = null;
  try {
    imageQuota = createImageQuota(ctx.dataDir, { getGlobal: () => store.getGlobalSettings(), getPartner: id => store.getPartnerSettings(id) });
  } catch (error) { imageQuotaError = error; }
  // 真实街景素材库：只在生活城市填好、她也授权了之后才会去问 Wikimedia Commons。
  // 网络出口走宿主的 ctx.network.fetch；没有宿主网络能力时它自己安静失败。
  let streetViewLibrary = null;
  try {
    streetViewLibrary = createStreetViewLibrary({
      dataDir: ctx.dataDir,
      fetchImpl: (url, options) => ctx.network.fetch(url, options),
    });
  } catch { /* 街景缓存不可写不影响聊天 */ }
  // 今日穿搭（2026-11-26）：读今天这套；日期对不上、形状坏了或运行账读不到，都当「今天还没定」。
  // 这一层不能抛：一件衣服读不出来，不该把整张照片或整条回复卡住。
  const todayLookOf = (agentId, at = new Date()) => {
    try { return readTodayLook(store.getProactiveState(agentId)?.todayLook, dayKey(at)); }
    catch { return null; }
  };

  function imagePartnerView(agentId) {
    return { ok: true, tier: store.getPartnerSettings(agentId).imageTier, globalTier: store.getGlobalSettings().imageTier,
      usage: imageQuota?.usage(agentId) ?? null,
      // 可用档位由后端给：公开版只有四档，本机开发模式多一个测试档。
      tiers: [...IMAGE_TIERS],
      ...((imageQuotaError || chatImageServiceError) ? { quotaError: (imageQuotaError || chatImageServiceError).message } : {}),
      reference: imageReferences.view(agentId) };
  }

  /**
   * 她今天大致什么样子（心情日盘）。只用在主动消息的背景位。
   * 算不出来就当没有：心情不该把主动那条消息拖垮。
   */
  const moodLineFor = (agentId, now = new Date()) => {
    try {
      const settings = store.getPartnerSettings(agentId);
      const day = store.getTodayMood(agentId, { now, sleepHours: hoursToday(settings?.sleep, now) });
      return moodBrief(day);
    } catch {
      return "";
    }
  };

  /** 今天这份账本身（徽章要看它跟今天贴不贴）。算不出来就回 null。 */
  const moodDayFor = (agentId, now = new Date()) => {
    try {
      const settings = store.getPartnerSettings(agentId);
      return store.getTodayMood(agentId, { now, sleepHours: hoursToday(settings?.sleep, now) });
    } catch {
      return null;
    }
  };

  /**
   * 伙伴自己的生活（2026-12-11）：当天说过、拍过的都算账；旧事只在被问到时才给。
   * 当天账每轮注入，跨天自然作废；档案按她这一句命中才注入。任何一步读不到都回空串，别把整条回复拖垮。
   */
  const lifeTextFor = (agentId, herText = "") => {
    try {
      const day = normalizeLifeDay(store.getProactiveState(agentId)?.lifeDay, dayKey(new Date()));
      let profile = store.getLifeProfile(agentId);
      const picked = pickProfileHits(profile, { text: String(herText ?? "") });
      const touched = picked.ids.length ? touchProfileHits(profile, picked.ids) : profile;
      // 当天账的 hits 得自己涨，否则普通自述永远到不了升级阈值（「我也整了一碗」这句会死在当天）。
      // 只存一次：写回去的就是 dayNow，后面别再拿旧 day 写一遍。
      const dayHit = touchDayHits(day, { text: String(herText ?? "") });
      const dayNow = dayHit.changed ? dayHit.day : day;
      if (dayHit.changed) store.setProactiveState(agentId, { lifeDay: dayNow });
      const promoted = promoteProfileRows(dayNow, touched);
      if (promoted !== profile) store.saveLifeProfile(agentId, promoted);
      return [lifeDayText(dayNow, { person: USER_NAME }), lifeProfileText(picked.rows, { person: USER_NAME })]
        .filter(Boolean).join("\n");
    } catch { return ""; }
  };

  /**
   * 这一栏是从什么时候开始这样的。
   * 旧账里有牌子却没起点：从现在开始算（只补一次），
   * 不补的话，戴再久也永远没有「戴了多久」可报。
   * 2026-12-08：没挂牌子时那一栏摆的是系统默认的「在线」，同样要起点，
   * 否则挂几个月也报不出「挂了多久」，那句“挂久了催一下”就永远说不出口。
   */
  const badgeSinceFor = (agentId) => {
    try {
      const settings = store.getPartnerSettings(agentId);
      if (settings.badgeSince) return settings.badgeSince;
      const at = new Date().toISOString();
      store.setPartnerSettings(agentId, { badgeSince: at });
      return at;
    } catch {
      return null;
    }
  };

  /**
   * 伙伴换了/摘了徽章（2026-12-07）。
   * 换了一块才重算佩戴起点；同一块、或根本没动，就不动账。
   */
  function applyBadgeWear(agentId, marker, now = new Date()) {
    if (!marker?.found) return;
    const settings = store.getPartnerSettings(agentId);
    if (marker.clear) {
      if (settings.badge) {
        // 摘掉之后回到默认的「在线」，从这一刻起算它挂了多久。
        store.setPartnerSettings(agentId, { badge: null, badgeSince: now.toISOString() });
        store.logMoodEvent({ agentId, kind: "badge", key: "摘掉", source: "clear", now });
      }
      return;
    }
    if (!marker.badge) return;
    if (sameBadge(settings.badge, marker.badge)) {
      if (!settings.badgeSince) store.setPartnerSettings(agentId, { badge: marker.badge, badgeSince: now.toISOString() });
      return;
    }
    store.setPartnerSettings(agentId, { badge: marker.badge, badgeSince: now.toISOString() });
    // 换牌子也记一行流水：事后才看得出「牌子挂了多久、什么时候换的」。
    store.logMoodEvent({
      agentId,
      kind: "badge",
      key: badgeText(marker.badge),
      source: marker.badge?.type === "custom" ? "custom" : "common",
      now,
    });
  }

  /**
   * 伙伴自己那侧的气泡装扮（2026-10-28 晚）。
   *
   * 跟着心情日盘走，同款适配时保留数天，一天最多实际换一次。
   * 这里只负责把三样东西凑到一起：今天的日盘、脸上的账、他的 id。
   * 算不出来就回 null（界面就不挂这枚属性，退回原来的取色），
   * 不让外观那边把聊天拖垮。
   */
  const partnerSkinFor = (agentId, now = new Date()) => {
    try {
      const settings = store.getPartnerSettings(agentId);
      const mood = store.getTodayMood(agentId, { now, sleepHours: hoursToday(settings?.sleep, now) });
      const book = store.getPartnerSkinBook(agentId);
      const picked = pickPartnerSkin(book, { mood, now, agentId });
      // 检查日、样式或旧账计时锚点改变才写盘，普通轮询不重复写。
      if (picked.book.dayKey !== book.dayKey || picked.book.skin !== book.skin || picked.book.pickedAt !== book.pickedAt) {
        store.savePartnerSkinBook(agentId, picked.book);
      }
      return picked.skin;
    } catch {
      return null;
    }
  };

  /**
   * 她那侧的气泡：变了就记一笔（带 changedAt），没变什么都没做。
   * 「她换了」这件事得在语境里活几天，所以变化本身写进账；提不提由 ta 自己。
   */
  function syncHerSkin(agentId, now = new Date()) {
    try {
      const herSkin = store.getGlobalSettings().bubbleSkin ?? null;
      if (!herSkin) return { herSkin: null, changed: false };
      const book = store.getSkinChangeBook(agentId);
      if (book.hers.skin === herSkin) return { herSkin, changed: herSkinJustChanged(book, { now }) };
      store.saveSkinChangeBook(agentId, noteHerSkin(book, { skin: herSkin, now }));
      return { herSkin, changed: true };
    } catch {
      // 外观的事搞坏不能把聊天拖垮：失败就当「不知道」。
      return { herSkin: null, changed: false };
    }
  }

  /**
   * 这位伙伴现在挂什么状态徽章（本体 /partners 与手机两条读路径共用这一份算法）。
   *
   * 她醒着表达过的先用她的；睡着时例外（2026-11-30）：睡着是事实，不是 ta 此刻能挑的表达，
   * ta 自己戴的「在线」在她那边会读成「人就在手机旁，怎么不回」，所以一律先摊睡眠，醒来再还回去。
   * 除此之外只认 ta 自己挂的那块牌子；没挂就摊默认的「在线」（2026-12-08）：
   * 后台推的「刚聊完」「有新消息」「忙自己的」用户读不出来源，只当它在抽风；
   * 那一栏又不能空着，所以给一个不撒谎的默认值。
   */
  function partnerBadgeFor(agentId, { thread = null, settings = null, playing = undefined } = {}) {
    const view = thread ?? store.getThread(agentId);
    const partnerSettings = settings ?? store.getPartnerSettings(agentId);
    const lastMessage = view.messages[view.messages.length - 1] ?? null;
    const unread = store.unreadCount(agentId, view);
    const hasHistory = view.messages.some((item) => (
      (item?.role === "user" || item?.role === "assistant")
      && item?.kind !== "action"
      && item?.kind !== "poke"
    ));
    const sleeping = Boolean(dozingNow(new Date(), partnerSettings.sleep).dozing);
    // 听歌是系统按事实摊的（2026-12-17）：睡着 > 一起听 > 自己挑的非默认牌子 > 听歌中 > 默认在线。
    // 两块听歌徽章都不带歌名；ta 自己挂的「有点闷」这类不让听歌顶掉。
    const own = normalizeBadge(partnerSettings.badge);
    const chosen = own && !(own.type === "common" && own.id === "online") ? own : null;
    const together = musicPlayback.get()?.together;
    const joined = Boolean(together && together.state === "joined" && together.agentId === agentId);
    // 只有真用得上听歌徽章时才去刷 ta 那份听歌状态，不白翻。
    const hearing = !sleeping && !joined && !chosen
      ? (playing === undefined ? partnerPlayingFor(agentId) : playing)
      : false;
    const badge = resolvePartnerBadge({ own, sleeping, joined, listening: Boolean(hearing) });
    return { badge, unread, lastMessage, hasHistory };
  }

  /**
   * 邀请消息的统一落法（2026-12-04）：两个方向共用。
   *
   * 文本由结构化的 by/track/list 生成，note 只存进 musicInvite，不再另冒一个气泡；
   * inviteId 与播放账上的那一格是同一个 token，界面拿它对暗号，旧卡就不会误接新一场。
   */
  function appendMusicInvite(agentId, { by = "user", track = null, listId = "", listName = "", inviteId = "" } = {}) {
    const title = String(track?.title ?? "").trim();
    if (!agentId || !track?.id || !title) return false;
    try {
      const fromList = String(listName ?? "").trim();
      const line = by === "partner"
        ? (fromList ? `邀你一起听《${title}》· ta 的《${fromList}》` : `邀你一起听《${title}》`)
        : (fromList ? `邀请一起听《${title}》· 我的歌单《${fromList}》` : `邀请一起听《${title}》`);
      return store.appendMessage(agentId, {
        role: by === "partner" ? "assistant" : "user",
        kind: "music-invite",
        text: line.slice(0, 200),
        ...(by === "partner" ? { proactive: true } : {}),
        musicInvite: {
          by,
          inviteId: String(inviteId ?? ""),
          listId: String(listId ?? ""),
          listName: String(listName ?? "").slice(0, 24),
          track: {
            id: String(track.id ?? ""),
            title: title.slice(0, 120),
            artists: String(track.artists ?? "").slice(0, 120),
            cover: String(track.cover ?? ""),
            durationMs: Number(track.durationMs) || 0,
          },
        },
      });
    } catch {
      return null;
    }
  }

  /**
   * 这位伙伴此刻在放什么，以及那首属于哪张歌单（2026-12-04）。
   * 官方口是 partnerPlayingFor；这里只补上「所属歌单」，供邀请落账与展示用。
   */
  function currentPartnerTrack(agentId) {
    const one = partnerPlayingFor(agentId);
    if (!one?.id) return null;
    const lists = musicLists.of(agentId);
    const list = (Array.isArray(lists) ? lists : [])
      .find((row) => (row?.tracks ?? []).some((track) => String(track.id) === String(one.id))) ?? null;
    return { track: one, listId: list?.id ?? "", listName: list?.name ?? "" };
  }

  // ── ta 主动打过来（2026-12-13）─────────────────────
  //
  // 她定下的几条：频率不进设置页，交给性格与熟悉程度；共享池一天 2 通、一周 7 通；
  // 邀请挂 3 分钟，过了就是没接；她挂断和没接分开记。
  // 这里只负责「问 ta 想不想」和「把那一笔记下来」，接听与挂断在 /call/invite/answer。

  /**
   * 来电挂着的时候不再往聊天里落字（2026-12-14 她指出）。
   *
   * 聊天记录里只该有结果（接通 / 没接 / 被挂断）；响铃时 ta 拨出去想说
   * 那一句挂在账本上（begin 的 note），浮条和接听后的开场白都用它。
   */

  /**
   * 没接成的那一笔（2026-12-14 改）。
   *
   * 原来是另落一条：邀请那条还留着，于是聊天里先是一句「喂，是我。想听听你声音」，
   * 接着才是「来电没人接」——像一句话说到一半没人接。现在把原来那条直接改成结果。
   */
  function appendCallInviteResult(agentId, { token, state }) {
    const value = state === "rejected" ? "rejected" : "missed";
    const line = value === "rejected" ? "来电被她挂断了" : "来电没人接";
    try {
      const row = store.getThread(agentId).messages
        .find((m) => m?.callInvite?.token === token && m?.callInvite?.state === "ringing") ?? null;
      if (row) {
        return store.patchMessage(agentId, row.id, {
          text: line,
          callInvite: { ...row.callInvite, state: value, at: new Date().toISOString() },
        });
      }
      // 找不到原来那条（旧账、或已经改过）才补一条。
      return store.appendMessage(agentId, {
        role: "assistant",
        kind: "call-invite",
        text: line,
        proactive: true,
        form: "word",
        callInvite: {
          token: String(token ?? ""),
          state: value,
          at: new Date().toISOString(),
        },
      });
    } catch { return null; }
  }

  /** 挂着过期的：落一笔没接，别让悬浮条一直等着。 */
  function expireCallInvite(now = new Date()) {
    const expired = callInviteBook.takeExpired(now);
    if (!expired) return null;
    appendCallInviteResult(expired.agentId, { token: expired.token, state: "missed" });
    diagnostics({ event: "call.invite.expired", agentId: expired.agentId });
    return expired;
  }

  /**
   * 她在聊天里开口要的那一通（2026-12-14）。
   *
   * 原来进来电只有后台巡检一道门，ta 自己想起来才拨得出去；她在这边明说
   * 「给我打个电话」，聊天这轮手上没有口子，只能嘴上答应。现在补上：
   * 同一本账、同一条邀请、同一个 /call/invite 浮条，只是上游来源换成了她。
   * 不吃后台那套日/周/间隔限流，但轻的三道留着（见 decideManualCall）。
   */
  function placeCallInvite({ agentId, note = "" } = {}) {
    // 旧一通已经过期但还没人收尾的，先落账（不然会被下一次 begin 盖掉、那条「没人接」就没了）。
    expireCallInvite();
    const decision = decideManualCall({
      enabled: store.getGlobalSettings().callInviteEnabled === true,
      partnerEnabled: store.getPartnerSettings(agentId).callInviteEnabled !== false,
      pending: Boolean(callInviteBook.pending()),
      agent: callInviteBook.snapshot(agentId).agent,
    });
    if (!decision.ok) return { ok: false, reason: decision.reason };
    const token = `callinv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    // 她开口要的那通不占后台共享池：不扣日/周额度，也不刷新 3 小时间隔（2026-12-14 晚修）。
    const begun = callInviteBook.begin(agentId, token, new Date(), note, { countPool: false, source: "manual" });
    if (!begun) return { ok: false, reason: "pending" };
    diagnostics({ event: "call.tool.invite", agentId, token });
    return { ok: true, reason: "ok", token };
  }

  let callInviteTickPromise = null;
  async function runCallInviteTick() {
    if (callInviteTickPromise) return callInviteTickPromise;
    callInviteTickPromise = runCallInviteTickInternal().finally(() => { callInviteTickPromise = null; });
    return callInviteTickPromise;
  }

  async function runCallInviteTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: "focus" };
    expireCallInvite();
    // 开关默认关：她没在设置里打开就不打。这条比什么都优先。
    if (store.getGlobalSettings().callInviteEnabled !== true) return { ok: true, reason: "off" };
    if (callInviteBook.pending()) return { ok: true, reason: "pending" };

    let partners = [];
    try { partners = (await listPartners()).filter((one) => isSettled(one.id)); } catch { return { ok: false, reason: "no-partners" }; }

    for (const partner of partners) {
      const agentId = partner.id;
      const settings = store.getPartnerSettings(agentId);
      if (settings.proactiveEnabled === false) continue;
      // 这一位单独把电话关了（2026-12-14）：全局开着也不轮到 ta。
      if (settings.callInviteEnabled === false) continue;
      // 她忙、刚聊过、睡了：都轮不到来电。跟主动消息共用同一道出站门。
      const gate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
      if (!gate.ok) continue;

      const knowing = store.getKnowing(agentId);
      const relationship = effectiveRelationship(knowing);
      const snap = callInviteBook.snapshot(agentId);
      const decision = decideCallInvite({
        now: new Date(),
        pool: snap.pool,
        agent: snap.agent,
        pending: Boolean(snap.pending),
        relationship,
      });
      if (!decision.ok) continue;
      // 池子还有名额才谈得上抽签；性子与熟悉度都在这一个数里。
      const chance = callChance({ tier: settings.tier, relationship, personality: knowing.personality });
      if (!(Math.random() < chance)) continue;

      let lastUser = null;
      let recentLines = [];
      try {
        const rows = store.peekThread(agentId).messages;
        lastUser = [...rows].reverse().find((m) => m.role === "user" && !m.recalled) ?? null;
        // 打电话前先给 ta 一个由头：最近聊过的几句（跳过通话记录、来电条这些 system 条目）。
        recentLines = rows
          .filter((row) => !row.recalled && !row.kind && (row.role === "user" || row.role === "assistant") && String(row.text ?? "").trim())
          .slice(-8)
          .map((row) => `${row.role === "user" ? "她" : "你"}：${String(row.text).replace(/\s+/gu, " ").trim().slice(0, 120)}`);
      } catch { lastUser = null; recentLines = []; }
      const gapMinutes = lastUser?.at ? (Date.now() - Date.parse(lastUser.at)) / 60000 : null;
      const spec = callInviteSpec({
        lastTalkMinutes: Number.isFinite(gapMinutes) ? gapMinutes : null,
        lastUserLine: lastUser?.text ?? "",
        recentLines,
      });
      let wanted = { call: false, note: "" };
      try {
        wanted = parseCallInviteReply(await askCheap(spec.systemPrompt, spec.userText, 300));
      } catch (error) {
        diagnostics({ event: "call.invite.plan.failed", agentId, error: describeError(error) });
        continue;
      }
      if (!wanted.call) {
        diagnostics({ event: "call.invite.declined", agentId });
        continue;
      }

      const token = `callinv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      // begin 自己挡着「已有一通挂着」：模型那几秒里她开口要了一通的话，这里不覆盖它。
      const begun = callInviteBook.begin(agentId, token, new Date(), wanted.note);
      if (!begun) continue;
      diagnostics({ event: "call.invite.sent", agentId, token });
      // 一轮只打一通：共享池就一个池子，不该同一次巡检里两个人一起拨。
      return { ok: true, sent: [{ agentId, token }] };
    }
    return { ok: true, sent: [] };
  }

  /**
   * ta 主动邀她：进聊天流，不能只在面板里亮一块牌——她可能根本没开面板。
   *
   * 宿主工具和聊天内工具都是这一份（2026-12-03）。
   */
  async function sendTogetherInvite({ agentId, listId = "", listName = "", track, inviteId = "" }) {
    const ok = Boolean(appendMusicInvite(agentId, { by: "partner", track, listId, listName, inviteId }));
    diagnostics({ event: ok ? "music.together.invite.sent" : "music.together.invite.failed", agentId, trackId: String(track?.id ?? ""), inviteId: String(inviteId ?? "") });
    return ok;
  }

  /**
   * 她放歌时那句「我也能一起听吗」（2026-12-14 晚）：有结果了就回填。
   * 她答应 / 拒绝 / 过期之后，把聊天里那条问句改成结果（跟来电结果那条一个道理），
   * 不然聊天记录里永远停在一句没人答的问话上。
   */
  function patchTogetherAskResult(agentId, together, state) {
    const id = String(together?.askMessageId ?? "");
    if (!id) return;
    const suffix = state === "joined" ? "（一起听了）" : state === "declined" ? "（算了）" : "";
    if (!suffix) return;
    try {
      const row = store.getThread(agentId).messages.find((m) => m?.id === id) ?? null;
      if (!row) return;
      const base = String(row.text ?? "").replace(/（一起听了）$/u, "").replace(/（算了）$/u, "");
      if (base.endsWith(suffix)) return;
      store.patchMessage(agentId, id, { text: base + suffix, togetherAsk: { state, at: new Date().toISOString() } });
    } catch { /* 改不上不影响这一场 */ }
  }

  /**
   * 邀出去没人应就让它自己作废（2026-12-04）。
   *
   * 以前没有这一手：ta 邀了，她没点，那一场就永远挂在「等你回话」上，
   * 面板一直写着这句话，ta 也不能再邀（重复邀会被拦）。
   */
  function expireStaleTogether() {
    const current = musicPlayback.get();
    const together = current.together;
    // asked（她放歌时问「我也能一起听吗」）同样会过期（2026-12-14 晚）：她一直不回不能永远挂着。
    if (!together || (together.state !== "invited" && together.state !== "asked")) return current;
    const since = Date.parse(together.since ?? "") || 0;
    if (since && Date.now() - since < INVITE_TTL_MS) return current;
    const next = musicPlayback.set({ together: { ...together, state: "declined", reply: "" } });
    if (together.state === "asked") patchTogetherAskResult(together.agentId, together, "declined");
    diagnostics({ event: "music.together.expired", agentId: together.agentId, by: together.by });
    return next;
  }

  /**
   * ta 自己想起来邀她听歌（2026-12-04）。
   *
   * 她说了：邀不邀不该挂在她手上在不在放歌。所以这条路不看她，看 ta 自己：
   * 给 ta 现在的时刻和此刻在放的那首，问一句「此刻想不想让她听」。
   * planner 只决定邀不邀，不挑歌——邀出去的就是此刻在放的那首。
   *
   * 克制写在账本里（四小时一次、一天两次，2026-12-14 改），
   * 外加三道门：她正在放歌时走「问一句能不能一起听」那条、已经有一场挂着不邀、主动出站的总门。
   * 每轮巡检先掂一把概率，命中了才去问 ta（不然一天问几百次，它很快就腻成不邀）。
   */
  // 她放歌时 ta 问「我也能一起听吗」的账（2026-12-14 晚落盘）：跟邀歌那本一样，重启不清零。
  const togetherAskBook = createTogetherAskBook(ctx.dataDir);
  /** ta 在一起听里自己掂量要不要先走的账（2026-12-15）：每场只掂量一次。 */
  const togetherLeaveBook = createTogetherLeaveBook(ctx.dataDir);

  /** 造一起听工具的那套依赖：tick 与聊天走同一份，不各写一遍。 */
  // 两条入口共用执行、门禁及投递回执。明确约定的曲目不改变播放队列。
  function pendingPartnerInvite(together, agentId) {
    return together?.agentId === agentId && together.by === 'partner' && together.state === 'invited'
      ? togetherInviteId(together) : '';
  }

  async function issueMusicInvite(agentId, title = '', reply = '', replaceInviteId = '', pick = {}) {
    const deps = { ...togetherToolDeps(agentId), replaceInviteId };
    const pickedId = String(pick?.trackId ?? '').trim();
    const pickedTitle = String(pick?.title ?? '').trim();
    let chosen = null;
    // 她点名要的歌优先；其次才是伙伴在 invite 里自己指定的曲目（想邀哪首就真邀哪首）。
    if (replaceInviteId && !title && !pickedId && !pickedTitle) {
      const prior = musicPlayback.get()?.together;
      const lists = musicLists.of(agentId);
      const list = lists.find(row => row.tracks?.some(track => String(track.id) === String(prior?.trackId)));
      const track = list?.tracks.find(item => String(item.id) === String(prior?.trackId));
      if (!track) return { isError: true, text: '之前邀请的歌已不在自己的歌单里，没能重发。' };
      chosen = { track, listId: list.id, listName: list.name };
    }
    if (title) {
      const selected = promisedTrack(title, currentPartnerTrack(agentId), musicLists.of(agentId));
      if (!selected) return { isError: true, text: '自己的歌单里没能唯一确定约好的那首歌，没发出邀请。' };
      chosen = selected;
    }
    // 没指定曲目就用此刻在放的；没在放歌时，核心会从这位伙伴自己的歌单里拿一首，
    // 不用把 ta 的听歌状态硬拉成「正在听」。
    if (chosen) deps.currentPlaying = () => chosen;
    const args = { action: 'invite', reply };
    if (!chosen) {
      if (pickedId) args.trackId = pickedId;
      else if (pickedTitle) args.title = pickedTitle;
    }
    return createTogetherChatTool(deps)({ name: TOGETHER_TOOL_NAME, arguments: args });
  }

  function togetherToolDeps(agentId) {
    return {
      playback: musicPlayback,
      musicLists,
      sendInvite: sendTogetherInvite,
      currentPlaying: currentPartnerTrack,
      musicQueue,
      musicSolo,
      plays: musicPlays,
      judge: { byTitle: judgeByTitle },
      now: () => new Date(),
      day: dayKey(new Date()),
      agentId,
    };
  }

  /**
   * 她在放歌，ta 问一句能不能一起听（2026-12-14）。
   *
   * 她说的：听歌的时候最想有人一起听，但这时候 ta 推自己的歌会打架、也不礼貌，
   * 所以只问一句，她点头才算；一天最多两次，两回之间隔两小时。
   */
  async function maybeAskToJoin(agentId, together) {
    if (together && ["invited", "joined", "asked"].includes(together.state)) {
      return { ok: false, reason: "together" };
    }
    const settings = store.getPartnerSettings(agentId);
    if (settings.proactiveEnabled === false) return { ok: false, reason: "turned-off" };
    const gate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
    if (!gate.ok) return { ok: false, reason: gate.reason };
    const today = dayKey(new Date());
    const book = togetherAskBook.get(agentId);
    const countToday = book.day === today ? book.count : 0;
    if (countToday >= TOGETHER_ASK_DAILY) return { ok: false, reason: "daily-cap" };
    if (book.at && Date.now() - book.at < TOGETHER_ASK_GAP_MS) return { ok: false, reason: "cooldown" };
    const queue = musicQueue.get();
    const track = queue?.current ?? null;
    const trackId = String(track?.id ?? "");
    if (!trackId) return { ok: false, reason: "no-track" };
    const knowing = store.getKnowing(agentId);
    const relationship = effectiveRelationship(knowing);
    const mood = store.getPartnerMood(agentId);
    const busy = workBusyLevel(workBusy, { at: Date.now() });
    const sleeping = Boolean(sleepWindows(settings.sleep, new Date())?.sleeping);
    // 这首它喜不喜欢，粗略地看一眼：在不在 ta 自己歌单、判曲怎么说、今天听了几遍。
    const inPartnerLists = musicLists.of(agentId)
      .some((list) => (list.tracks ?? []).some((one) => String(one.id) === trackId));
    let judged = null;
    try { judged = judgeByTitle(track); } catch { judged = null; }
    const like = likesHerTrack({ inPartnerLists, judged, playsToday: musicPlays.countOf(trackId, today) });

    // 先筛一遍：关系、心情、睡没睡、这首它是不是本来就不爱听。
    // 筛不过就不花模型调用——她说的“不能固定触发”先在这种地方落实。
    const consider = shouldConsiderAsking({ relationship, mood, busy, like, sleeping });
    if (!consider.ok) return { ok: false, reason: consider.reason };

    // 筛过了再问 ta 自己：此刻、这首歌跟你什么关系、你们到哪一步。
    const spec = togetherAskSpec({ track, like, moodId: mood?.moodId ?? "", relationship, busy });
    let wanted = { ask: false, note: "" };
    try {
      wanted = parseTogetherAskReply(await askCheap(spec.systemPrompt, spec.userText, 300));
    } catch (error) {
      diagnostics({ event: "music.together.ask.plan.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "plan" };
    }
    if (!wanted.ask) {
      // 问了但 ta 说不想：也记一笔时间，两小时内不再去烦它（不然每五分钟被问一次）。
      togetherAskBook.stamp(agentId, { at: Date.now(), day: today, count: countToday });
      diagnostics({ event: "music.together.ask.declined", agentId });
      return { ok: false, reason: "declined" };
    }

    const result = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
      // 真发的这一下再核一次：模型/概率那几秒里她可能自己停了歌或开了另一场。
      const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
      if (!finalGate.ok) return { ok: false, reason: finalGate.reason };
      const asked = await createTogetherChatTool(togetherToolDeps(agentId))({
        name: TOGETHER_TOOL_NAME,
        arguments: { action: "ask", reply: wanted.note },
      });
      if (asked.isError) return { ok: false, reason: "ask" };
      // 条带上的按钮她不一定正看着，另留一句话在她聊天里。ta 自己写的那句优先，没写才用模板。
      const track = musicQueue.get()?.current ?? null;
      const title = String(track?.title ?? "").trim();
      const said = String(wanted.note ?? "").trim();
      let askMessageId = "";
      try {
        const row = store.appendMessage(agentId, {
          role: "assistant",
          text: said || (title ? `你在听《${title}》？我也能一起听吗。` : "我也能一起听吗。"),
          proactive: true,
        });
        askMessageId = String(row?.id ?? "");
      } catch { /* 消息没落上不影响这一场 */ }
      // 记住这条问句是哪一条（2026-12-14 晚）：她答应/拒绝/过期之后要回填结果。
      if (askMessageId) {
        const live = musicPlayback.get()?.together;
        if (live && live.state === "asked" && live.agentId === agentId) {
          try { musicPlayback.set({ together: { ...live, askMessageId } }); } catch { /* 记不上就算了 */ }
        }
      }
      return { ok: true, trackId: String(track?.id ?? "") };
    }));
    togetherAskBook.stamp(agentId, {
      at: Date.now(),
      day: today,
      count: countToday + (result.ok ? 1 : 0),
    });
    diagnostics({
      event: result.ok ? "music.together.ask.sent" : "music.together.ask.failed",
      agentId,
      reason: result.ok ? "" : String(result.reason ?? ""),
    });
    return result;
  }

  let togetherLeaveTickPromise = null;
  async function runTogetherLeaveTick() {
    if (togetherLeaveTickPromise) return togetherLeaveTickPromise;
    togetherLeaveTickPromise = runTogetherLeaveTickInternal().finally(() => {
      togetherLeaveTickPromise = null;
    });
    return togetherLeaveTickPromise;
  }

  /**
   * 一起听里，ta 自己掂量要不要先走（2026-12-15）。
   *
   * 她给了 ta 主动挂电话的自主权，一起听这边也照样：聊天里的 leave 随时能走，
   * 就算她没开口，一起听满一会儿后也由 ta 自己想一想还愿不愿意继续。
   * 每场只掂量一次；真不想走了就记下，不反复问。
   */
  async function runTogetherLeaveTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: "focus" };
    const current = expireStaleTogether();
    const together = current?.together ?? null;
    if (!together || together.state !== "joined" || !together.agentId) return { ok: true, reason: "none" };
    const agentId = String(together.agentId);
    const snapshot = togetherNowSnapshot(agentId);
    const decision = togetherLeaveBook.decide(agentId, {
      together,
      sessionId: togetherInviteId(together),
      playing: snapshot.ok && snapshot.playing,
      now: new Date(),
    });
    if (!decision.ok) return { ok: true, reason: decision.reason };
    const gate = autonomousGateNow(agentId, "proactive", { ignoreSleep: true });
    if (!gate.ok) {
      diagnostics({ event: "music.together.leave.gated", agentId, reason: gate.reason });
      return { ok: true, reason: gate.reason };
    }
    if (hasReplyInFlight(agentId)) return { ok: true, reason: "reply-in-flight" };

    let partnerName = agentId;
    try {
      const rows = await listPartners();
      const partner = rows.find((one) => one.id === agentId);
      if (partner?.name) partnerName = partner.name;
    } catch { /* 拿不到名字就先用 id，不妨碍这一次掂量 */ }
    let lastUserLine = "";
    try {
      const last = [...store.peekThread(agentId).messages].reverse().find((row) => row.role === "user" && !row.recalled);
      lastUserLine = String(last?.text ?? "");
    } catch { lastUserLine = ""; }
    const knowing = store.getKnowing(agentId);
    const joinedAt = Date.parse(together.joinedAt ?? together.since ?? "") || Date.now();
    const minutes = Math.max(1, (Date.now() - joinedAt) / 60_000);
    const spec = togetherLeaveSpec({
      partnerName,
      track: snapshot.track ?? nowPlayingTrack(musicQueue.get(), current),
      minutes,
      progress: Number(snapshot.progress ?? current.progress) || 0,
      cuts: Math.max(0, Number(together.cuts) || 0),
      lastUserLine,
      personalityText: togetherInviteBook.personaBrief(knowing.personality, knowing.palette),
      now: new Date(),
    });
    const stamp = threadStamp(agentId);
    let wanted = { leave: false, note: "" };
    try {
      wanted = parseTogetherLeaveReply(await askCheap(spec.systemPrompt, spec.userText, 260));
    } catch (error) {
      diagnostics({ event: "music.together.leave.plan.failed", agentId, error: describeError(error) });
      return { ok: true, reason: "plan-failed" };
    }
    if (!wanted.leave) {
      togetherLeaveBook.mark(agentId, decision.sessionId, "stay");
      diagnostics({ event: "music.together.leave.stay", agentId });
      return { ok: true, reason: "stay" };
    }

    const sent = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
      if (focusCompanion.active()) return { ok: false, reason: "focus" };
      if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
      const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: true });
      if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
      // 模型那几秒里她可能停了歌、换了歌或已经散了这一场：那份旧的就别去退了。
      const live = togetherNowSnapshot(agentId);
      if (!live.ok || live.sessionId !== decision.sessionId || String(live.trackId) !== String(snapshot.trackId)) {
        return { ok: false, reason: "stale" };
      }
      const note = String(wanted.note || "").trim() || "我先退出一起听啦，你慢慢听。";
      const result = await createTogetherChatTool(togetherToolDeps(agentId))({
        name: TOGETHER_TOOL_NAME,
        arguments: { action: "leave", reply: note },
      });
      if (result.isError) return { ok: false, reason: String(result.text ?? "").slice(0, 80) };
      // 退成功之后，在聊天里留一句她自己说的话。
      let speechId = "";
      try {
        const row = store.appendMessage(agentId, { role: "assistant", text: note, proactive: true });
        speechId = String(row?.id ?? "");
      } catch { speechId = ""; }
      return { ok: true, note, speechId };
    }));
    if (sent.ok) togetherLeaveBook.mark(agentId, decision.sessionId, "left");
    diagnostics({
      event: sent.ok ? "music.together.leave.auto.left" : "music.together.leave.auto.failed",
      agentId,
      reason: sent.ok ? "" : String(sent.reason ?? ""),
    });
    if (sent.ok) return { ok: true, left: true, agentId, sessionId: decision.sessionId, speechId: sent.speechId };
    return { ok: false, reason: sent.reason ?? "failed" };
  }

  /**
   * 等她回话期间的自然跟进（2026-12-15）。
   *
   * 按时间或换歌事件选一次：可以发一句，也可以选择沉默；每场绑定 inviteId 落盘，
   * 选过就不再问。门禁与当场状态在花模型调用前、发出前各核一次。
   */
  async function maybeFollowUpTogetherInvite(together) {
    if (!together || together.state !== "invited" || together.by !== "partner" || !together.agentId) {
      return { ok: true, sent: false, reason: "none" };
    }
    const agentId = String(together.agentId);
    const inviteId = togetherInviteId(together);
    if (!inviteId) return { ok: true, sent: false, reason: "no-invite-id" };
    if (togetherInviteBook.followUpSeen(agentId, inviteId)) {
      return { ok: true, sent: false, reason: "already" };
    }
    if (store.getPartnerSettings(agentId).proactiveEnabled === false) {
      return { ok: true, sent: false, reason: "turned-off" };
    }
    const gate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
    if (!gate.ok) {
      diagnostics({ event: "music.together.followup.gated", agentId, inviteId, reason: gate.reason });
      return { ok: true, sent: false, reason: gate.reason };
    }
    if (workBusyLevel(workBusy, { at: Date.now() }) === "heavy") {
      diagnostics({ event: "music.together.followup.gated", agentId, inviteId, reason: "busy" });
      return { ok: true, sent: false, reason: "busy" };
    }

    const now = new Date();
    let threadMessages = [];
    try { threadMessages = store.peekThread(agentId).messages ?? []; } catch { threadMessages = []; }
    const sinceMs = Date.parse(together.since ?? "") || 0;
    const userReplied = sinceMs > 0 && threadMessages.some((m) =>
      m?.role === "user" && !m?.recalled && (Date.parse(m?.at ?? "") || 0) >= sinceMs);
    const playingNow = currentPartnerTrack(agentId);
    const currentTrackId = String(playingNow?.track?.id ?? "");
    const decision = togetherInviteBook.decideFollowUp({
      together,
      agentId,
      inviteId,
      now,
      userReplied,
      currentTrackId,
    });
    if (!decision.ok) {
      if (decision.reason === "expired") expireStaleTogether();
      return { ok: true, sent: false, reason: decision.reason };
    }

    const knowing = store.getKnowing(agentId);
    const invitedTrack = togetherTrack(together);
    const spec = togetherInviteBook.followUpSpec({
      previousNote: together.reply,
      now,
      invitedTrack: invitedTrack ? { ...invitedTrack, id: String(together.trackId ?? "") } : { id: String(together.trackId ?? ""), title: "", artists: "" },
      currentTrack: playingNow?.track ?? null,
      minutesSinceInvite: decision.ageMs / 60000,
      trackChanged: decision.trackChanged,
      personalityText: togetherInviteBook.personaBrief(knowing.personality, knowing.palette),
    });
    const stamp = threadStamp(agentId);
    let wanted = { follow: false, note: "" };
    try {
      wanted = togetherInviteBook.parseFollowUpReply(await askCheap(spec.systemPrompt, spec.userText, 260));
    } catch (error) {
      diagnostics({ event: "music.together.followup.plan.failed", agentId, inviteId, error: describeError(error) });
      return { ok: true, sent: false, reason: "plan" };
    }
    if (!wanted.follow || !wanted.note) {
      togetherInviteBook.markFollowUp(agentId, inviteId, { outcome: "silent" });
      diagnostics({ event: "music.together.followup.silent", agentId, inviteId });
      return { ok: true, sent: false, reason: "silent" };
    }

    const sent = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
      if (focusCompanion.active()) return { ok: false, reason: "focus" };
      if (workBusyLevel(workBusy) === "heavy") return { ok: false, reason: "busy" };
      const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
      if (!finalGate.ok) return { ok: false, reason: finalGate.reason };
      if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) {
        return { ok: false, reason: "reply-in-flight" };
      }
      const live = expireStaleTogether().together ?? null;
      if (!live || live.state !== "invited" || live.by !== "partner"
        || String(live.agentId ?? "") !== agentId || togetherInviteId(live) !== inviteId) {
        return { ok: false, reason: "changed" };
      }
      const liveSince = Date.parse(live.since ?? "") || 0;
      const answered = liveSince > 0 && (store.peekThread(agentId).messages ?? []).some((m) =>
        m?.role === "user" && !m?.recalled && (Date.parse(m?.at ?? "") || 0) >= liveSince);
      if (answered) return { ok: false, reason: "answered" };
      const liveTrackId = String(currentPartnerTrack(agentId)?.track?.id ?? "");
      if (liveTrackId !== currentTrackId) return { ok: false, reason: "track-changed" };
      try {
        const row = store.appendMessage(agentId, {
          role: "assistant",
          text: wanted.note,
          proactive: true,
        });
        return row ? { ok: true, messageId: String(row.id ?? "") } : { ok: false, reason: "append-failed" };
      } catch {
        return { ok: false, reason: "append-failed" };
      }
    }));
    if (sent.ok) {
      togetherInviteBook.markFollowUp(agentId, inviteId, { outcome: "sent" });
      diagnostics({ event: "music.together.followup.sent", agentId, inviteId });
      return { ok: true, sent: true, agentId, inviteId };
    }
    diagnostics({ event: "music.together.followup.failed", agentId, inviteId, reason: String(sent.reason ?? "") });
    return { ok: true, sent: false, reason: String(sent.reason ?? "") };
  }

  let togetherInviteTickPromise = null;
  async function runTogetherInviteTick() {
    if (togetherInviteTickPromise) return togetherInviteTickPromise;
    togetherInviteTickPromise = runTogetherInviteTickInternal().finally(() => {
      togetherInviteTickPromise = null;
    });
    return togetherInviteTickPromise;
  }

  async function runTogetherInviteTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: "focus" };
    const current = expireStaleTogether();
    const together = current.together ?? null;
    // 她真在放才叫「在听」；队列里留着旧歌不算（2026-12-04）。
    const herPlaying = herListeningNow().playing;

    // 还挂着等回话的那场：按时间/换歌事件选一次可沉默的跟进，不要每次巡检都催。
    const followed = await maybeFollowUpTogetherInvite(together);
    if (followed.sent) {
      return { ok: true, agentId: followed.agentId, inviteId: followed.inviteId, followed: true };
    }

    let partners = [];
    try {
      partners = (await listPartners()).filter((one) => isSettled(one.id));
    } catch {
      return { ok: false, reason: "no-partners" };
    }

    // 她在放歌：这时候不该邀她听我的（两头同时放会打架，也不礼貌），
    // 只问一句「我也能一起听吗」（2026-12-14）。
    if (herPlaying) {
      for (const partner of partners) {
        const asked = await maybeAskToJoin(partner.id, together);
        if (asked.ok) return { ok: true, agentId: partner.id, asked: true };
      }
      return { ok: true, reason: "her-listening" };
    }

    for (const partner of partners) {
      const agentId = partner.id;

      const book = togetherInviteBook.decide(agentId, { together, playing: herPlaying });
      if (!book.ok) continue;
      // 主动出站的总门：她忙、刚聊过、睡了，都轮不到这件事。
      const gate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
      if (!gate.ok) {
        diagnostics({ event: "music.together.invite.gated", agentId, reason: gate.reason });
        continue;
      }
      // 先掂一把概率（2026-12-14）：每五分钟问一次它「要不要邀」，一天几百次，
      // 它会很快腻成「不邀」，所以她一次都没接到过。命中才花这次模型调用。
      const inviteSettings = store.getPartnerSettings(agentId);
      const inviteKnowing = store.getKnowing(agentId);
      const chance = togetherInviteChance({
        tier: inviteSettings.tier,
        relationship: effectiveRelationship(inviteKnowing),
        personality: inviteKnowing.personality,
      });
      if (!(Math.random() < chance)) continue;

      let lastUser = null;
      try {
        lastUser = [...store.peekThread(agentId).messages].reverse().find((m) => m.role === "user") ?? null;
      } catch { lastUser = null; }
      const gapMinutes = lastUser?.at ? (Date.now() - Date.parse(lastUser.at)) / 60000 : null;

      // planner 只决定「邀不邀」：邀的是 ta 此刻在放的那首，不挑。
      const currentTrack = currentPartnerTrack(agentId);
      const currentTrackId = String(currentTrack?.track?.id ?? "");
      if (!currentTrackId) continue;
      // 最近邀过的那首先不重复（账本里的 recentTracks 之前一直没人用）。
      if (togetherInviteBook.recentTracks(agentId).includes(currentTrackId)) continue;
      const spec = togetherInviteSpec({
        partnerName: partner.name ?? agentId,
        // 以前把 { track, listId, listName } 整个递进去，提示词读不到歌名，总写「你这会儿没在放歌」（2026-12-14 晚修）。
        currentTrack: currentTrack?.track ?? null,
        lastTalkMinutes: Number.isFinite(gapMinutes) ? gapMinutes : null,
        lastUserLine: lastUser?.text ?? "",
        personalityText: togetherInviteBook.personaBrief(inviteKnowing.personality, inviteKnowing.palette),
      });

      const stamp = threadStamp(agentId);
      let wanted = { invite: false, note: "" };
      try {
        const raw = await askCheap(spec.systemPrompt, spec.userText, 400);
        wanted = parseTogetherInviteReply(raw);
      } catch (error) {
        diagnostics({ event: "music.together.invite.plan.failed", agentId, error: describeError(error) });
        continue;
      }
      if (!wanted.invite || !String(wanted.note ?? "").trim()) {
        diagnostics({ event: "music.together.invite.declined", agentId });
        continue;
      }

      const sent = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
        // 真发的这一下再核一次：模型那几秒里她可能自己开了口或换了歌。
        if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
        const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: false });
        if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
        // 邀的是此刻在放的那首：这里再取一次，模型那几秒里换了歌就这一轮先不邀。
        const playingNow = currentPartnerTrack(agentId);
        if (!playingNow?.track?.id) return { ok: false, reason: "not-playing" };
        if (String(playingNow.track.id) !== currentTrackId) return { ok: false, reason: "track-changed" };

        const result = await createTogetherChatTool(togetherToolDeps(agentId))({
          name: TOGETHER_TOOL_NAME,
          arguments: { action: "invite", reply: wanted.note },
        });
        if (result.isError) return { ok: false, reason: String(result.text ?? "").slice(0, 80) };
        const live = musicPlayback.get()?.together ?? null;
        const liveId = togetherInviteId(live);
        const cardDelivered = Boolean(live && live.state === "invited" && live.by === "partner"
          && String(live.agentId ?? "") === agentId && liveId
          && store.peekThread(agentId).messages.some((m) => m?.kind === "music-invite"
            && m.musicInvite?.by === "partner" && String(m.musicInvite?.inviteId ?? "") === liveId));
        if (!cardDelivered) return { ok: false, reason: "not-delivered" };
        togetherInviteBook.markSent(agentId, playingNow.track.id);
        // 邀请真的发进聊天之后，才把 ta 自己写的那句话补成一条消息。
        let speechId = "";
        try {
          const row = store.appendMessage(agentId, {
            role: "assistant",
            text: wanted.note,
            proactive: true,
          });
          speechId = String(row?.id ?? "");
        } catch { speechId = ""; }
        if (!speechId) return { ok: false, reason: "speech-append-failed" };
        return { ok: true, trackId: playingNow.track.id, inviteId: liveId, speechId };
      }));

      diagnostics({
        event: sent.ok ? "music.together.invite.auto.sent" : "music.together.invite.auto.failed",
        agentId,
        trackId: sent.ok ? String(sent.trackId ?? "") : "",
        inviteId: sent.ok ? String(sent.inviteId ?? "") : "",
        reason: sent.ok ? "" : String(sent.reason ?? ""),
      });
      if (sent.ok) return { ok: true, agentId, trackId: sent.trackId };
    }

    return { ok: true, reason: "none" };
  }

  try { registerPersonalityTool(ctx, { store, listPartners }); }  catch { ctx.logger?.error?.("[chahuahui] 性格档案工具注册失败，其余功能继续装载"); }
  // 一起听的口（宿主那份）：她点了邀请，ta 靠这个答 accept / decline；ta 也能用 invite 反过来邀她。
  try {
    registerListenTogetherTool(ctx, {
      playback: musicPlayback,
      musicLists,
      currentPlaying: currentPartnerTrack,
      sendInvite: sendTogetherInvite,
      musicQueue,
      musicSolo,
    });
  } catch { ctx.logger?.error?.("[chahuahui] 一起听工具注册失败，其余功能继续装载"); }
  // 凭据仅供B站内部请求，公开状态不带凭据，且不进入设置、诊断或模型上下文。
  // 扫码登录只保存经nav验证的SESSDATA；现有读写函数使用Windows DPAPI，网络未知时保留。
  const videoLoginManager = createVideoLogin({
    onDiagnostic: diagnostics,
    fetcher: (url, options) => ctx.network?.fetch
      ? ctx.network.fetch(url, options) : Promise.reject(new Error("network-unavailable")),
    loadCredential: () => readVideoCredential(ctx.dataDir),
    saveCredential: (cookie) => {
      const match = /^SESSDATA=([^;]+)$/u.exec(cookie);
      return writeVideoCredential(ctx.dataDir, { sessdata: match?.[1] ?? "" });
    },
    clearCredential: () => clearVideoCredential(ctx.dataDir),
  });
  async function videoLogin(options) {
    const state = await videoLoginManager.status(options);
    return { ...state, ok: state.status === "loggedIn", cookie: await videoLoginManager.getCookie() };
  }
  /**
   * B 站那几个接口（video-source 那一套）要的是一个 fetch 函数，
   * 不是 ctx.network 那个对象。两套形状，别混着传——
   * 传错了那边的报错是「网络能力不可用」，看起来像没网络，其实只是形状不对。
   */
  const biliFetcher = (network) => (url, options) => network.fetch(url, options);
  // 她递过来的视频：同一条消息可能会被重跑（语音风险重试、模型空包重试），
  // 材料取一次就够，不要因为重试再发一遍网络请求。十分钟内同一段文本直接复用。
  const inboundVideoCache = new Map();
  function cachedInboundVideo(key, produce) {
    const hit = inboundVideoCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return Promise.resolve(hit.value);
    const work = produce();
    work.then((value) => {
      // 失败或超时不缓存：下一轮还得能再试一次。
      if (!value?.ok) return;
      inboundVideoCache.set(key, { at: Date.now(), value });
      // 别让这张表长成漏子：只留最近八条。
      while (inboundVideoCache.size > 8) inboundVideoCache.delete(inboundVideoCache.keys().next().value);
    }).catch(() => { /* 失败不缓存，下一轮还能再试 */ });
    return work;
  }
  function videoPartnerEnabled(agentId) {
    return isValidPartnerId(agentId) && store.getPartnerSettings(agentId).videoSharingEnabled === true
      && videoShareLimit(store.getGlobalSettings().videoShareMaxPerDay) > 0;
  }
  // 同一登录失效事件全局每天最多提醒一次，伙伴拒绝开口后安静六小时。
  function videoNoticeDue(login, now = new Date()) {
    return videoLoginNoticeDue(login, store.getGlobalRuntime().videoLoginNotice, now);
  }
  function videoQuota(now = new Date()) {
    // __LAB_BUDGET_20261028__ 实验期取「用户设置」与配比表里较小的那个，她自己调低照样生效。
    const limit = videoShareEffectiveMaxPerDay(store.getGlobalSettings().videoShareMaxPerDay);
    return videoQuotaAvailable(store.getGlobalRuntime().videoShares, limit, dayKey(now));
  }
  /**
   * B站分享每天真正能发几条（2026-11-25）。
   *
   * 与实际执行同源：用户自己设的上限、配比表里的条数，取小的那个。
   * 设置页拿到的就是这个值——页面显示的条数与真发出去的条数必须一致。
   */
  function videoShareEffectiveMaxPerDay(setting = store.getGlobalSettings().videoShareMaxPerDay) {
    const shared = videoShareLimit(setting);
    return LAB_BUDGET.capDailyQuota ? Math.min(shared, LAB_BUDGET.video) : shared;
  }
  /**
   * 新闻每天的天（2026-10-20）。跟视频分开记：视频一天最多 5 条是「她想刷就刷」，
   * 新闻是主动插进来的，一天两条封顶，再多就变成推送了。
   */
  const newCityDiscoveryEpoch = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // 发现候选的纪元按伙伴分开记（2026-11-24）：一个人换城不该把别人的旧候选一起作废。
  // 没有条目就是这位伙伴这一轮才第一次用——当场发一个，跟以前装载时发的那一个等价。
  const cityDiscoveryEpochs = new Map();
  function cityDiscoveryEpochFor(agentId) {
    const key = String(agentId ?? "");
    let epoch = cityDiscoveryEpochs.get(key);
    if (!epoch) {
      epoch = newCityDiscoveryEpoch();
      cityDiscoveryEpochs.set(key, epoch);
    }
    return epoch;
  }
  /** 这位伙伴的城市设置真变了才换纪元：关掉再打开、A→B→A 也换，途中的旧候选全部对不上。 */
  function bumpCityDiscoveryEpoch(agentId) {
    cityDiscoveryEpochs.set(String(agentId ?? ""), newCityDiscoveryEpoch());
  }
  /**
   * 这位伙伴此刻生效的城市（2026-11-24）。
   *
   * 伙伴自己设过的用伙伴的；没设过的沿用旧的全局设置，直到这位伙伴自己覆盖。
   * 显式把 lifeCityCode 设成 null，就是这位伙伴没有生活城市——不回退全局。
   */
  function effectiveCityFor(agentId) {
    const partner = agentId ? store.getPartnerSettings(agentId) : {};
    return effectiveLifeCity(partner, store.getGlobalSettings());
  }
  /**
   * 辅助识图配置只认全局这一份（2026-11-25）。
   *
   * 伙伴自己那份旧的还留在数据里，但不生效、也不覆盖全局；
   * 更不会在全局空着的时候被偷偷提升成全局——全局没配就是没配。
   * 原生看图那条路不归这里管：伙伴自己的聊天模型能不能看图，仍按聊天模型目录算。
   */
  function globalVision() {
    return globalVisionConfig(store.getGlobalSettings().vision);
  }

  /** 辅助听音也只认全局这一份，跟识图同一条规矩。 */
  function globalAudio() {
    return globalAudioConfig(store.getGlobalSettings().audioUnderstanding);
  }

  /** 听音能不能用，以及能不能再听一首。两个都得成立才会真去听。 */
  function audioReady() {
    return canUnderstandAudio(store.getGlobalSettings().audioUnderstanding);
  }
  // 三档“变没变”：只有真变了才动对应的旧东西，别为了保险把不相干的一并撤掉。
  function cityDiscoveryChanged(before, after) {
    return before.city !== after.city || String(before.code ?? "") !== String(after.code ?? "")
      || before.discoveries !== after.discoveries;
  }
  function cityStreetViewChanged(before, after) {
    return before.city !== after.city || String(before.code ?? "") !== String(after.code ?? "")
      || before.streetView !== after.streetView;
  }
  function cityDraftsChanged(before, after) {
    return before.city !== after.city || String(before.code ?? "") !== String(after.code ?? "")
      || before.illustrations !== after.illustrations || before.discoveries !== after.discoveries;
  }
  /**
   * 这位伙伴的城市设置变了：只撤她自己的发现候选、街景素材与待分享旧稿。
   * 别人的队列和缓存一概不碰——她们的城没变，稿子就还作数。
   */
  function applyPartnerCityChange(agentId, before, after) {
    if (cityDiscoveryChanged(before, after)) bumpCityDiscoveryEpoch(agentId);
    if (cityStreetViewChanged(before, after)) {
      streetViewLibrary?.release({ agentId });
      diagnostics({ event: "streetview.partner-released", agentId, city: after.city, consent: after.streetView });
    }
    if (!cityDraftsChanged(before, after)) return;
    try {
      let referenceId = "";
      try { referenceId = imageReferences.current(agentId)?.id ?? ""; } catch { referenceId = ""; }
      store.savePendingShares(agentId, dropStalePendingShares(store.getPendingShares(agentId), {
        referenceId,
        cityCode: String(after.code ?? ""),
        // 城市插画那一档：她自己关掉了插画或同城发现，这类稿子就不再适用。
        cityIllustration: after.illustrations === true && after.discoveries === true,
        // 表情稿还要看源图状态：不传这张表会被当成“源图不在手”整批误删。
        sourceStates: pendingShareSourceStates(partnerAttachmentMetas(agentId), store.getThread(agentId).messages),
      }));
    } catch (error) {
      diagnostics({ event: "pending-share.release.failed", agentId, error: describeError(error) });
    }
  }
  /** 同城发现：按这位伙伴自己的城市来。key 里带着城市与代码，换城即换 key，旧候选自然作废。 */
  function activeCityDiscovery(agentId) {
    const city = effectiveCityFor(agentId);
    return city.discoveries && city.city ? { city: city.city, code: String(city.code ?? ""), key: `${cityDiscoveryEpochFor(agentId)}:${city.city}:${String(city.code ?? "")}` } : null;
  }
  function localNewsCurrent(row, agentId) {
    return !row?.localKey || row.localKey === activeCityDiscovery(agentId)?.key;
  }
  function newsQuota(now = new Date()) {
    const shared = newsShareLimit(store.getGlobalSettings().newsShareMaxPerDay);
    // __LAB_BUDGET_20261028__ 同上。
    const limit = LAB_BUDGET.capDailyQuota ? Math.min(shared, LAB_BUDGET.news) : shared;
    return newsQuotaAvailable(store.getGlobalRuntime().newsShares, limit, dayKey(now));
  }
  // App service 注册是入口登记，不在装载期请求宿主数据或调用模型；能力未授权时茶话会本体仍照常加载。
  try {
    registerTavernImportService(ctx, store, diagnostics);
  } catch (error) {
    diagnostics({ event: "tavern-import.registration.failed", error: describeError(error) });
  }

  const focusCompanion = createFocusCompanion({ ctx, diagnostics,
    listPartners: async () => (await listPartners()).filter(row => isSettled(row.id)).map(row => ({ id: row.id, name: row.name || row.id })),
    // 陪读头像与 /avatar/:agentId 共用同一份判定，别处改规则时这里跟着走。
    partnerAvatar: async (agentId) => {
      const partner = (await listPartners()).find(row => row.id === agentId && isSettled(row.id));
      return partner ? resolvePartnerAvatar(agentId) : null;
    },
    send: sendFocusReminder,
  });

  async function sendFocusReminder({ active, kind, session, ownMessageId, isCurrent }) {
    await loadUserName();
    const agentId = active.companionId;
    const partner = (await listPartners()).find(row => row.id === agentId && isSettled(row.id));
    if (!partner || !isCurrent()) return false;
    const knowing = store.getKnowing(agentId);
    const persona = await getPersona(agentId);
    const spec = focusReminderSpec({ active, kind, session, userName: USER_NAME });
    // 只读陪读者自己的线程；投影掉附件、引用与其他元数据，不拼任何别人的正文。
    const ownMessages = store.getThread(agentId).messages;
    // 开场、收尾、走神三种提醒都不带上一轮的聊天正文。
    // 开场读到上一轮就会拿客套当前开场白；收尾读到上一轮就会把刚聊完的话题再捡一遍
    // （2026-10-14 实机：她在专注里说了「知道了知道了」，自己已经接过，计时一到又拿这句打趣了一遍）。
    // 走神提醒的场面话本就声明“不知道聊天内容”，喂正文反而自相矛盾。
    // 只有真在回她哪句时（reply，带 ownMessageId）才按那条往回给全。
    const HISTORY_LIMIT = { start: 0, distracted: 0, end: 0 };
    const visible = ownMessages.filter(row => ['user', 'assistant'].includes(row.role) && !row.recalled
      && !['action', 'poke', 'tavern-opening'].includes(row.kind));
    // 找不到那条就不能当成“从头给全”：那等于把整段历史又漏回去。
    const replyEnd = ownMessageId ? visible.findIndex(row => row.id === ownMessageId) + 1 : 0;
    const count = ownMessageId ? replyEnd : (HISTORY_LIMIT[kind] ?? 2);
    // count 为 0（开场）时要真的给空，slice(0) 是“从头给全”，那正好是反的。
    const ownRows = (count > 0 ? visible.slice(-count) : [])
      .map(row => ({ role: row.role, text: String(row.text || '').slice(0, 300), at: row.at }));
    // 陪读提醒也是 ta 开口，跟普通回复共用同一块钟表：没有它，ta 不知道现在是早上还是深夜，
    // 早上会说晚安、深夜会说早安（2026-10-14 实机）。
    const timeText = timeBlock({ now: new Date(), messages: ownMessages, userName: USER_NAME,
      sleep: store.getPartnerSettings(agentId).sleep });
    const ownMessageCurrent = () => !ownMessageId || store.getThread(agentId).messages.findLast(row => row.role === 'user' && !row.recalled)?.id === ownMessageId;
    if (!ownMessageCurrent()) return 'stale';
    const messages = [{ role: 'user', content: `【场景背景，非对方发言】\n${spec.user}` },
      ...threadToMessages(ownRows, ownRows.length, { userName: USER_NAME })];
    const systemPrompt = [renderPersona(persona, { partnerName: partner.name, userName: USER_NAME, nameFallback: true }),
      timeText,
      buildKnowingText({ disclosure: disclosureRatio(effectiveRelationship(knowing)), personality: knowing.personality,
        hobbies: knowing.hobbies, recognition: knowing.recognition, palette: knowing.palette, userName: USER_NAME }),
      relationshipNote(effectiveRelationship(knowing), knowing.relationSeed), teaseTextFor(agentId, knowing), spec.system].filter(Boolean).join('\n\n');
    const catalog = await ctx.models.list();
    const choice = resolveModelChoice(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model, agentRef: await agentDefaultModel(agentId) });
    if (!isCurrent() || !ownMessageCurrent()) return 'stale';
    const generated = await generateReply(ctx, { systemPrompt, messages,
      diagnostics, maxTokens: 900, catalog, modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
      retryDelaysMs: [], allowUtilityFallback: false, usageTag: { agentId, kind: "chat" } });
    if (!isCurrent() || !ownMessageCurrent()) return 'stale';
    // 这条路径不经过 splitReply，模型照抄历史消息的【日期 时间】前缀没人摘（2026-10-14 实机）。
    const text = stripTimeHeader(cleanVoice(parseChatImage(generated.text).text, 'voice'));
    if (!text) return false;
    // 陪读消息也切成气泡：普通回复走 splitReply，不走的话它永远一坨一泡，界面上比别人的粗一档。
    const bubbles = splitReply(text);
    if (!bubbles.length) return false;
    const stored = appendPartnerMessage(agentId, { role: 'assistant', text, bubbles,
      focusReminder: { sessionId: active.id, kind }, ...(ownMessageId ? { repliedTo: ownMessageId } : {}), via: generated.via });
    if (!stored) return false;
    if (ownMessageId) store.markUserMessagesRead(agentId, new Date().toISOString(), { throughId: ownMessageId });
    void announceArrival(agentId, partner.name);
    return true;
  }

  function recordPartnerStickerUsage(agentId, bubbles, sentAt = new Date().toISOString()) {
    const list = Array.isArray(bubbles) ? bubbles : [];
    const ids = [...new Set(list
      .filter((piece) => isStickerBubble(piece))
      .map((piece) => piece.slice("\u0001stk:".length))
      .filter(Boolean))];
    for (const stickerId of ids) {
      recordStickerUsage(ctx.dataDir, { stickerId, partnerId: agentId, sentAt });
    }
  }

  /**
   * 页面里写死的那个版本号。
   * 上面那个哈希是后端算的，页面旧了它照样会把新值显示出来，证明不了她眼前是哪一版；
   * 这个号写在页面源码里，两边对不上就说明 webview 里那一页还没更新。
   */
  function settingsUiBuild() {
    try {
      const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui", "settings.html");
      return fs.readFileSync(file, "utf8").match(/const UI_BUILD = "([^"]+)"/u)?.[1] || "unknown";
    } catch {
      return "unknown";
    }
  }

  /**
   * 生图设置就两格：跟哪家的哪个模型。两格都空就是跟随 Hana 当前设置，
   * 那是绝大多数人该选的那个。这里没有任何密钥：用的是宿主里已经登录好的账号。
   */
  function normalizeImageModelPatch(value) {
    const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      provider: String(raw.provider ?? "").trim().slice(0, 80),
      model: String(raw.model ?? "").trim().slice(0, 80),
    };
  }

  function globalSettingsView() {
    const global = store.getGlobalSettings();
    const maskVoice = (config) => config ? { ...config, apiKey: config.apiKey ? "********" : "" } : null;
    const activeModel = global.voiceModel || {};
    // 生图配置同样只回一个星号，Key 本身不出服务端。
    const imageModel = normalizeImageModelPatch(global.imageModel);
    return {
      ...global,
      // 设置页自报构建号：webview 可能拿着缓存的旧页面，对不上时页面自己会把提示露出来。
      settingsUiBuild: settingsUiBuild(),
      voiceModel: maskVoice(activeModel),
      voiceProfiles: Object.fromEntries(Object.entries(global.voiceProfiles || {}).map(([id, profile]) => [id, { ...profile, config: maskVoice(profile.config) }])),
      // 少一个必填项就等于一条也合成不出来；设置页直接把这件事说清楚。
      // 原生 TTS 协议本来就没有模型名，不能拿它当缺项，否则一存就报「合成不出来」。
      voiceReady: Boolean(activeModel.baseUrl && activeModel.apiKey && (activeModel.model || activeModel.protocol === "tts")),
      // 系统加密用不上时 Key 就是明文躺着，界面得如实说，不能让她以为已经加密。
      voiceKeyEncrypted: isProtectedKey(activeModel.apiKey),
      // 生图：只回两格选择，没有密钥可言；能不能用看宿主那扇门开没开。
      imageModel,
      imageRatios: HOST_IMAGE_RATIOS,
      imageQualities: HOST_IMAGE_QUALITIES,
      // 辅助听音：Key 只回一个星号；今天听了几首、还剩几首也一并报给她。
      audioUnderstanding: {
        ...globalAudio(),
        apiKey: globalAudio().apiKey ? "********" : "",
        presets: AUDIO_PRESETS.map(({ id, label, baseUrl, model }) => ({ id, label, baseUrl, model })),
        keyEncrypted: isProtectedKey(globalAudio().apiKey),
        quota: audioQuota.usage(),
        ready: audioReady(),
        defaultPerDay: DEFAULT_AUDIO_PER_DAY,
      },
      // 她发语音时用哪条转写模型：Key 同样只回一个星号。
      voiceTranscript: {
        ...normalizeTranscriptConfig(global.voiceTranscript),
        apiKey: normalizeTranscriptConfig(global.voiceTranscript).apiKey ? "********" : "",
        keyEncrypted: isProtectedKey(normalizeTranscriptConfig(global.voiceTranscript).apiKey),
        customReady: customTranscriptReady(global.voiceTranscript),
      },
      // 网易云：cookie 只回星号，昵称存着就直接给她看，不用每次重验。
      music: {
        hasCookie: Boolean(global.music?.cookie),
        cookie: global.music?.cookie ? "********" : "",
        cookieEncrypted: isProtectedKey(global.music?.cookie),
        status: global.music?.status || "",
        nickname: global.music?.nickname || "",
        checkedAt: global.music?.checkedAt || null,
        lastError: global.music?.lastError || null,
      },
      // 生图档位由后端给：公开版只有四档，本机开发模式会多一个测试档。
      // 测试档的数值只在本机出现，页面不硬编码它，免得数字跟着源码一起发布。
      imageTiers: [...IMAGE_TIERS],
      imageTierLimits: { ...GLOBAL_IMAGE_LIMITS },
      devTools: devToolsFlag,
      // 搜索增强：Key 不回传页面，只给「存没存」「这个月用了多少次」。
      searchEnhancement: {
        engine: global.searchEnhancement?.engine || "bing",
        // 搜索顺序：第一家就是现在走的那家，后面依次降级；默认搜索一定在名单里（兜底）。
        order: normalizeSearchOrder(global.searchEnhancement?.order ?? [global.searchEnhancement?.engine ?? "bing"]),
        engines: listSearchEngines().map((spec) => ({
          id: spec.id,
          label: spec.label,
          keyRequired: spec.keyRequired,
          keyHint: spec.keyHint,
          hasKey: Boolean(global.searchEnhancement?.keys?.[spec.id]),
          // 系统加密用不上时会退回本机锁：她得知道这把 Key 的保护范围到哪儿为止。
          keyEncrypted: isProtectedKey(global.searchEnhancement?.keys?.[spec.id] || ""),
        })),
        states: global.searchEnhancement?.states || {},
        usageThisMonth: usageCount(global.searchEnhancement?.usage),
        usageByEngine: global.searchEnhancement?.usageByEngine || {},
      },
      // B站分享今天真正能发几条：与实际执行同一个口径（用户设置与配比表取小的）。
      videoShareEffectiveMaxPerDay: videoShareEffectiveMaxPerDay(global.videoShareMaxPerDay),
      // 新闻今天真正能发几条：同样按实际执行的口径报给她，不让设置页的数字说了不算。
      newsShareMaxPerDay: global.newsShareMaxPerDay,
      effectiveUserName: USER_NAME,
      myActionTail: actionTailFromTemplate(readMyTemplateEntry(global)),
    };
  }

  /**
   * 旧结构里那把单独的 Key 可能还是明文：加密搬进 keys.tavily，顺手丢掉旧字段。
   * 三条路都会经过这里（聊天、保存、测试），任何一次写盘都不会让明文留在文件里。
   */
  async function migrateLegacySearchKey() {
    const saved = store.getGlobalSettings().searchEnhancement || {};
    if (!saved.legacyApiKey) return saved;
    const plain = String(saved.legacyApiKey);
    const stored = plain ? await protectKey(plain) : "";
    const fresh = store.getGlobalSettings().searchEnhancement || {};
    const { legacyApiKey, ...rest } = fresh;
    const next = stored ? { ...rest, keys: { ...(rest.keys || {}), tavily: stored } } : rest;
    store.setGlobalSettings({ searchEnhancement: next });
    return next;
  }

  /** 搜索增强的真配置：Key 是密文存的，发请求前解开。 */
  async function searchEnhancementConfig() {
    await migrateLegacySearchKey();
    const current = store.getGlobalSettings().searchEnhancement || {};
    const keys = {};
    for (const [id, value] of Object.entries(current.keys || {})) {
      keys[id] = value ? await unprotectKey(value) : "";
    }
    return { ...current, engine: normalizeSearchEngine(current.engine), keys };
  }

  /**
   * 每发一次请求记一笔：她填的是自己的额度，得让她看得见花了多少。
   * 按引擎分开记：换一家不该把别家的账搅在一起。
   */
  function noteSearchUsage(count = 1, engine = "") {
    const times = Math.max(0, Math.floor(Number(count) || 0));
    if (!times) return;
    const saved = store.getGlobalSettings().searchEnhancement || {};
    let usage = saved.usage || {};
    const byEngine = { ...(saved.usageByEngine || {}) };
    for (let index = 0; index < times; index += 1) usage = recordSearchUsage(usage);
    const id = normalizeSearchEngine(engine);
    if (id !== "bing") byEngine[id] = (byEngine[id] ?? 0) + times;
    store.setGlobalSettings({ searchEnhancement: { ...saved, usage, usageByEngine: byEngine } });
  }

  /**
   * 聊天里撞上鉴权/额度类的失败，要把它记下来。
   * 不记的话，熔断永远不上膛：每条要搜的消息都先白吃一次超时。
   * 只改状态，不碰 Key。
   */
  function markSearchEngineFailed(reason, engine = "", anonymous = false) {
    const id = normalizeSearchEngine(engine);
    if (id === "bing") return;
    const saved = store.getGlobalSettings().searchEnhancement || {};
    const states = { ...(saved.states || {}) };
    const current = states[id];
    // 限流是瞬时的：已经失败过的时候只刷新冷却时钟，别把原因盖掉。
    if (current?.status === "failed") {
      if (!/http-429/iu.test(String(reason))) return;
      states[id] = { ...current, testedAt: new Date().toISOString() };
    } else {
      states[id] = { status: "failed", testedAt: new Date().toISOString(), error: `搜索服务没接上（${reason}）` };
    }
    void anonymous;
    store.setGlobalSettings({ searchEnhancement: { ...saved, states } });
  }

  /**
   * 一轮搜索的花销与故障记账：链上有几家真发过包就各记各的，
   * 鉴权/额度类失败落成状态，熔断才上得了膛。
   */
  function bookSearchOutcome(search) {
    if (!search) return;
    const calls = Array.isArray(search.calls) ? search.calls : [];
    if (calls.length) {
      for (const call of calls) noteSearchUsage(1, call.engine);
    } else if (search.enhancedCalls) {
      noteSearchUsage(search.enhancedCalls, search.enhancedEngine);
    }
    for (const failure of Array.isArray(search.failures) ? search.failures : []) {
      if (SEARCH_ENGINE_HARD_FAIL_RE.test(String(failure.reason ?? ""))) markSearchEngineFailed(failure.reason, failure.engine);
    }
  }

  /**
   * 伙伴自己发起的搜索（2026-10-21）。
   *
   * 以前搜索是「应用在回复前代为搜」：关键词规则先判定这句要不要查，搜到的材料塞进提示词，
   * 伙伴全程没有发起权——它说「我去查」是句空话，下一轮只能改口「你把链接甩我嘛」。
   * 现在搜索是一个真工具：它自己决定查不查、自己写搜索词，这里负责执行、回结果、记账。
   *
   * 隐私门沿用老规矩：搜索词里不许有她的名字、私人经历、联系方式。
   * 工具回给它的只是标题与摘要——它没读过那篇网页，这话也得在提示词里说清楚。
   */
  function createWebSearchTool({ agentId, partnerName }) {
    const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
    return async ({ name, arguments: args } = {}) => {
      if (name !== SEARCH_TOOL_NAME) {
        return { isError: true, text: "这个工具不存在。就用手上已有的东西说话。" };
      }
      const raw = args?.query ?? args?.q ?? args?.keyword ?? args?.search ?? "";
      const checked = sanitizeToolQuery(raw, { privateTerms: [USER_NAME, partnerName] });
      if (!checked.ok) {
        diagnostics({ event: "chat.tool.blocked", agentId, reason: checked.reason });
        return {
          isError: true,
          text: checked.reason === "unsafe-query" ? TOOL_UNSAFE_TEXT : "没说要搜什么。转回聊天本身。",
        };
      }
      if (!fetcher) return { isError: true, text: TOOL_EMPTY_TEXT };
      try {
        const enhancement = await searchEnhancementConfig();
        const search = await searchWeb(fetcher, {
          query: checked.query,
          enhancement,
          privateTerms: [USER_NAME, partnerName],
          maxResults: 8,
          session: createSearchSession(),
        });
        bookSearchOutcome(search);
        diagnostics({
          event: "chat.tool.search",
          agentId,
          ok: search.ok === true,
          reason: search.reason ?? null,
          engine: search.engine ?? null,
          enhancedEngine: search.enhancedEngine ?? null,
          results: search.results?.length ?? 0,
        });
        if (!search.ok || !search.results?.length) return { isError: true, text: TOOL_EMPTY_TEXT };
        const now = new Date();
        const fresh = search.results.filter((row) => isFreshEnough(row, now, engineAllowsUndated(search.engine)));
        const relevant = filterRelevantSearchResults(checked.query, fresh.length ? fresh : search.results);
        if (!relevant.results.length) return { isError: true, text: TOOL_EMPTY_TEXT };
        return { isError: false, text: formatToolResults(relevant.results) };
      } catch (error) {
        diagnostics({ event: "chat.tool.failed", agentId, error: describeError(error) });
        return { isError: true, text: TOOL_EMPTY_TEXT };
      }
    };
  }

  /**
   * 翻她以前发过的图（工具执行器）。
   *
   * 上下文只装得住最近二十几条，隔一天那张图早就不在里面了。
   * 所以她一提「昨天那张」，ta 得有地方去翻，而不是凭印象编一个。
   */
  function createFindImageTool({ messages = [], agentId = "" } = {}) {
    const find = ({ name, arguments: args } = {}) => {
      if (name !== IMAGE_TOOL_NAME) {
        return { isError: true, text: "这个工具不存在。就用手上已有的东西说话。" };
      }
      const range = resolveImageRange({ since: args?.since, until: args?.until });
      const stopped = new Set(store.readMemory(agentId).sharedPlay.filter((entry) => entry.state === "stopped").flatMap((entry) => entry.imageIds));
      // 只认这位伙伴自己的附件：不按属主读，别的伙伴的图会从这儿漏出去。
      const describe = (id) => {
        const meta = readAttachmentMeta(id);
        if (!meta) return null;
        if (agentId && String(meta.agentId ?? "") !== String(agentId)) return null;
        return stopped.has(id) ? { ...meta, collection: { ...meta.collection, sticker: false } } : meta;
      };
      const rows = pickImageMessages(messages, { ...range, keyword: args?.keyword }, describe);
      // 消息滚出聊天记录（两千条上限）的收藏，从附件元数据里补回来：
      // 那张图还在盘上、也还收着，翻旧图仍得能点到它。
      const known = new Set(rows.map((row) => row.attachmentId));
      const collected = pickCollectedImageRows(
        partnerAttachmentMetas(agentId),
        { ...range, keyword: args?.keyword },
        describe,
      ).filter((row) => !known.has(row.attachmentId));
      const all = [...rows, ...collected].sort((a, b) => a.at - b.at);
      const text = formatImageMatches(all);
      if (!text) return { isError: false, text: IMAGE_TOOL_EMPTY_TEXT };
      return {
        isError: false,
        text: `${text}\n（描述是当初识图时写下的；她问的细节里描述没有的，就直说看不清，别替那张图补内容。）`,
      };
    };
    return find;
  }

  /**
   * 读她发过来的 B 站视频（工具执行器）。
   *
   * 2026-10-23 从「回复前自动取材料」改成「伙伴自己调」：
   * 发起权交给 ta，不想看就不调；哪天想起来再调也不晚。
   */
  function createReadVideoTool({ agentId, signal = null }) {
    const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
    // 同一回复的多次工具调用与正文重试共用一次新取帧额度；命中缓存不占用。
    let visualAttemptAvailable = true;
    const read = async ({ name, arguments: args } = {}) => {
      signal?.throwIfAborted();
      if (name !== READ_VIDEO_TOOL_NAME) {
        return { isError: true, text: "这个工具不存在。就用手上已有的东西说话。" };
      }
      const raw = String(args?.url ?? args?.link ?? args?.bvid ?? "").trim();
      if (!raw) return { isError: true, text: VIDEO_TOOL_EMPTY_TEXT };
      if (!fetcher) return { isError: true, text: VIDEO_TOOL_EMPTY_TEXT };
      try {
        const login = await videoLogin();
        signal?.throwIfAborted();
        const cookie = login.ok ? login.cookie : "";
        // 这里只缓存原始文字材料，画面缓存由视频+分P+识图模型的正式键管理。
        const inbound = await cachedInboundVideo(
          `v:${raw.slice(0, 400)}`,
          () => collectInboundVideo(fetcher, raw, { cookie }),
        );
        signal?.throwIfAborted();
        if (!inbound.ok) {
          diagnostics({ event: "chat.tool.video", agentId, ok: false,
            reason: String(inbound.reason ?? "").slice(0, 120), unsupported: inbound.unsupported === true });
          return { isError: true, text: inbound.unsupported ? VIDEO_TOOL_UNSUPPORTED_TEXT : VIDEO_TOOL_EMPTY_TEXT };
        }
        const enhanced = await videoUnderstanding.enhance(inbound.materials, {
          vision: globalVision(),
          cookie, allowNewRequest: visualAttemptAvailable, canContinue: () => !signal?.aborted,
        });
        if (enhanced.attempted) visualAttemptAvailable = false;
        signal?.throwIfAborted();
        let materials = enhanced.materials;

        // 听一遍（2026-11-29）：画面只看得到局部，声音能完整听完。两条材料不抢位置。
        // 额度只数真听到的那次：缓存命中、额度不足、没配好都不扣。
        if (audioReady()) {
          const quota = audioQuota.usage();
          if (!quota.exhausted) {
            const audioConfig = globalAudio();
            const audioKey = audioConfig.apiKey ? await unprotectKey(audioConfig.apiKey) : "";
            if (audioKey) {
              const heard = await audioUnderstanding.enhance(materials, {
                config: audioConfig, apiKey: audioKey, cookie,
                allowNewRequest: true, canContinue: () => !signal?.aborted, signal,
              });
              if (heard.reason === "observed") audioQuota.consume(agentId);
              materials = heard.materials;
              diagnostics({ event: "chat.tool.video.audio", agentId,
                heard: materials?.audio?.status === "ok", reason: String(heard.reason ?? "").slice(0, 40),
                attempted: heard.attempted === true, left: audioQuota.usage().left });
            } else {
              diagnostics({ event: "chat.tool.video.audio", agentId, heard: false, reason: "key-unreadable" });
            }
          } else {
            diagnostics({ event: "chat.tool.video.audio", agentId, heard: false, reason: "quota-exhausted" });
          }
        }
        signal?.throwIfAborted();
        diagnostics({ event: "chat.tool.video", agentId, ok: true,
          bvid: materials?.video?.bvid ?? null, readKind: materials?.readKind ?? null,
          hasVisual: materials?.visual?.status === "ok", visualReason: enhanced.reason,
          visualAttempted: enhanced.attempted });
        // origin=user：这批东西是她递过来的，不是伙伴自己刷到的。
        return { isError: false, text: packMaterials(materials, { origin: "user", maxChars: 2200 }) };
      } catch (error) {
        if (signal?.aborted) signal.throwIfAborted();
        const code = /^[A-Z_]{3,60}$/u.test(String(error?.code ?? "")) ? error.code : "VIDEO_TOOL_FAILED";
        diagnostics({ event: "chat.tool.video", agentId, ok: false, code });
        return { isError: true, text: VIDEO_TOOL_EMPTY_TEXT };
      }
    };
    return async (payload) => {
      signal?.throwIfAborted();
      if (!signal) return read(payload);
      let onAbort;
      const aborted = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason ?? new Error("video read aborted"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      try { return await Promise.race([read(payload), aborted]); }
      finally { signal.removeEventListener("abort", onAbort); }
    };
  }

  /** 拾光记今日情境这一项她自己开了没（没开就不读拾光记，一个字都不带）。 */
  function daybookOn() {
    return store.getGlobalSettings().daybookEnabled === true;
  }

  /** Hana 主对话近况开着没（关了就一条都不收）。 */
  function workfeedOn() {
    return store.getGlobalSettings().workfeedEnabled !== false;
  }

  /** 拾光记当前共享快照是否可读；旧文件存在不代表 App 活跃或已获读取授权。 */
  async function shiguangjiInstalled() {
    return daybookAvailable(ctx);
  }

  /** 天气用的 JSON fetcher。宿主网络能力还没就位时给 null（那边会安静跳过）。 */
  function weatherJsonFetcher() {
    return createWeatherFetcher(ctx.network);
  }

  // 鉴权/额度类的失败：得记成状态，熔断才上得了膛（不然后面每轮都白等一次超时）。
  // 429 是限流、瞬时会恢复，也记上——引擎层会按冷却时间放行。
  const SEARCH_ENGINE_HARD_FAIL_RE = /http-401|http-402|http-403|http-433|http-429|quota|missing-key/iu;

  const GLOBAL_SETTING_KEYS = new Set([
    "model", "recognitionModel", "ambientModel", "vision", "userNameOverride", "daybookEnabled", "workfeedEnabled",
    // 辅助听音（2026-11-29）：跟识图、朗读各走各的一条配置，互不顶替。
    "audioUnderstanding",
    // 她发语音时用哪条模型转成字（2026-12-12）：两种来源共用一个对象。
    "voiceTranscript",
    // 网易云（2026-11-30）：只有一个加密存的 cookie，配了才听得完整。
    "music",
    "globalGate", "quiet", "actionStyle", "messageAvatars", "messageRefine", "typingIndicator", "myActionTail",
    // 聊天气泡的装扮：换一套壳，认白名单里的那几套。
    "bubbleSkin",
    // 情绪符号的图标皮肤：茶杯（默认）或小圆子。
    "feedEmotionTheme",
    "rhythmEnabled", "rhythmStyleEnabled", "rhythmProactiveEnabled", "rhythmResetAt", "voiceEnabled", "voiceDelivery", "voiceProfiles", "voiceProfile", "videoShareMaxPerDay",
    // 允许伙伴主动打电话过来（2026-12-13）：默认关，属于主动联系那一层。
    "callInviteEnabled",
    // 新闻每日上限（2026-11-26）：所有伙伴合计，0 关闭、1~4 条；跟视频各算各的天。
    "newsShareMaxPerDay",
    // 公共事件（2026-10-24）：节目祝福与天气提醒各自一个开关，总闸关了两个都不发。
    "publicEventsEnabled", "festivalGreetingEnabled", "weatherAlertEnabled",
    // 茶话会自己的天气：地点由她填，填了才查。
    "weatherEnabled", "weatherLocation", "weatherArea", "weatherIntervalHours", "weatherForecastIntervalHours",
    // 图片留多久：30 / 45 / 60 / 90 天，或 0 = 永久不删。
    "imageRetentionDays",
    // 生图：一条自己的模型配置（含加密后的 Key），和朗读那条各走各的。
    "imageModel", "imageTier", "imageReviewEnabled", "backgroundSharePrepEnabled", "stickerInspirationEnabled",
    // 表情用法自动同步：默认关，她自己开一次才生效。
    "stickerUsageSyncEnabled",
    // 生活城市：跟天气各算各的。城市她自己填；真实街景另有一个明确的授权开关。
    "lifeCity", "lifeCityCode", "lifeCityStreetView", "lifeCityDiscoveries", "lifeCityIllustrations",
    // 打开链接（2026-12-07 审核）：设置页早就有这个开关，但它不在白名单里，
    // 存不进去也就关不掉——审核当成本地权限不可关闭。
    "linkOpenEnabled",
  ]);
  const PARTNER_SETTING_KEYS = new Set(["tier", "proactiveEnabled", "callInviteEnabled", "callRingtone", "model", "voice", "partnerFeedEnabled", "videoSharingEnabled", "imageTier",
    // 伙伴各自的生活城市（2026-11-24）：扁平五个字段，没设过的沿用全局。
    "lifeCity", "lifeCityCode", "lifeCityDiscoveries", "lifeCityIllustrations", "lifeCityStreetView"]);

  function pickSettingsPatch(input, allowed, label) {
    const body = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length) {
      const error = new Error(`${label}中包含不允许修改的字段：${unknown.join(", ")}`);
      error.code = "UNKNOWN_SETTING";
      throw error;
    }
    return Object.fromEntries(Object.entries(body));
  }

  function normalizeGlobalSettingsPatch(input) {
    const patch = pickSettingsPatch(input, GLOBAL_SETTING_KEYS, "全局设置");
    // 辅助听音：这里只清洗形状，Key 由保存路由加密。
    // 地址或模型一动，之前那次验证就不算数了——不能拿旧绿灯顶着新地址。
    if (Object.prototype.hasOwnProperty.call(patch, "audioUnderstanding")) {
      const current = normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding);
      const incoming = patch.audioUnderstanding && typeof patch.audioUnderstanding === "object" ? patch.audioUnderstanding : {};
      const next = normalizeAudioConfig({ ...current, ...incoming });
      next.apiKey = String(incoming.apiKey ?? "");
      if (next.baseUrl !== current.baseUrl || next.model !== current.model) {
        next.status = "unverified";
        next.testedAt = null;
        next.error = null;
      }
      patch.audioUnderstanding = next;
    }
    // 转写那条（2026-12-12）：形状在这里清，Key 由保存路由加密。
    // 地址、模型或来源一变，之前那次「验过了」就不算数——不能拿旧绿灯顶着新配置。
    if (Object.prototype.hasOwnProperty.call(patch, "voiceTranscript")) {
      const currentTranscript = normalizeTranscriptConfig(store.getGlobalSettings().voiceTranscript);
      const incomingTranscript = patch.voiceTranscript && typeof patch.voiceTranscript === "object" ? patch.voiceTranscript : {};
      const nextTranscript = normalizeTranscriptConfig({ ...currentTranscript, ...incomingTranscript });
      nextTranscript.apiKey = String(incomingTranscript.apiKey ?? "");
      const movedTranscript = nextTranscript.source !== currentTranscript.source
        || nextTranscript.provider !== currentTranscript.provider
        || nextTranscript.model !== currentTranscript.model
        || nextTranscript.baseUrl !== currentTranscript.baseUrl
        || nextTranscript.modelName !== currentTranscript.modelName;
      if (movedTranscript) {
        nextTranscript.status = "unverified";
        nextTranscript.testedAt = null;
        nextTranscript.error = null;
      }
      patch.voiceTranscript = nextTranscript;
    }
    // 网易云（2026-11-30）：cookie 这一格在保存路由里加密，这里只管形状。
    // 页面上回显的是星号；没改就传回星号，那就当没传，不能把星号当真 cookie 存下来。
    if (Object.prototype.hasOwnProperty.call(patch, "music")) {
      const current = normalizeMusicConfig(store.getGlobalSettings().music);
      const incoming = patch.music && typeof patch.music === "object" ? patch.music : {};
      const typed = String(incoming.cookie ?? "");
      const next = normalizeMusicConfig({ ...current, ...incoming });
      next.cookie = typed === "********" ? current.cookie : typed;
      if (next.cookie !== current.cookie) {
        // cookie 一换，上次那个「验过了」就不算数了。
        next.status = next.cookie ? "saved" : "";
        next.checkedAt = null;
        next.lastError = null;
        next.nickname = "";
      }
      patch.music = next;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "imageTier")) patch.imageTier = normalizeImageTier(patch.imageTier);
    // 生图二次检查：独立开关，只认真布尔，默认关。
    if (Object.prototype.hasOwnProperty.call(patch, "imageReviewEnabled")) patch.imageReviewEnabled = patch.imageReviewEnabled === true;
    // 后台备稿：独立开关，只认真布尔，默认关。
    if (Object.prototype.hasOwnProperty.call(patch, "backgroundSharePrepEnabled")) patch.backgroundSharePrepEnabled = patch.backgroundSharePrepEnabled === true;
    // 从本对话的表情找灵感：独立开关，只认真布尔，默认关。
    if (Object.prototype.hasOwnProperty.call(patch, "stickerInspirationEnabled")) patch.stickerInspirationEnabled = patch.stickerInspirationEnabled === true;
    // 表情用法自动同步：独立开关，只认真布尔，默认关。
    if (Object.prototype.hasOwnProperty.call(patch, "stickerUsageSyncEnabled")) patch.stickerUsageSyncEnabled = patch.stickerUsageSyncEnabled === true;
    if (Object.prototype.hasOwnProperty.call(patch, "myActionTail")) {
      patch.myAction = { text: actionTemplateFromTail(patch.myActionTail) };
      delete patch.myActionTail;
    }
    // 模型那一格：null 是“跟随当前模型”，其余形状不对就当没设
    if (Object.prototype.hasOwnProperty.call(patch, "model")) {
      patch.model = normalizeModelRef(patch.model);
    }
    // 认识用哪条：null 是跟默认那条，其余形状不对就当没设
    if (Object.prototype.hasOwnProperty.call(patch, "recognitionModel")) {
      patch.recognitionModel = normalizeModelRef(patch.recognitionModel);
    }
    // 后台小事用哪条：null 是跟茶话会默认模型，再没有才落到宿主 utility
    if (Object.prototype.hasOwnProperty.call(patch, "ambientModel")) {
      patch.ambientModel = normalizeModelRef(patch.ambientModel);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "userNameOverride")) {
      const name = String(patch.userNameOverride ?? "").trim().slice(0, 40);
      patch.userNameOverride = name || null;
    }
    // 气泡装扮：只收认得的那几套，不认得的当场说清楚，别默默吞掉。
    if (Object.prototype.hasOwnProperty.call(patch, "bubbleSkin")) {
      const skin = String(patch.bubbleSkin ?? "").trim();
      if (!BUBBLE_SKINS.some((row) => row.id === skin)) throw new Error("气泡装扮没有这一套");
      patch.bubbleSkin = normalizeBubbleSkin(skin);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "feedEmotionTheme")) {
      const theme = String(patch.feedEmotionTheme ?? "").trim();
      if (theme !== "teacup" && theme !== "oc") throw new Error("情绪图标没有这一套");
      patch.feedEmotionTheme = normalizeFeedEmotionTheme(theme);
    }
    // 图片留多久：只收认得的那几档，其余一律回默认。
    if (Object.prototype.hasOwnProperty.call(patch, "imageRetentionDays")) {
      patch.imageRetentionDays = normalizeRetentionDays(patch.imageRetentionDays);
    }
    // 生图模型：只收认得的两个字段。
    if (Object.prototype.hasOwnProperty.call(patch, "imageModel")) {
      patch.imageModel = normalizeImageModelPatch(patch.imageModel);
    }
    // 拾光记今日情境：只收真布尔，别让 "false" 这种字符串混成真值
    if (Object.prototype.hasOwnProperty.call(patch, "daybookEnabled")) {
      patch.daybookEnabled = patch.daybookEnabled === true;
    }
    // 打开链接：只收真布尔，默认开（旧设定没写过这一项）。
    if (Object.prototype.hasOwnProperty.call(patch, "linkOpenEnabled")) {
      patch.linkOpenEnabled = patch.linkOpenEnabled !== false;
    }
    // 茶话会自己的天气：开关只收真布尔；地点她填，空串就是没填（那就不查）。
    if (Object.prototype.hasOwnProperty.call(patch, "weatherEnabled")) {
      patch.weatherEnabled = patch.weatherEnabled === true;
    }
    // 生活城市：她手填的城市名，空着就是没开；不读定位。
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCity")) {
      patch.lifeCity = normalizeLifeCity(patch.lifeCity);
    }
    // 真实街景：单独的授权开关，只收真布尔。没开就不去问素材服务。
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityDiscoveries")) patch.lifeCityDiscoveries = patch.lifeCityDiscoveries === true;
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityIllustrations")) patch.lifeCityIllustrations = patch.lifeCityIllustrations === true;
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityStreetView")) {
      patch.lifeCityStreetView = normalizeStreetViewConsent(patch.lifeCityStreetView);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "weatherLocation")) {
      patch.weatherLocation = String(patch.weatherLocation ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    }
    // 行政区：认得的形状才收，认不得就当没选（退回城市级查询）。
    if (Object.prototype.hasOwnProperty.call(patch, "weatherArea")) {
      const area = patch.weatherArea;
      const code = area && typeof area === "object" ? String(area.code ?? "").trim().slice(0, 12) : "";
      const region = code ? getAdministrativeRegion(code) : null;
      if (region) {
        // 认得这个代码：地名、经纬度都以表里的为准，不收页面临时编的。
        patch.weatherArea = {
          code: region.code,
          province: region.province,
          city: region.city,
          district: region.district,
          latitude: region.latitude,
          longitude: region.longitude,
        };
        patch.weatherLocation = formatAdministrativeRegion(region);
      } else {
        patch.weatherArea = null;
        // 没选区县时允许只留城市名（走城市级查询）；什么都没选才清空。
        if (!String(patch.weatherLocation ?? "").trim()) patch.weatherLocation = "";
      }
    }
    for (const key of ["weatherIntervalHours", "weatherForecastIntervalHours"]) {
      if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
      const value = Number(patch[key]);
      if (!Number.isFinite(value) || value <= 0 || value > 24) throw new Error("天气刷新间隔请填 1 到 24 之间的小时数");
      patch[key] = value;
    }
    // Hana 主对话近况：同样只收真布尔
    if (Object.prototype.hasOwnProperty.call(patch, "workfeedEnabled")) {
      patch.workfeedEnabled = patch.workfeedEnabled === true;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "videoShareMaxPerDay")) {
      if (!Number.isInteger(patch.videoShareMaxPerDay) || patch.videoShareMaxPerDay < 0 || patch.videoShareMaxPerDay > 5) {
        throw new Error("视频分享每日上限请选择关闭或1到5条");
      }
    }
    // 新闻上限（2026-11-26）：0 是关掉，1~4 才是条数，跟视频一个口径。
    if (Object.prototype.hasOwnProperty.call(patch, "newsShareMaxPerDay")) {
      if (!Number.isInteger(patch.newsShareMaxPerDay) || patch.newsShareMaxPerDay < 0 || patch.newsShareMaxPerDay > 4) {
        throw new Error("新闻分享每日上限请选择关闭或1到4条");
      }
    }
    // 安静时间：两个 "HH:MM"；开始与结束填成同一个时刻表示整段关掉（不是填错时间）。
    // 形状不对就当没改，别把坏值吃进去。
    if (Object.prototype.hasOwnProperty.call(patch, "quiet")) {
      const start = String(patch.quiet?.start ?? "").trim();
      const end = String(patch.quiet?.end ?? "").trim();
      if (/^\d{1,2}:\d{2}$/.test(start) && /^\d{1,2}:\d{2}$/.test(end)) patch.quiet = { start, end };
      else delete patch.quiet;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "voiceEnabled")) {
      patch.voiceEnabled = patch.voiceEnabled === true;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "voiceDelivery")) {
      patch.voiceDelivery = patch.voiceDelivery === true;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "voiceProfiles")) {
      const current = store.getGlobalSettings();
      const incoming = patch.voiceProfiles && typeof patch.voiceProfiles === "object" ? patch.voiceProfiles : {};
      const profiles = normalizeVoiceProfiles(incoming);
      for (const id of Object.keys(profiles)) {
        const nextKey = incoming[id]?.config?.apiKey;
        const oldKey = current.voiceProfiles?.[id]?.config?.apiKey || "";
        profiles[id].config.apiKey = nextKey && nextKey !== "********" ? nextKey : (oldKey ? "********" : "");
      }
      patch.voiceProfiles = profiles;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "voiceProfile")) {
      const profiles = patch.voiceProfiles || normalizeVoiceProfiles(store.getGlobalSettings().voiceProfiles);
      patch.voiceProfile = typeof patch.voiceProfile === "string" && Object.prototype.hasOwnProperty.call(profiles, patch.voiceProfile)
        ? patch.voiceProfile
        : "";
    }
    return patch;
  }

  /** 伙伴设置里只挑形状对的模型透进去，别把脏东西写进账本。 */
  function normalizePartnerSettingsPatch(body) {
    // 辅助识图配置已经退役到全局（2026-11-25）：伙伴那份不再能写。
    // 旧值留在账本里不动（不删也不覆盖），但也不能再从这儿改——
    // 要改就去主设置改全局那一份。
    if (body && typeof body === "object" && !Array.isArray(body) && Object.prototype.hasOwnProperty.call(body, "vision")) {
      throw new Error("辅助识图配置是全局的，伙伴不再单独配；请到主设置里改");
    }
    const patch = pickSettingsPatch(body, PARTNER_SETTING_KEYS, "伙伴设置");
    if (Object.prototype.hasOwnProperty.call(patch, "imageTier")) patch.imageTier = normalizeImageTier(patch.imageTier);
    // 伙伴各自的城市：城市名归一；行政代码只认字符串或 null（null＝明确取消这座城市），
    // 开关只认真布尔——类型不对就当场报错，不静默改成默认值。
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCity")) patch.lifeCity = normalizeLifeCity(patch.lifeCity);
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityCode")) {
      if (patch.lifeCityCode !== null && typeof patch.lifeCityCode !== "string") {
        throw new Error("生活城市的行政代码只收城市表里的代码，或者 null 表示没有城市");
      }
      patch.lifeCityCode = typeof patch.lifeCityCode === "string" ? patch.lifeCityCode.trim() : null;
    }
    for (const key of ["lifeCityDiscoveries", "lifeCityIllustrations", "lifeCityStreetView"]) {
      if (Object.prototype.hasOwnProperty.call(patch, key) && typeof patch[key] !== "boolean") {
        throw new Error("生活城市的开关只收 true 或 false");
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityDiscoveries")) patch.lifeCityDiscoveries = patch.lifeCityDiscoveries === true;
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityIllustrations")) patch.lifeCityIllustrations = patch.lifeCityIllustrations === true;
    if (Object.prototype.hasOwnProperty.call(patch, "lifeCityStreetView")) patch.lifeCityStreetView = normalizeStreetViewConsent(patch.lifeCityStreetView);
    if (Object.prototype.hasOwnProperty.call(patch, "videoSharingEnabled") && typeof patch.videoSharingEnabled !== "boolean") {
      throw new Error("浏览B站并分享视频请选择开启或关闭");
    }
    // 来电铃声（2026-12-14 晚）：六段名字或空串（空串＝让 ta 自己选）；别的一律不收。
    if (Object.prototype.hasOwnProperty.call(patch, "callRingtone")) {
      const raw = String(patch.callRingtone ?? "").trim();
      const ring = normalizeRingtone(raw);
      if (!ring && raw) {
        throw new Error(`来电铃声只收 ${RINGTONE_IDS.join(" / ")}，或者留空按 ta 自己的来`);
      }
      patch.callRingtone = ring;
    }
    if (Object.prototype.hasOwnProperty.call(patch, "model")) {
      patch.model = normalizeModelRef(patch.model);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "voice")) {
      const voice = patch.voice && typeof patch.voice === "object" ? patch.voice : {};
      patch.voice = {
        enabled: voice.enabled === true,
        voiceId: String(voice.voiceId || "female-shaonv").trim().slice(0, 100),
        voiceByProfile: Object.fromEntries(Object.entries(voice.voiceByProfile && typeof voice.voiceByProfile === "object" ? voice.voiceByProfile : {}).map(([id, voiceId]) => [String(id).trim().slice(0, 40), String(voiceId || "").trim().slice(0, 100)]).filter(([, voiceId]) => voiceId)),
        tier: ["rare", "sometimes", "often"].includes(voice.tier) ? voice.tier : "sometimes",
      };
    }
    return patch;
  }

  const voiceDir = path.join(ctx.dataDir, "v2", "voice");
  const voiceGenerations = new Map();
  /** 语音文件的后缀。她的录音是 webm/ogg，伙伴合成的是 mp3/wav（2026-12-07）。 */
  const VOICE_FILE_EXT = new Map([["mp3", "mp3"], ["wav", "wav"], ["webm", "webm"], ["ogg", "ogg"], ["m4a", "m4a"], ["mp4", "m4a"]]);
  const VOICE_CONTENT_TYPE = new Map([["mp3", "audio/mpeg"], ["wav", "audio/wav"], ["webm", "audio/webm"], ["ogg", "audio/ogg"], ["m4a", "audio/mp4"]]);
  function voiceFile(agentId, messageId, format = "wav") {
    if (!isValidPartnerId(agentId) || !/^m_[A-Za-z0-9_-]+$/.test(String(messageId ?? ""))) return null;
    const ext = VOICE_FILE_EXT.get(String(format ?? "").toLowerCase()) ?? "wav";
    return path.join(voiceDir, agentId, `${messageId}.${ext}`);
  }

  /**
   * 语音气泡跟着播放点亮的那几道标记。
   * 官方给了词级时间戳就用词级；没有就按字数把总时长摊成分句级。
   * 老消息没有 marks，界面上自然不点亮，不用回头改历史数据。
   */
  function normalizeVoiceMarks(text, timings, durationMs) {
    const official = (Array.isArray(timings) ? timings : [])
      .map((row) => ({ start: Number(row?.start), end: Number(row?.end), text: String(row?.text ?? "").trim() }))
      .filter((row) => Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start && row.text)
      .slice(0, 240);
    if (official.length) return { kind: "word", marks: official };
    const chunks = speakableChunks(text);
    const spans = chunkTimings(chunks, durationMs);
    if (!chunks.length || !spans.length) return { kind: "sentence", marks: [] };
    return { kind: "sentence", marks: chunks.map((chunk, index) => ({ ...spans[index], text: chunk.text })) };
  }

  function effectivePartnerVoice(partnerSettings, globalSettings) {
    const voice = partnerSettings?.voice && typeof partnerSettings.voice === "object" ? partnerSettings.voice : {};
    const profileId = activeVoiceProfileId(globalSettings || {}) || "";
    const profileVoice = voice.voiceByProfile?.[profileId];
    return { ...voice, voiceId: profileVoice || voice.voiceId };
  }

  /** 先决定并合成；成功前不往聊天记录里落伙伴消息，避免文字先闪出来。 */
  async function prepareVoice(agentId, text, { currentTurnId = null, triggerMessageId = null, kind = "reply", hasPhoto = false, busy = false } = {}) {
    if (hasPhoto) return { reason: "photo" };
    const globalSettings = store.getGlobalSettings();
    const rawPartnerSettings = store.getPartnerSettings(agentId);
    const partnerSettings = { ...rawPartnerSettings, voice: effectivePartnerVoice(rawPartnerSettings, globalSettings) };
    const runtime = store.getProactiveState(agentId);
    const knowing = store.getKnowing(agentId);
    const partnerAdaptation = store.getPartnerAdaptation(agentId);
    const userAdaptation = store.getUserAdaptation();
    const voiceContext = { kind, currentTurnId: currentTurnId ?? "", lifeDay: dayKey(new Date()) };
    const voicePolicy = resolveVoicePolicy({
      tier: partnerSettings.voice?.tier,
      relationship: effectiveRelationship(knowing),
      personality: knowing.personality,
      guides: [...userAdaptation.guides, ...partnerAdaptation.guides],
      context: voiceContext,
      runtime: { ...runtime, ...adaptationFeedbackRuntime(agentId) },
    });
    const triggerMessage = triggerMessageId
      ? store.getThread(agentId).messages.find((row) => row.id === triggerMessageId)
      : null;
    const requested = kind === "reply" && isExplicitVoiceRequest(triggerMessage?.text);
    const decision = shouldGenerateVoice({
      globalSettings,
      partnerSettings: partnerSettings.voice,
      runtime,
      text,
      voicePolicy,
      requested,
      // 电脑那边还在忙：更容易选语音，长话不用一行行打。
      busy,
    });
    if (!decision.ok) {
      store.setProactiveState(agentId, nextTextRuntime(runtime));
      return { ok: false, reason: decision.reason };
    }

    const generationToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const generationKey = `${agentId}|${generationToken}`;
    const voiceEvidence = adaptationEvidence(agentId, voicePolicy.guideIds);
    const generation = {
      agentId,
      resultMessageId: null,
      triggerMessageId,
      generationToken,
      guideIds: voiceEvidence.guideIds,
      sourceMessageIds: voiceEvidence.sourceMessageIds,
      claimFingerprint: voicePolicy.claimFingerprint ?? [],
      context: voiceContext,
    };
    voiceGenerations.set(generationKey, generation);
    try {
      const generated = await synthesizeVoice(ctx, {
        text: decision.text,
        voiceId: decision.voiceId,
        modelConfig: globalSettings.voiceModel,
        delivery: globalSettings.voiceDelivery !== false,
      });
      const thread = store.getThread(agentId);
      const trigger = generation.triggerMessageId
        ? thread.messages.find((row) => row.id === generation.triggerMessageId)
        : null;
      const activeGeneration = voiceGenerations.get(generationKey);
      const currentGlobalSettings = store.getGlobalSettings();
      const currentRawPartnerSettings = store.getPartnerSettings(agentId);
      const currentPartnerSettings = {
        ...currentRawPartnerSettings,
        voice: effectivePartnerVoice(currentRawPartnerSettings, currentGlobalSettings),
      };
      const currentGuides = [
        ...store.getUserAdaptation().guides,
        ...store.getPartnerAdaptation(agentId).guides,
      ];
      const currentPolicy = resolveVoicePolicy({
        tier: currentPartnerSettings.voice?.tier,
        relationship: effectiveRelationship(store.getKnowing(agentId)),
        personality: store.getKnowing(agentId).personality,
        guides: currentGuides,
        context: generation.context,
        runtime: { ...store.getProactiveState(agentId), ...adaptationFeedbackRuntime(agentId) },
      });
      const guideStillActive = JSON.stringify(generation.claimFingerprint) === JSON.stringify(currentPolicy.claimFingerprint ?? []);
      if (!activeGeneration || activeGeneration.generationToken !== generationToken) {
        releaseVoiceGeneration({ generationKey, generation });
        return { ok: false, reason: "cancelled" };
      }
      if ((generation.triggerMessageId && !trigger) || trigger?.recalled) {
        releaseVoiceGeneration({ generationKey, generation });
        return { ok: false, reason: "cancelled" };
      }
      if (!guideStillActive) {
        releaseVoiceGeneration({ generationKey, generation });
        return { ok: false, reason: "stale" };
      }
      return {
        ok: true,
        generationKey,
        generation,
        decision,
        generated,
        voice: {
          status: "ready",
          text: decision.text,
          voiceId: decision.voiceId,
          format: generated.format,
          durationMs: Number.isFinite(generated.durationMs) ? generated.durationMs : null,
          marks: normalizeVoiceMarks(decision.text, generated.timings, generated.durationMs),
          playedAt: null,
          createdAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 180);
      releaseVoiceGeneration({ generationKey, generation });
      return {
        ok: false,
        reason: "synthesis",
        error: error?.message ?? String(error),
        failure: { status: "failed", text: decision.text, voiceId: decision.voiceId, error: message },
      };
    }
  }

  function releaseVoiceGeneration(prepared) {
    if (!prepared?.generationKey || !prepared.generation) return;
    const active = voiceGenerations.get(prepared.generationKey);
    if (active?.generationToken === prepared.generation.generationToken) voiceGenerations.delete(prepared.generationKey);
  }

  let partnerMessageEventWarningLogged = false;
  function emitPartnerMessageArrived(agentId, messageId) {
    if (typeof ctx.appEvents?.emit !== "function") return;
    try {
      const result = ctx.appEvents.emit("partner-message-arrived", { agentId, messageId });
      Promise.resolve(result).catch((error) => {
        if (partnerMessageEventWarningLogged) return;
        partnerMessageEventWarningLogged = true;
        diagnostics({ event: "message.arrival.event.failed", code: String(error?.code ?? "unknown") });
      });
    } catch (error) {
      if (partnerMessageEventWarningLogged) return;
      partnerMessageEventWarningLogged = true;
      diagnostics({ event: "message.arrival.event.failed", code: String(error?.code ?? "unknown") });
    }
  }

  /**
   * 这一轮把哪些梗摆到 ta 眼前。
   *
   * 默认三条，而且给过就算用过、三天内不再给——她要的是“活用”，不是“每次都说同一个”。
   * 不替 ta 判断合适不合适：合不合性子在提示词里，跟放肆纪律同一个路子。
   */
  function memeTextFor(agentId) {
    try {
      const pool = store.getMemes();
      if (!pool.length) return "";
      const picked = selectMemesForAgent(pool, { agentId, limit: 3 });
      if (!picked.length) return "";
      const ids = new Set(picked.map((row) => row.id));
      for (const id of ids) markMemeUsed(pool, { id, agentId });
      store.saveMemes(pool);
      return formatMemePrompt(picked, { userName: USER_NAME });
    } catch (error) {
      diagnostics({ event: "meme.prompt.failed", code: String(error?.code ?? "unknown") });
      return "";
    }
  }

  /** 消息和音频一起完成后才提交语音额度；合成失败只留下文字回退。 */
  function appendPartnerMessage(agentId, message, prepared = null, replaceMessageId = null) {
    const focus = focusCompanion.active();
    if (focus && !message.focusReminder && (message.proactive || message.nudge || message.repliedTo && agentId === focus.companionId)) {
      releaseVoiceGeneration(prepared);
      return null;
    }
    const entry = { ...message };
    if (prepared?.ok) entry.voice = prepared.voice;
    else if (prepared?.reason === "synthesis") entry.voice = prepared.failure;
    else if (replaceMessageId) entry.voice = null;

    let stored;
    try {
      stored = replaceMessageId
        ? store.patchMessage(agentId, replaceMessageId, entry)
        : store.appendMessage(agentId, entry);
    } catch (error) {
      releaseVoiceGeneration(prepared);
      throw error;
    }
    if (!stored) {
      releaseVoiceGeneration(prepared);
      return null;
    }
    if (!replaceMessageId && entry.role === "assistant") emitPartnerMessageArrived(agentId, stored.id);
    if (!prepared?.ok) return stored;

    prepared.generation.resultMessageId = stored.id;
    const file = voiceFile(agentId, stored.id, prepared.generated.format);
    try {
      if (!file) throw new Error("语音文件路径不合法");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, prepared.generated.audio);
    } catch (error) {
      try { if (file) fs.unlinkSync(file); } catch { /* 半张音频清不掉也不挡文字回退 */ }
      const failed = {
        status: "failed",
        text: prepared.decision.text,
        voiceId: prepared.decision.voiceId,
        error: String(error?.message ?? error).slice(0, 180),
      };
      const fallback = store.patchMessage(agentId, stored.id, { voice: failed }) ?? { ...stored, voice: failed };
      diagnostics({ event: "voice.failed", agentId, messageId: stored.id, error: failed.error });
      releaseVoiceGeneration(prepared);
      return fallback;
    }

    try {
      store.setProactiveState(agentId, nextVoiceRuntime(store.getProactiveState(agentId), prepared.decision));
      if (prepared.decision.layer === "exception") {
        const evidence = adaptationEvidence(agentId, prepared.generation.guideIds);
        store.commitException(agentId, {
          id: `voice.frequency|${stored.id}`,
          behavior: "voice.frequency",
          description: "这次超出日常语音额度，多发了一条语音",
          normalRule: `日常语音档位 ${prepared.decision.tier}`,
          chosenAction: "额外发送语音",
          guideIds: evidence.guideIds,
          sourceMessageIds: evidence.sourceMessageIds,
          triggerMessageId: prepared.generation.triggerMessageId,
          resultMessageId: stored.id,
          outcome: "committed",
          committedAt: new Date().toISOString(),
          lifeDay: dayKey(new Date()),
          consolidated: false,
        }, evidence.guides);
      }
    } catch (error) {
      // 消息和音频已经成功送出，账本故障不能让外层误判成整轮失败并重复回复。
      diagnostics({ event: "voice.commit.failed", agentId, messageId: stored.id, error: describeError(error) });
    }
    diagnostics({ event: "voice.ready", agentId, messageId: stored.id, chars: prepared.decision.text.length, layer: prepared.decision.layer ?? "normal", model: prepared.generated.model });
    releaseVoiceGeneration(prepared);
    return stored;
  }

  let appDir = process.cwd();
  try {
    appDir = path.dirname(
      decodeURIComponent(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
    );
  } catch {
    /* 保底用 cwd */
  }
  const guessedHanaHome = path.resolve(appDir, "..", "..");
  /**
   * 导图时每次并行取几张的字节。
   * 一次取字节是一次宿主往返（实测约 160~190ms），一百张排着队就是十几二十秒，
   * 她在那边什么都看不见。分批并行把这道等待压到一两秒。（落盘仍按顺序来）
   */
  const IMPORT_READ_CONCURRENCY = 6;
  const agentsRoot = path.join(guessedHanaHome, "agents");
  const userRoot = path.join(guessedHanaHome, "user");

  const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
  const ATTACHMENT_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
  // 模型这会儿用不了时，给 ta 回头看的节奏：45 分钟一次、最多八次。
  // 实测（2026-10-02 23:13~23:29）Codex 挂了十六分钟就恢复；原来那条“五分钟重试”是无底洞。
  // 上限从三次提到八次（2026-10-25）：实测撞上的是订阅的 5 小时限额，三次（两个多小时）
  // 根本跨不过额度窗口，到点重试完就永远不回头了，那句“缓过来自己来接上”成了空话。
  const MODEL_RETRY_DELAY_MS = 45 * 60 * 1000;
  const MODEL_RETRY_LIMIT = 8;
  const attachmentsDir = path.join(ctx.dataDir, "v2", "attachments");
  fs.mkdirSync(attachmentsDir, { recursive: true });
  try {
    registerImagePairTool(ctx, { listPartners, getMetas: partnerAttachmentMetas,
      getMessages: (agentId) => store.getThread(agentId).messages, saveCollection: writeCollectionMeta });
  } catch (error) { diagnostics({ event: "image-pair.tool.unavailable", code: String(error?.code ?? "unavailable") }); }

  /**
   * 硬盘还剩多少：给图片留出 1GB 余量，不跟她聊天抢地盘。
   * 读不到磁盘信息就不拦她——宁可赌一把，也不拿一个猜出来的数字当门槛。
   */
  function hasDiskRoomFor(extraBytes) {
    try {
      const stat = fs.statfsSync ? fs.statfsSync(attachmentsDir) : null;
      if (!stat) return true;
      return stat.bavail * stat.bsize - extraBytes > 1024 * 1024 * 1024;
    } catch {
      return true;
    }
  }

  function attachmentPath(id) {
    return path.join(attachmentsDir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, "_")}.bin`);
  }

  /** 只看元数据，不拉图片本体。翻旧图那一步只靠时间和标题，用不着把几兆字节读进内存。 */
  function readAttachmentMeta(id) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    try { return JSON.parse(fs.readFileSync(path.join(attachmentsDir, `${safeId}.json`), "utf8")); } catch { return null; }
  }

  /** 全部图片的元数据。清账与统计只看这层，不读 bin。 */
  function listAttachmentMetas() {
    let names = [];
    try { names = fs.readdirSync(attachmentsDir); } catch { return []; }
    const out = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try { out.push(JSON.parse(fs.readFileSync(path.join(attachmentsDir, name), "utf8"))); } catch { /* 坏文件跳过 */ }
    }
    return out;
  }

  /** 设置页那行存储统计：多少张、占多大、最老一张是哪天、几张过了她定的期、几张是孤儿。 */
  function imageStorageSummary() {
    const days = store.getGlobalSettings().imageRetentionDays;
    const summary = summarizeStorage(listAttachmentMetas(), days, Date.now(), store.referencedAttachmentIds());
    return { ...summary, oldestAt: summary.oldestAt ? new Date(summary.oldestAt).toISOString() : null };
  }

  /**
   * 把这次要清的图从盘上抹掉。只删图片本体，元数据留个 purgedAt 标记。
   *
   * 不能把元数据也删了：聊天里那条消息还挂着这个 id，前端拿不到图时会退回读
   * 消息自己的 visionNote 写一句「这张图已经清掉了，当时看到的是…」（见 panel.html 的
   * loadAttachmentImage）。两个文件必须成对处理——只删 .bin 会让设置页继续按 size 报占用，
   * 只删 .json 则把文件变成永远没人认领、以后也删不掉的孤儿。
   */
  function dropAttachmentBytes(meta, now = new Date().toISOString()) {
    try { fs.rmSync(attachmentPath(meta.id), { force: true }); } catch { return false; }
    const safeId = String(meta.id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const refreshed = readAttachmentMeta(safeId);
    if (refreshed) {
      try {
        fs.writeFileSync(path.join(attachmentsDir, `${safeId}.json`),
          JSON.stringify({ ...refreshed, purgedAt: now }, null, 2), "utf8");
      } catch { /* 标记没写上也不回滚：图已经删了，当没清只会让她再删一次同一个文件 */ }
    }
    return true;
  }

  /**
   * 按她定的期限和「还有人认领吗」清一批。
   *
   * 全是本地活：不调识图、不调模型、不分批、也不会跑过页面那个超时。
   * 曾经会为了「删之前先留一句话」去补一次识图，那个理由站不住：
   * 那段字本来就写在消息的 visionNote 上，不在附件元数据里——补的那份只给翻旧图的工具看，
   * 而那个工具筛的也是还在聊天记录里的消息，也就是说无论如何都保不住被挤出去的那批。
   */
  function purgeExpiredImages(now = Date.now()) {
    const days = store.getGlobalSettings().imageRetentionDays;
    if (!days) return { removed: 0, bytes: 0, skipped: 0, orphanCount: 0, expiredCount: 0, keepsForever: true };
    const plan = planCleanup(listAttachmentMetas(), { days, referencedIds: pendingShareAttachmentIds(store) }, now);
    let removed = 0;
    let bytes = 0;
    let skipped = 0;
    for (const meta of plan.rows) {
      if (!dropAttachmentBytes(meta)) { skipped += 1; continue; }
      removed += 1;
      bytes += Number(meta.size) || 0;
    }
    return {
      removed, bytes, skipped,
      orphanCount: plan.orphanCount,
      expiredCount: plan.rows.length - plan.orphanCount,
      keepsForever: false,
    };
  }

  /** 这一轮该由哪个聊天模型开口。跟回复时用的是同一套账。 */
  async function chatModelRefOf(agentId) {
    try {
      const catalog = await ctx.models.list();
      const choice = resolveModelChoice(catalog, {
        partnerRef: store.getPartnerSettings(agentId).model,
        globalRef: store.getGlobalSettings().model,
        agentRef: await agentDefaultModel(agentId),
      });
      return choice ? { provider: choice.provider, model: choice.model } : null;
    } catch {
      return null;
    }
  }

  /**
   * 这位伙伴自己的聊天模型能不能直接吃图。
   *
   * 问的是「它到底收不收图片」，不是「应用里配没配识图模型」。
   * 这两件事被她指出过：识图模型是给看不了图的模型兜底的，
   * 人家自己能看，就不该扶着它、让它在旁边听转述。
   */
  async function chatModelSeesImages(agentId) {
    try {
      const catalog = await ctx.models.list();
      const choice = resolveModelChoice(catalog, {
        partnerRef: store.getPartnerSettings(agentId).model,
        globalRef: store.getGlobalSettings().model,
        agentRef: await agentDefaultModel(agentId),
      });
      return catalogRowSupportsImage(catalog, choice);
    } catch {
      return false;
    }
  }

  /**
   * 把当期那张图真的塞进请求里，让聊天模型自己看。
   *
   * prompt 那边对 nativeVision 的图只留了「［附图：img_x］」这个记号，这里负责兑付。
   * 四条规矩：
   *
   * ① 同一轮里的每个记号都得兑，不能只兑第一个。她连发两张时那两句会合成一条
   *    消息、带出两个记号，只认第一个的话剩下那张会原样留给模型当字面文读。
   * ② 带本体的只给最近两条 user。一张图发过去、她接着追问「图上第二行写的啥」
   *    是最常见的下一句，那条追问本身不带图，只认「最后一条」就等于刚看过就哑了。
   *    再往前的图不再重发：每轮重发一遍是在给钱包上刑。
   * ③ 不带本体的那些也不能留成字面文，用当时写下的描述顶上去。
   * ④ 描述也没有时（原生那条后台还没补完，或者原图按期限清了），退到最笼统的那句，
   *    让它知道自己少看了一张，别当成图里没内容。
   *
   * 2026-11-02：加了 withBody。降级到不收图的模型时还要再跑一遍，只带描述不带本体——
   * 那一版也不动传进来的数组，两个版本各发各的。
   */
  function attachNativeImage(messages, agentId, { withBody = true } = {}) {
    const rows = Array.isArray(messages) ? [...messages] : [];
    // 从尾巴往前数 user 行：第 0 行带本体，第 1 行也带（她的追问就在这个位置），往后就不带了。
    const bodyRows = new Set();
    const budget = { left: NATIVE_IMAGE_PER_TURN, bytesLeft: NATIVE_IMAGE_BYTES_PER_TURN };
    let seenUsers = 0;
    if (withBody) {
      for (let i = rows.length - 1; i >= 0 && seenUsers < NATIVE_IMAGE_BODY_ROWS; i -= 1) {
        if (rows[i]?.role !== "user") continue;
        bodyRows.add(i);
        seenUsers += 1;
      }
      if (!bodyRows.size) return rows;
    }
    // 描述只读元数据，不拉图片本体：绝大多数记号都走这条，别为了识图再读几兆字节进内存。
    const seenOf = (id) => String(readAttachmentMeta(id)?.description ?? "").trim();
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (row?.role !== "user" || !hasNativeImageMark(row.content)) continue;
      const takeBody = withBody && bodyRows.has(i) && budget.left > 0;
      const imageOf = takeBody
        ? (id) => {
          const stored = readAttachment(id, agentId);
          // 图没读出来就不塞：宁可让它少看一张，也别让整轮请求报废。
          return stored?.data
            ? { type: "image", mimeType: stored.mimeType, data: stored.data.toString("base64") }
            : null;
        }
        : () => null;
      const done = rewriteNativeImageMarks(row.content, { imageOf, seenOf, budget });
      if (!done.hit) continue;
      rows[i] = { ...row, content: done.content };
    }
    return rows;
  }

  /**
   * 降级到不收图的模型之前，先把这一轮要看的图交给辅助识图模型看一遍。
   *
   * 原生看图那条路的描述是后台补的，她发完图马上得到回复时往往还没补完；
   * 一旦降到只吃文字的那一档，手上就只剩「她发过一张图」，等于白看。
   * 这里只在真降级时等它一次：描述写进附件元数据，两路以后都用得上。
   */
  async function describeImagesForDegradedModel(agentId, messages, signal = null) {
    const ids = new Set();
    for (const row of Array.isArray(messages) ? messages : []) {
      if (row?.role !== "user" || typeof row.content !== "string") continue;
      // MARK_RE 是带 g 的共享正则，直接 matchAll 会带着上一次的 lastIndex，另起一个再扫。
      for (const match of row.content.matchAll(new RegExp(MARK_RE.source, "gu"))) ids.add(match[1]);
    }
    if (!ids.size) return 0;
    const vision = globalVision();
    const ref = normalizeModelRef(vision.model);
    if (!ref || vision.status !== "verified") {
      diagnostics({ event: "vision.degrade.skip", agentId, reason: "no-vision-model", images: ids.size });
      return 0;
    }
    let described = 0;
    for (const id of ids) {
      signal?.throwIfAborted();
      const stored = readAttachment(id, agentId);
      if (!stored?.data || String(stored.description ?? "").trim()) continue;
      try {
        const done = await describeImageWithFallback(ref, stored, "", { appearance: await visionIdentityHint(agentId) });
        if (!done?.note) continue;
        recordAttachmentDescription(id, { ...splitVisionNote(done.note), via: done.via });
        described += 1;
        diagnostics({ event: "vision.degrade.described", agentId, attachmentId: id, via: done.via });
      } catch (error) {
        diagnostics({ event: "vision.degrade.failed", agentId, attachmentId: id, error: describeError(error) });
      }
    }
    return described;
  }

  /**
   * 原生看图那条路的描述不挡着回复：先让她进场，描述随后补存到元数据里。
   *
   * 不补的话，三十天后按期限清图时这张就只剩一个字都没留下；
   * 用识图模型补最稳，没配就退回这位伙伴自己的聊天模型（它本来就能看图）。
   */
  function backfillDescriptionLater(agentId, attachmentId, said) {
    void (async () => {
      try {
        const stored = readAttachment(attachmentId, agentId);
        if (!stored?.data || stored.description) return;
        const vision = globalVision();
        const ref = (vision.model && vision.status === "verified") ? vision.model : await chatModelRefOf(agentId);
        if (!ref) return;
        const described = await describeImageWithFallback(ref, stored, said, { appearance: await visionIdentityHint(agentId) });
        if (!described?.note) return;
        recordAttachmentDescription(attachmentId, { ...splitVisionNote(described.note), via: described.via });
      } catch (error) {
        diagnostics({ event: "vision.native.describe.failed", agentId, attachmentId, error: describeError(error) });
      }
    })();
  }

  function readAttachment(id, expectedAgentId = null) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (expectedAgentId && meta.agentId !== expectedAgentId) return null;
      const data = fs.readFileSync(attachmentPath(safeId));
      return { ...meta, data };
    } catch {
      return null;
    }
  }

  /**
   * 这张旧图是不是这位伙伴的，还在，没被清。
   *
   * id 必须是自家附件的严格写法：归一化会把别的字符换成下划线，
   * 那样两个不同的 id 会撞成同一个——所以这里只认原样的 id。
   * 元数据里写的 id 也要跟请求的那个一致，别拿别的附件顶上来。
   */
  function ownAttachmentMeta(agentId, id) {
    const raw = String(id ?? "");
    if (!/^img_[A-Za-z0-9_-]{1,120}$/.test(raw)) return null;
    const meta = readAttachmentMeta(raw);
    if (!meta || meta.purgedAt) return null;
    if (String(meta.agentId ?? "") !== String(agentId ?? "")) return null;
    if (String(meta.id ?? "") !== raw) return null;
    return meta;
  }

  /** 收藏标记写回元数据。原子写：收藏过程中不能把整个元数据文件截断。 */
  function writeCollectionMeta(agentId, id, patch) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      // 属主不符不写：不能把别人的附件改成自己的收藏。
      if (String(meta.agentId ?? "") !== String(agentId ?? "")) return null;
      const next = { ...meta, collection: { ...(meta.collection ?? {}), ...patch } };
      writeJsonAtomic(metaPath, next);
      return next;
    } catch { return null; }
  }

  /** 「允许作为表情动作参考」的标记写回元数据。独立于收藏：两个标记各管各的。 */
  function writeReferenceUseMeta(agentId, id, allowed) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      // 属主不符不写：不能把别人的图授权给自己用。
      if (String(meta.agentId ?? "") !== String(agentId ?? "")) return null;
      const next = { ...meta, referenceUse: { allowed: allowed === true, at: allowed === true ? new Date().toISOString() : null } };
      writeJsonAtomic(metaPath, next);
      return next;
    } catch { return null; }
  }

  /** 这张图是不是还没发出去的私藏稿子（待分享队列里的）。 */
  function isPendingShareDraft(agentId, id) {
    if (!id) return false;
    try {
      return ownAttachmentMeta(agentId, id)?.pendingDraft === true;
    } catch { return true; }
  }

  /**
   * 清理图片时得认下这些稿子。
   *
   * 待分享的稿子还没发过，没有消息认领它——不护住的话，会被当孤儿收走，
   * 队列里就成了一张空壳。
   */
  function pendingShareAttachmentIds(storeRef = store) {
    const ids = new Set(storeRef.referencedAttachmentIds());
    for (const row of storeRef.listPendingShares?.() ?? []) ids.add(String(row.attachmentId ?? ""));
    return ids;
  }

  /** 谁发的这条消息：user 是她，assistant 是伙伴自己。查不到就说不知道。 */
  function roleOfRow(row) {
    const role = String(row?.role ?? "");
    return role === "user" || role === "assistant" ? role : null;
  }

  /** 当前这句话里能当关键词的词：按标点切开，留两字以上的，取后面几个。 */
  function keywordTokens(text) {
    return String(text ?? "")
      .split(/[\s,，。！？、；：""''（）()~…—\-]+/u)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2)
      .slice(-6);
  }

  /**
   * 扫这位伙伴的聊天历史，把「明确送给伙伴作表情」的旧图补认成收藏。
   *
   * 每个附件只认最新的一条意图：旧的赠送翻不动后来的退订，退订也不会被旧话复活。
   * 源图或赠送那句话被撤回了，收藏就退役，让手动清理能把图收走；
   * 源消息只是滚出聊天窗口（两千条上限）的话，收藏照旧留着。
   */
  function refreshImageCollections(agentId) {
    const messages = store.getThread(agentId).messages;
    let changed = 0;
    for (const intent of latestGiftIntents(messages)) {
      const meta = ownAttachmentMeta(agentId, intent.attachmentId);
      if (!meta) continue;
      const current = meta.collection ?? {};
      const sourceAt = Number(current.sourceAt ?? 0);
      // 同一句决定过：不重写，反复构造候选不能把收藏写回或翻转。
      if (current.sticker === intent.collect && String(current.sourceMessageId ?? "") === intent.messageId) continue;
      // 旧意图不能覆盖新决定：墓碑尤其不能被旧赠送复活。
      if (sourceAt && intent.at < sourceAt) continue;
      if (current.recalledSource && intent.collect && intent.at <= sourceAt) continue;
      const imageRow = messages.find((row) => String(row?.id ?? "") === intent.imageMessageId) ?? null;
      const written = writeCollectionMeta(agentId, intent.attachmentId, {
        sticker: intent.collect,
        origin: "user-gift",
        at: new Date().toISOString(),
        sourceAt: intent.at,
        sourceMessageId: intent.messageId,
        sourceImageMessageId: intent.imageMessageId,
        sourceRole: roleOfRow(imageRow),
        sourceSaid: intent.said,
        recalledSource: false,
      });
      if (written) changed += 1;
    }
    // 源图或赠送那句话被撤回了：收藏退役，手动清理能把这张图收走。
    for (const meta of listAttachmentMetas()) {
      if (String(meta?.agentId ?? "") !== String(agentId)) continue;
      if (!isCollectedSticker(meta)) continue;
      const collection = meta.collection ?? {};
      const imageRow = messages.find((row) => String(row?.id ?? "") === String(collection.sourceImageMessageId ?? ""));
      const saidRow = messages.find((row) => String(row?.id ?? "") === String(collection.sourceMessageId ?? ""));
      if (!((imageRow && imageRow.recalled) || (saidRow && saidRow.recalled))) continue;
      const written = writeCollectionMeta(agentId, meta.id, {
        sticker: false,
        at: new Date().toISOString(),
        sourceAt: Number(collection.sourceAt ?? 0) || Date.parse(saidRow?.at ?? imageRow?.at ?? "") || Date.now(),
        recalledSource: true,
      });
      if (written) changed += 1;
    }
    return changed;
  }

  /**
   * 这位伙伴还在盘上的附件元数据。
   *
   * 属主对、没清过、元数据里的 id 跟文件名一致、本体还在。
   * 消息滚出聊天记录后，翻旧图与候选仍要靠这一份。
   */
  function partnerAttachmentMetas(agentId) {
    let names = [];
    try { names = fs.readdirSync(attachmentsDir); } catch { return []; }
    const metas = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const fileId = name.slice(0, -".json".length);
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(attachmentsDir, name), "utf8"));
        // 元数据里写的 id 跟文件名对不上：不认它。
        if (String(meta?.id ?? "") !== fileId) continue;
        metas.push(meta);
      } catch { /* 坏文件跳过 */ }
    }
    return availableAttachmentMetas(metas, {
      agentId,
      hasBytes: (id) => {
        try { return fs.existsSync(attachmentPath(id)); } catch { return false; }
      },
    });
  }

  /** 每个伙伴自己的共同玩法；回忆与本轮学习共用同一份材料。 */
  function oldImageContext(agentId, { limit = OLD_IMAGE_CANDIDATE_LIMIT, keyword = "", learn = true, currentRows = null } = {}) {
    try { refreshImageCollections(agentId); } catch { /* 不挡聊天 */ }
    const messages = store.getThread(agentId).messages;
    const metas = partnerAttachmentMetas(agentId);
    const memory = store.readMemory(agentId);
    let saved = memory.sharedPlay;
    // 软撤回同样停用玩法；保留最小墓碑，避免原消息滚出后旧猜测复活。
    for (const row of messages.filter((row) => row.recalled)) saved = forgetSharedPlaySource(saved, row.id);
    const pairs = activeImagePairs(metas, messages);
    const retired = new Map();
    const book = sharedPlayBook(saved, pairs).map((entry) => {
      let recalled = false, unavailable = false;
      for (const id of entry.imageIds) {
        const meta = metas.find((item) => item.id === id);
        const withdrawn = meta && (meta.collection?.recalledSource || imageSourceRecalled(meta, messages));
        if (withdrawn) recalled = true;
        if (!meta || withdrawn || (meta.collection?.sticker === false
          && (meta.collection.origin !== "inferred-shared-play" || Number(meta.collection.sourceAt) >= Date.parse(entry.updatedAt)))) unavailable = true;
      }
      if (!unavailable || (entry.state === "stopped" && (!recalled || (!entry.title && !entry.meaning)))) return entry;
      const stopped = { ...entry, state: "stopped", corrected: true, revision: entry.revision + 1, updatedAt: new Date().toISOString(),
        ...(recalled ? { title: "", meaning: "", ...(entry.preferenceNote !== undefined ? { preferenceNote: "", preferredImageIds: [] } : {}) } : {}) };
      retired.set(entry.id, stopped);
      return stopped;
    });
    saved = saved.map((entry) => retired.get(entry.id) ?? entry);
    if (JSON.stringify(saved) !== JSON.stringify(memory.sharedPlay)) store.writeMemory(agentId, { ...memory, sharedPlay: saved });
    syncSharedPlayImages(agentId, book, { metas, messages });
    const blocked = new Set(book.filter((entry) => entry.state === "stopped").flatMap((entry) => entry.imageIds));
    const usable = metas.filter((meta) => !imageSourceRecalled(meta, messages) && !blocked.has(meta.id));
    const materials = messages.filter((row) => !row.recalled && ["user", "assistant"].includes(row.role))
      .slice(-16).map((row) => ({ id: row.id, role: row.role, text: String(row.text ?? ""), at: row.at,
        attachment: { id: row.attachment?.id ?? row.imageReuse?.attachmentId ?? "",
          description: String(metas.find((meta) => meta.id === (row.attachment?.id ?? row.imageReuse?.attachmentId))?.description ?? "").slice(0, 300) } }));
    const unchangedPairs = pairs.filter((pair) => !book.some((entry) => (entry.corrected || entry.state === "stopped" || entry.preferenceNote)
      && entry.imageIds.some((id) => id === pair.userImageId || id === pair.partnerImageId)));
    let candidates = selectOldImageCandidates({ messages, metas: usable, agentId, limit, keyword });
    let promptBook = book, promptPairs = unchangedPairs, promptMaterials = materials, offerLearning = learn;
    if (currentRows) {
      const received = currentRows.map((row) => row.text ?? "").join("\n");
      const refersToImage = /这张|那张|哪张|刚才.{0,8}(?:图|照片)|原图|旧图|新版|同一张|画的是|\bOC\b/iu.test(received);
      const aboutPlay = /暗号|这个梗|接梗|这[个条]别玩|偏爱哪张|(?:以后|下次).{0,24}(?:就|都)(?:是|叫|当|用)|再(?:来|说)一次/u.test(received);
      const recent = materials.slice(-4);
      const currentIds = new Set(currentRows.map((row) => row.id));
      const previousImageId = recent.findLast((row) => !currentIds.has(row.id) && row.attachment.id)?.attachment.id ?? "";
      const imageIds = new Set(currentRows.flatMap((row) => [row.attachment?.id,
        messages.find((source) => source.id === row.quote?.messageId && !source.recalled)?.attachment?.id]).filter(Boolean));
      if ((refersToImage || aboutPlay) && previousImageId) imageIds.add(previousImageId);
      const matches = (rows, getText, minScore = 6, query = received) => new Set(rankByOverlap(query, rows, { getText, minScore }).map(({ row }) => row));
      const playQuery = aboutPlay || refersToImage ? [received, ...recent.filter((row) => !currentIds.has(row.id) && row.role === "user").map((row) => row.text)].join("\n") : received;
      const playHits = matches(book, (row) => `${row.title} ${row.meaning}`, 3, playQuery);
      const pairHits = matches(unchangedPairs, (row) => `${row.name} ${row.meaning}`, 6, playQuery);
      promptPairs = unchangedPairs.filter((row) => imageIds.has(row.userImageId) || imageIds.has(row.partnerImageId) || pairHits.has(row));
      promptBook = book.filter((row) => playHits.has(row) || row.imageIds.some((id) => imageIds.has(id)));
      for (const row of promptBook) for (const id of row.imageIds) imageIds.add(id);
      for (const row of promptPairs) { imageIds.add(row.userImageId); imageIds.add(row.partnerImageId); }
      const imageHits = matches(candidates, (row) => `${row.title} ${row.description} ${row.said}`);
      // 收藏是她明确递过来的素材，不跟着本轮话题收窄：源消息滚出聊天记录后，
      // 它在账里已经找不到尾巴，只按相关性筛就永远进不来（2026-12-02 修）。
      // 普通旧图仍只露这一轮贴得上的，减负的意图不变。
      candidates = candidates.filter((row) => row.as === "sticker" || imageIds.has(row.id) || imageHits.has(row));
      const playful = /[😂🤣😏😼🤭]|哈哈|笑死|逗你|斗图/u;
      const playfulExchange = playful.test(received) && recent.some((row) => row.role === "assistant" && playful.test(row.text));
      offerLearning = learn && (imageIds.size > 0 || aboutPlay || promptBook.length > 0 || playfulExchange);
      promptMaterials = offerLearning ? recent : [];
    }
    return { book, materials, metas, promptBook, promptMaterials, offerLearning, text: [
      formatOldImageCandidates(candidates),
      formatImagePairPrompt(promptPairs, messages),
      sharedPlayPrompt(promptBook, promptMaterials, { learn: offerLearning }),
    ].filter(Boolean).join("\n\n") };
  }

  function freshSharedImageReply(book, rows, id) {
    const index = rows.findLastIndex((row) => row.role === "user" && !row.recalled);
    const incoming = rows[index]?.attachment?.id;
    return Boolean(incoming && book.some((entry) => entry.state !== "stopped" && entry.imageIds.includes(incoming) && entry.imageIds.includes(id))
      && !rows.slice(index + 1).some((row) => row.role === "assistant" && !row.recalled
        && (row.imageReuse?.attachmentId ?? row.attachment?.id) === id));
  }

  /** 把已落账的推测素材收进私人收藏；停止后只撤销推测收藏，不抹用户明确收藏。 */
  function syncSharedPlayImages(agentId, book, { metas = partnerAttachmentMetas(agentId), messages = store.getThread(agentId).messages } = {}) {
    const active = new Set(book.filter((entry) => entry.state !== "stopped").flatMap((entry) => entry.imageIds));
    for (const meta of metas) {
      const inferred = meta.collection?.origin === "inferred-shared-play";
      if (meta.collection?.recalledSource || (meta.collection?.sticker === false && !inferred && Number(meta.collection.sourceAt) > 0)) continue;
      if (active.has(meta.id) && !imageSourceRecalled(meta, messages)) {
        if (meta.collection?.sticker === true) continue;
        const source = messages.find((row) => row.attachment?.id === meta.id && !row.imageReuse && !row.recalled);
        writeCollectionMeta(agentId, meta.id, { sticker: true, origin: "inferred-shared-play", at: new Date().toISOString(),
          sourceAt: Date.now(), sourceMessageId: "", sourceImageMessageId: source?.id ?? "", sourceRole: source?.role ?? meta.collection?.sourceRole ?? null });
      } else if (inferred && meta.collection.sticker === true) {
        writeCollectionMeta(agentId, meta.id, { sticker: false, sourceAt: Date.now() });
      }
    }
  }

  /**
   * 这段对话里她发过、且本地读得到的表情（开关开着时）。
   *
   * 只看本对话、只收本地读得到的、只给编号和一句话说明——原图不进这里。
   * 外部 App 的私有图库、别的对话、普通照片，都不在其中。
   */
  function conversationStickerSources(agentId, { usedIds = [] } = {}) {
    if (store.getGlobalSettings().stickerInspirationEnabled !== true) return [];
    const messages = store.getThread(agentId).messages;
    return conversationStickerCandidates({
      messages,
      usedIds,
      isReadable: (id) => Boolean(readOwnSticker(ctx.dataDir, id)),
      describe: (id) => {
        const row = readOwnSticker(ctx.dataDir, id)?.row ?? null;
        return {
          title: String(row?.description ?? "").trim(),
          action: [...(row?.emotion ?? []), ...(row?.scene ?? [])]
            .map((value) => String(value ?? "").trim()).filter(Boolean).slice(0, 3).join("、"),
        };
      },
    })
      .map((row) => ({ ...row, kind: "conversation-sticker", path: ownStickerPath(ctx.dataDir, row.id) }))
      .filter((row) => Boolean(row.path));
  }

  /**
   * 她最近发来的那张图（2026-12-02）：做自制表情时拿它当动作参考。
   *
   * 只看她自己发的、没撤回的，取最晚一张——她刚说「照着做一个你的」，
   * 指的就是眼前这张，不用再去猜是哪张。
   */
  function latestHerImageSource(agentId, { lookback = 12 } = {}) {
    const messages = store.getThread(agentId).messages;
    const span = Math.max(1, Math.floor(Number(lookback) || 12));
    for (let i = messages.length - 1, seen = 0; i >= 0 && seen < span; i -= 1, seen += 1) {
      const row = messages[i];
      if (row?.role !== "user" || row.recalled) continue;
      if (row.attachment?.id) {
        const path = attachmentPath(row.attachment.id);
        if (path && fs.existsSync(path)) {
          return { id: row.attachment.id, kind: "attachment", path, title: String(row.attachment.description ?? "").slice(0, 80) };
        }
      }
      if (row.kind === "sticker") {
        const id = (row.bubbles ?? []).map((piece) => stickerIdFromBubble(String(piece))).find(Boolean) ?? "";
        const path = id ? ownStickerPath(ctx.dataDir, id) : null;
        if (path) return { id, kind: "conversation-sticker", path, title: "" };
      }
    }
    return null;
  }

  /**
   * 按编号把她那张图找回来。
   *
   * 欠条是跨轮存的，轮到兜现时已经聊过去很多句，靠「最近 12 条」找不回那张图，
   * 欠条里存了编号就按编号拿（2026-12-02）。
   */
  function imageSourceById(agentId, id) {
    const safe = String(id ?? "").trim();
    if (!safe) return null;
    const path = attachmentPath(safe);
    if (path && fs.existsSync(path)) return { id: safe, kind: "attachment", path, title: "" };
    const stickerPath = ownStickerPath(ctx.dataDir, safe);
    if (stickerPath) return { id: safe, kind: "conversation-sticker", path: stickerPath, title: "" };
    return null;
  }

  /**
   * 这张动作参考现在还合不合法。
   *
   * 表情来源：开关撤了、那张图没了、那条话被撤回了，都算作废。
   * 逐张授权的图：她撤回授权就当场作废。
   */
  function stickerSourceStillAllowed(agentId, source) {
    if (!source?.id) return false;
    if (source.kind === "conversation-sticker") {
      if (store.getGlobalSettings().stickerInspirationEnabled !== true) return false;
      if (!ownStickerPath(ctx.dataDir, source.id)) return false;
      return store.getThread(agentId).messages.some((row) => row.role === "user" && row.kind === "sticker" && !row.recalled
        && (row.bubbles ?? []).some((piece) => stickerIdFromBubble(String(piece)) === source.id));
    }
    const meta = ownAttachmentMeta(agentId, source.id);
    return Boolean(meta && normalizeReferenceUse(meta.referenceUse).allowed
      && store.getThread(agentId).messages.some((row) => row.role === "user" && !row.recalled && row.attachment?.id === source.id));
  }

  /**
   * 让伙伴自己挑一张动作参考：只给编号和一句话说明，不给图。
   *
   * ta 可以挑，也可以说这一轮不做；不默认总挑第一张。挑不出来就算没挑。
   */
  async function partnerPicksStickerSource(agentId, candidates = []) {
    const rows = Array.isArray(candidates) ? candidates : [];
    if (!rows.length) return "";
    const ref = await chatModelRefOf(agentId);
    if (!ref) return "";
    try {
      const requestId = `sticker-source-${agentId}-${Date.now().toString(36)}`;
      const raw = await withModelDeadline(ctx, {
        requestId, timeoutMs: 15_000, operation: "sticker-source", diagnostics,
        run: async () => {
          const response = await ctx.models.stream({
            requestId, provider: ref.provider, model: ref.model,
            messages: [{ role: "user", content: stickerChoicePrompt(rows) }],
            maxTokens: 120, temperature: 0.4,
          });
          return typeof response?.text === "function" ? await response.text() : "";
        },
      });
      let text = "";
      for (const line of String(raw).split(/\r?\n/u)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "error") throw new Error(row.message || "模型调用失败");
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
      const picked = parseStickerChoice(text, rows.map((row) => row.id));
      diagnostics({ event: "sticker.source.picked", agentId, picked: picked || "none", candidates: rows.length });
      return picked;
    } catch (error) {
      diagnostics({ event: "sticker.source.failed", agentId, error: describeError(error) });
      return "";
    }
  }

  /**
   * 待分享稿子的源状态：她撤回了授权、或源话被撤回，当场作废。
   *
   * 只看这位伙伴自己的附件与这段对话里的表情；没授权过的图不进这张表。
   */
  function pendingShareSourceStates(metas = [], messages = []) {
    const states = {};
    for (const meta of Array.isArray(metas) ? metas : []) {
      if (!meta?.id) continue;
      const allowed = referenceUseAllowed(meta);
      const recalled = Boolean(imageSourceRecalled(meta, messages));
      if (allowed || recalled) states[meta.id] = { allowed, recalled };
    }
    // 这段对话里的表情来源：开关开着、还在本地、那条话没被撤回，才算数。
    const inspiration = store.getGlobalSettings().stickerInspirationEnabled === true;
    for (const id of conversationStickerIds(messages)) {
      const live = messages.some((row) => row.role === "user" && row.kind === "sticker" && !row.recalled
        && (row.bubbles ?? []).some((piece) => stickerIdFromBubble(String(piece)) === id));
      const readable = Boolean(readOwnSticker(ctx.dataDir, id));
      states[id] = { allowed: inspiration && live && readable, recalled: !live };
    }
    return states;
  }

  /** 表情许可：与挑图那条路用同一套规矩，不能因为是旧图就绕过「别发表情」。 */
  function stickerPolicyFor(agentId, currentContext = {}) {
    const knowing = store.getKnowing(agentId);
    const partnerAdaptation = store.getPartnerAdaptation(agentId);
    const userAdaptation = store.getUserAdaptation();
    return resolveStickerPolicy({
      relationship: effectiveRelationship(knowing),
      personality: knowing.personality,
      guides: [...userAdaptation.guides, ...partnerAdaptation.guides],
      context: { kind: "reply", lifeDay: dayKey(new Date()), ...currentContext },
      runtime: adaptationFeedbackRuntime(agentId),
    });
  }

  /**
   * 这张旧图能不能发出去。
   *
   * 属主、字节还在、没被撤回、在本伙伴历史或已收藏，四条都得过。
   * 当表情发的还必须是收作表情的那几张，且不违反她定下的表情许可。
   */
  function prepareOldImage(agentId, request, { messages = [], playBook = [], allowRequestedOriginal = false, pendingIds = null } = {}) {
    if (!request) return { ok: false, reason: "none" };
    const id = String(request.id ?? "");
    const as = request.as === "sticker" ? "sticker" : "image";
    // 待分享队列：id → 稿子种类（日常照还是自制表情）。种类对不上就不许换通道发。
    const pendingKind = (() => {
      if (!pendingIds) return "";
      if (typeof pendingIds.get === "function") return String(pendingIds.get(id) ?? "");
      return pendingIds.has?.(id) ? "photo" : "";
    })();
    const meta = ownAttachmentMeta(agentId, id);
    if (!meta) return { ok: false, reason: "missing" };
    if (meta.collection?.recalledSource) return { ok: false, reason: "recalled" };
    const stored = readAttachment(id, agentId);
    if (!stored?.data?.length) return { ok: false, reason: "missing" };
    const rows = Array.isArray(messages) ? messages : [];
    const inHistory = rows.some((row) => row?.attachment?.id === id && !row.recalled);
    const collected = isCollectedSticker(meta);
    // 她撤回了送图的那句话或那张图：那就算了，不能把收回去的东西再发出去。
    const saidId = String(meta.collection?.sourceMessageId ?? "");
    const saidRow = saidId ? rows.find((row) => String(row?.id ?? "") === saidId) : null;
    const imageId = String(meta.collection?.sourceImageMessageId ?? "");
    const imageRow = imageId ? rows.find((row) => String(row?.id ?? "") === imageId) : null;
    if (saidRow?.recalled || imageRow?.recalled) return { ok: false, reason: "recalled" };
    // 只有被撤回的消息认着它：也算收回去了。
    const holders = rows.filter((row) => row?.attachment?.id === id);
    if (holders.length && !holders.some((row) => !row.recalled)) return { ok: false, reason: "recalled" };
    const recentUser = [...rows].reverse().find((row) => row?.role === "user" && !row.recalled);
    const askText = String(recentUser?.text ?? "");
    const explicitlyAsked = allowRequestedOriginal && !/(?:别|不要|不用|不许|停止|取消)[^。！？!?\n]{0,8}(?:发|给|看|图|用)/u.test(askText)
      && (requestsResend(askText) || /(?:发|给|找|拿|看|翻)[^。！？!?\n]{0,8}(?:原图|图片|照片|那张|这张)|(?:那张|这张)[^。！？!?\n]{0,6}(?:图|照片)[^。！？!?\n]{0,4}(?:呢|在哪|给我|发我|看看)/u.test(askText));
    const stopped = playBook.some((entry) => entry.state === "stopped" && entry.imageIds.includes(id));
    // 停梗不等于删除原件：自动投递双通道都挡住，点名索要时仍可取原图。
    if (stopped && !(as === "image" && explicitlyAsked)) return { ok: false, reason: "stopped-play" };
    // 取消收藏不能被在途偏好稿或切换到普通图片通道绕过；明确索要原件仍可取回。
    const removed = meta.collection?.sticker === false && meta.collection?.origin !== "inferred-shared-play" && Number(meta.collection.sourceAt) > 0;
    if (removed && !(as === "image" && explicitlyAsked)) return { ok: false, reason: "not-collected" };
    if (as === "sticker") {
      const inferred = playBook.some((entry) => entry.state !== "stopped" && entry.imageIds.includes(id));
      // 自制表情草稿：还没发过的，只能当表情发（as=sticker），不许当普通图挂出去。
      if (!collected && !inferred && pendingKind !== "sticker") return { ok: false, reason: "not-collected" };
      const policy = stickerPolicyFor(agentId);
      if (policy.hardBlocked) return { ok: false, reason: "policy" };
      if (policy.restrictToSpecific && !policy.allowedIds.map(String).includes(id)) return { ok: false, reason: "policy" };
      if (policy.deniedIds.map(String).includes(id)) return { ok: false, reason: "policy" };
    } else if (!inHistory && !collected) {
      // 待分享队列里的稿子：还没发过，所以不在旧图候选里，但可以由这一轮取用。
      if (!(as === "image" && pendingKind === "photo")) return { ok: false, reason: "unknown" };
    }
    // 同一张别连着刷：她明确要你再发一次，才可以再发同一张。
    if (!requestsResend(askText) && !(stopped && explicitlyAsked)) {
      const usedRecently = rows.slice(-6).some((row) => row?.role === "assistant" && !row.recalled
        && (row?.attachment?.id === id || row?.imageReuse?.attachmentId === id));
      if (usedRecently && !freshSharedImageReply(playBook, rows, id)) {
        return { ok: false, reason: "recent-duplicate" };
      }
    }
    const rest = { ...stored };
    delete rest.data;
    return {
      ok: true,
      id,
      as,
      meta: rest,
      // 当普通图重发：挂原附件 id，不复制字节。
      // 描述与标题一并带上：不然下一轮就当这张图没内容了。
      attachment: as === "image"
        ? {
          id: rest.id,
          name: rest.name,
          mimeType: rest.mimeType,
          size: rest.size,
          ...(rest.description ? { description: rest.description } : {}),
          ...(rest.title ? { title: rest.title } : {}),
          reused: true,
          originalAt: rest.at,
        }
        : null,
    };
  }

  /**
   * 生图那条路最近是不是刚撞过墙（2026-12-06）。
   *
   * 额度打满、通道不通的时候，每轮都先去试一次、等三到六十秒失败，再垫存货：
   * 她会先看到一句「再试一回」，过几秒才见到图。知道通道刚挂过，就直接从存货出，不等。
   *
   * 2026-12-07：以前一律三十分钟，可她的生图限额是五小时一个窗口，
   * 三十分钟后照样“能拍”，于是又去试、又失败、又来一轮。现在按连续失败次数逐级拉长：
   * 一次三十分钟，两次两小时，三次往上按五小时算——跟额度窗口对得上，不多花那份冤枉钱。
   */
  const IMAGE_CHANNEL_COOLDOWN_MS = [30 * 60_000, 2 * 60 * 60_000, 5 * 60 * 60_000];

  function imageChannelCoolingDown(agentId, now = Date.now()) {
    try {
      const state = store.getProactiveState(agentId).imageChannel ?? null;
      const at = Date.parse(String(state?.failedAt ?? "")) || 0;
      if (!at) return false;
      const streak = Math.max(1, Math.min(Number(state?.failStreak) || 1, IMAGE_CHANNEL_COOLDOWN_MS.length));
      return now - at < IMAGE_CHANNEL_COOLDOWN_MS[streak - 1];
    } catch { return false; }
  }

  /**
   * 备稿池里有没有一张能顶上这一轮的照片（2026-12-07）。
   *
   * 只算分，不准备、不记诊断、不动池子：它要能用在一轮开口之前的预判里。
   * 自拍不算——那得是本人出镜，旧图顶不了。
   */
  function stockPhotoCovers(agentId, text = "") {
    try {
      const rows = store.getPendingShares(agentId)
        .filter((entry) => entry && entry.kind === "photo" && entry.attachmentId);
      if (!rows.length) return false;
      return rankByOverlap(String(text ?? ""), rows, {
        getText: (row) => [row.title, row.description, row.visual, row.sourceTitle].filter(Boolean).join(" "),
        minScore: 3,
      }).length > 0;
    } catch { return false; }
  }

  /**
   * 这一轮到底能不能把图给到她（2026-12-07）。
   *
   * 实测：她一句「拍张照嘛」，这边先答了「要得 我拍」，后台生图却撞上限额，
   * 兜底只能抽一张不相干的旧图。答应在前、本钱在后，就成了说假话。
   * 开口之前先算一次：档位开着、额度还在、通道没在冷却，三样齐了才算能拍；
   * 不出镜的图，备稿池里有对得上这一轮话题的照片也算本钱。
   */
  function imageDeliveryOutlook(agentId, { text = "", self = false } = {}) {
    let tierOn = true;
    try {
      tierOn = store.getGlobalSettings().imageTier !== "off" && store.getPartnerSettings(agentId).imageTier !== "off";
    } catch { tierOn = false; }
    const quotaOk = Boolean(imageQuota?.available(agentId));
    const channelOk = !imageChannelCoolingDown(agentId);
    const canGenerate = tierOn && quotaOk && channelOk;
    const stock = !self && stockPhotoCovers(agentId, text);
    return {
      canGenerate,
      stock,
      canDeliver: canGenerate || stock,
      reason: canGenerate ? "generatable" : stock ? "stock" : !tierOn ? "tier-off" : !quotaOk ? "quota" : "channel-down",
    };
  }

  /**
   * 这一轮她要看图时，先从备稿池里找一张对得上话题的照片（2026-12-06）。
   * 池子是主图库，现拍是缺货才走的备用入口：以前反着来，池里躺着对题的图还去拍。
   * 对不上题就不给——宁可现拍，也别拿一张不相干的顶着。
   */
  function takeChatStockPhoto(agentId, { text = "", requireTopic = true } = {}) {
    try {
      const rows = store.getPendingShares(agentId)
        .filter((entry) => entry && entry.kind === "photo" && entry.attachmentId);
      if (!rows.length) return null;
      // 中文没有空格，按词切分靠不住（实机：「你手边那杯咖啡还在不」跟整句比，一句也对不上）。
      // 用已有的字面重合度打分：二字重合，天天见的虚词不当锚点。
      const ranked = rankByOverlap(String(text ?? ""), rows, {
        getText: (row) => [row.title, row.description, row.visual, row.sourceTitle].filter(Boolean).join(" "),
        minScore: 3,
      }).sort((a, b) => b.score - a.score);
      // requireTopic=false：她已经在直接催图了，就别再挑题目，拿最新的那张。
      const list = ranked.length
        ? ranked
        : (requireTopic ? [] : [...rows]
          .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))
          .map((row) => ({ row })));
      if (!list.length) return null;
      const messages = store.getThread(agentId).messages;
      const pendingIds = new Map(rows.map((entry) => [String(entry.attachmentId), "photo"]));
      const tried = [];
      for (const { row } of list) {
        const prepared = prepareOldImage(agentId, { id: String(row.attachmentId), as: "image" }, { messages, pendingIds });
        if (prepared?.ok && prepared.attachment) return prepared;
        tried.push(`${row.attachmentId}:${prepared?.reason ?? "unknown"}`);
      }
      diagnostics({ event: "chat.image.stock.none", agentId, requireTopic, tried });
      return null;
    } catch { return null; }
  }

  /**
   * 生图这条路断了的时候，从备稿池里拿一张顶上（2026-12-06）。
   *
   * 优先跟这一轮由头对得上的（同城、同来源），其次最新的那张。
   * 用旧图那套 prepareOldImage 过一遍：最近刚发过、被撤回、停梗的都挡掉。
   * 找不到就返回 null，让调用方照旧认栽，不硬凑。
   */
  function takeStockPhotoForPromise(agentId, row) {
    try {
      const rows = store.getPendingShares(agentId)
        .filter((entry) => entry && entry.kind === "photo" && entry.attachmentId);
      if (!rows.length) return null;
      const scene = row?.meta?.photoScene ?? null;
      const wantSource = String(scene?.source ?? "");
      const wantCity = normalizeLifeCity(scene?.city ?? "");
      // 同一张图得分一样时，再看字面重合：这句话说的是雾、是雪、是窗台，得能在那张图的描述里找到。
      // 实机（2026-12-07 09:22）：没得分再按时间取最新，抽中的是一张电影题材的城市画面，
      // 配的却是「雾里拍出来白糊糊一片」。一样都对不上的图，不许顶上。
      const byText = new Map(rankByOverlap([row?.caption, row?.prompt].filter(Boolean).join(" "), rows, {
        getText: (entry) => [entry.title, entry.description, entry.visual, entry.sourceTitle].filter(Boolean).join(" "),
        minScore: 3,
      }).map(({ row: entry, score }) => [String(entry.attachmentId), score]));
      const score = (entry) => (wantSource && String(entry.sourceKind ?? "") === wantSource ? 2 : 0)
        + (wantCity && normalizeLifeCity(entry.city ?? "") === wantCity ? 1 : 0)
        + (byText.get(String(entry.attachmentId)) ?? 0);
      const ranked = rows.map((entry) => ({ entry, score: score(entry) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || String(b.entry.createdAt ?? "").localeCompare(String(a.entry.createdAt ?? "")))
        .map((item) => item.entry);
      if (!ranked.length) {
        // 池里有货，但没一张跟这一轮对得上：宁可认栽，也不拿不相干的图冒充现拍。
        diagnostics({ event: "photo.commission.stock.none", agentId, photos: rows.length });
        return null;
      }
      const messages = store.getThread(agentId).messages;
      const pendingIds = new Map(rows.map((entry) => [String(entry.attachmentId), "photo"]));
      for (const entry of ranked) {
        const prepared = prepareOldImage(agentId, { id: String(entry.attachmentId), as: "image" }, { messages, pendingIds });
        if (!prepared?.ok || !prepared.attachment) continue;
        return { attachment: prepared.attachment, entry, meta: prepared.meta };
      }
      return null;
    } catch { return null; }
  }

  /**
   * 备稿池里翻一张对得上这一轮的照片（2026-12-06）。
   *
   * 池子是主图库：主动想发图时先看这里，缺货才现拍。
   * 对得上的意思有两层：城市插画、街景这种有明确来源的，看来源和城市；
   * 其他情景照没有题材，就看手上话题词能不能落到那张图的标题或画面描述里。
   * 一样都对不上就返回空，宁可现拍也不糊一张不相干的。
   */
  function pickStockPhotoForShare(agentId, share) {
    try {
      const want = String(share?.source ?? "");
      const wantCity = normalizeLifeCity(share?.city ?? "");
      const keyword = Array.isArray(share?.keyword) ? share.keyword.join(" ") : String(share?.keyword ?? "");
      const themed = want === "city-illustration" || want === "street";
      const photos = store.getPendingShares(agentId).filter((entry) => entry && entry.kind === "photo");
      const byTopic = new Set(keyword.trim()
        ? rankByOverlap(keyword, photos, {
          getText: (row) => [row.title, row.description, row.visual, row.sourceTitle].filter(Boolean).join(" "),
          minScore: 3,
        }).sort((a, b) => b.score - a.score).slice(0, 2).map((hit) => String(hit.row.attachmentId))
        : []);
      const rank = (row) => (themed && String(row.sourceKind ?? "") === want ? 4 : 0)
        + (wantCity && normalizeLifeCity(row.city ?? "") === wantCity ? 2 : 0)
        + (byTopic.has(String(row.attachmentId)) ? 1 : 0);
      const hit = store.getPendingShares(agentId)
        .filter((row) => row && row.kind === "photo" && Boolean(row.attachmentId)
          && fs.existsSync(attachmentPath(row.attachmentId)))
        .map((row) => ({ row, score: rank(row) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score
          || String(b.row.createdAt ?? "").localeCompare(String(a.row.createdAt ?? "")))[0];
      return hit ? String(hit.row.attachmentId) : "";
    } catch { return ""; }
  }

  /** 扫一遗元数据，找这位伙伴发过的同一份文件。老图没有 hash，自然不命中。 */
  function findAttachmentByHash(hash, agentId, mimeType) {
    let names = [];
    try { names = fs.readdirSync(attachmentsDir); } catch { return null; }
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(attachmentsDir, name), "utf8"));
        if (meta.pendingDraft || !isReusableAttachment(meta, { hash, agentId, mimeType })) continue;
        // 元数据在、文件没了就不算命中：否则她会拿到一条点开是空白的记录。
        if (!fs.existsSync(attachmentPath(meta.id))) continue;
        return meta;
      } catch { /* 坏掉的元数据跳过，不因此挡住她发图 */ }
    }
    return null;
  }

  /** 同一份文件又被发了一次：只记一笔时间，不重新落盘。 */
  function touchAttachment(meta) {
    const next = touchAttachmentMeta(meta);
    const metaPath = path.join(attachmentsDir, `${String(meta.id).replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
    try { fs.writeFileSync(metaPath, JSON.stringify(next, null, 2), "utf8"); } catch { /* 记不上时间也不耽误她发图 */ }
    return next;
  }

  /**
   * 识图结果绑到附件上：短标题用来找，完整描述用来回忆。
   *
   * 两者都存在图片自己的元数据里，跟她翻聊天记录的路径无关——
   * 那张消息就算早滑出上下文了，图遣还得回来。
   */
  function recordAttachmentDescription(id, { title, description, via }, now = new Date().toISOString()) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      const next = {
        ...meta,
        title: String(title ?? "").trim().slice(0, 80) || meta.title || "",
        description: String(description ?? "").trim().slice(0, 4000) || meta.description || "",
        describedAt: now,
        describedVia: String(via ?? "").trim() || meta.describedVia || "",
      };
      fs.writeFileSync(metaPath, JSON.stringify(next, null, 2), "utf8");
      return next;
    } catch { /* 描述写不上不影响这次发送，下次重看还能再补 */ }
    return null;
  }

  /**
   * 图片的来路（比如街景自拍里那张真实街景的出处）绑到附件自己的元数据里。
   * 跟描述一样存在附件上：那条消息就算滑出上下文了，来路还在。
   */
  function recordAttachmentSource(id, source) {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      fs.writeFileSync(metaPath, JSON.stringify({ ...meta, source }, null, 2), "utf8");
      return true;
    } catch { /* 来路写不上不影响这次发送 */ }
    return false;
  }

  function saveAttachment({ name, mimeType, data, agentId, pendingDraft = false }) {
    const claimedType = String(mimeType ?? "").toLowerCase();
    if (!ATTACHMENT_TYPES.has(claimedType)) throw new Error("只支持 PNG、JPG、GIF 和 WebP 图片");
    const raw = String(data ?? "").replace(/^data:[^,]+,/, "");
    if (!isStrictBase64(raw)) throw new Error("图片数据格式不正确");
    const bytes = Buffer.from(raw, "base64");
    if (!bytes.length || bytes.length > ATTACHMENT_MAX_BYTES) throw new Error("图片太大了，单张上限 10MB");
    // 以字节为准，不以声称的类型为准：浏览器给的 mimeType 跟着扩展名与 Content-Type 走，
    // 改名后的文件会带着错的类型过来（一张 PNG 叫 .jpg，声称就是 image/jpeg）。
    // 先按魔数认出真实格式；认不出时才退回声称的类型，那道家底校验照旧生效。
    const detectedType = detectImageType(bytes);
    const cleanType = detectedType ?? claimedType;
    if (!detectedType && !imageBytesMatchMime(bytes, cleanType)) throw new Error("图片内容与文件类型不一致");
    // 同一份文件发第二遍：复用原件，只在消息里留一条新的时间。
    // 先查复用再查总量：复用的不占新空间，不能因为“满了”就把一个旧图发不出去。
    const hash = contentHash(bytes);
    const existing = pendingDraft ? null : findAttachmentByHash(hash, agentId, cleanType);
    if (existing) {
      const touched = touchAttachment(existing);
      return { ...touched, data: bytes, reused: true };
    }
    // 她自己拍板过的：不要拿「图满了」挡在聊天里。图片总量不再当门槛，
    // 到多少只在设置页里报个数，删不删是她按的按钮。真正可能把人卡住的只剩硬盘本身。
    if (!hasDiskRoomFor(bytes.length)) throw new Error("磁盘空间不够了，先腾点地方再发");
    const id = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_");
    const binPath = attachmentPath(safeId);
    const metaPath = path.join(attachmentsDir, `${safeId}.json`);
    const binTemp = `${binPath}.tmp_${process.pid}_${Date.now()}`;
    const metaTemp = `${metaPath}.tmp_${process.pid}_${Date.now()}`;
    const now = new Date().toISOString();
    const meta = { id: safeId, agentId: String(agentId ?? ""), name: String(name ?? "图片").trim().slice(0, 120) || "图片", mimeType: cleanType, size: bytes.length, at: now, hash, lastSeenAt: now, occurrences: 1, ...(pendingDraft ? { pendingDraft: true } : {}) };
    try {
      fs.writeFileSync(binTemp, bytes);
      fs.renameSync(binTemp, binPath);
      fs.writeFileSync(metaTemp, JSON.stringify(meta, null, 2), "utf8");
      fs.renameSync(metaTemp, metaPath);
      return { ...meta, data: bytes };
    } catch (error) {
      for (const file of [binTemp, metaTemp, binPath, metaPath]) {
        try { fs.rmSync(file, { force: true }); } catch { /* 回滚失败仍把原错误抛给上层 */ }
      }
      throw error;
    }
  }

  // 生图发生在异步聊天回合中，不能继承已经结束的HTTP调用凭证。
  // 私有自服务只接本进程已预占的工作号，不接外部路径、模型或任意生图参数。
  const chatImageJobs = new Map();
  let chatImageServiceReady = false;
  let chatImageServiceError = null;
  async function generateChatImage(_ctx, options, reservation, canStart) {
    if (!chatImageServiceReady) throw Object.assign(new Error("聊天生图服务尚未就绪"), { imageOutcome: "failed" });
    const job = { options, canStart, started: false, result: null };
    chatImageJobs.set(reservation, job);
    try {
      const response = await ctx.bus.request("app:chahuahui/chat-image-generate", { id: reservation }, { timeout: 330_000 });
      if (!response?.ok || !job.result) throw Object.assign(new Error(response?.message || "生图结果未能取回"), { imageOutcome: response?.imageOutcome || "unknown" });
      return job.result;
    } finally { chatImageJobs.delete(reservation); }
  }

  /**
   * 街景自拍那一路：人物在前（认参考照），真实街景在后（第二张参考图）。
   * 参考图的顺序有讲究：角色在前、已验证的街景在后。
   */
  function streetScenePromptPrefix() {
    return "生成一张自拍情景图。第一张参考图是唯一的人物外貌和画风参考；保持脸、发型、眼睛、配饰与原本的画风。第二张参考图只管地点：沿用相同的街道走向、建筑轮廓与路面，不照搬路人。人物自然站在取景一侧，保留可辨认的街巷纵深，像手机前置镜头随手拍的一张。不增加虚构店招、文字或水印。";
  }

  /**
   * 自制表情那一路：两张参考图各管一头。
   *
   * 第一张是她明确授权的动作参考（神态、动作、画风），第二张是当前角色的参考照。
   * 顺序不能反：反了就会把别人的神态安到 ta 自己脸上。
   *
   * 文案按她自己的做法写（2026-12-02 对照）：她拿一句「参考图1人物动作神态和画风，
   * 给图二人物做一个一样的表情包」就做出了很正的效果；这边堆了一堆否定句反而两头不靠，
   * 画风被她那句「不照搬画风」准确避开，瓶子也被忽略。短、直、只说两张图各干什么。
   */
  function stickerPromptPrefix() {
    return stickerDraftPrompt();
  }

  /**
   * 给审图模型的构图意图：只有固定类别说明。
   *
   * 刻意不用模型写的那句画面描述：它可能夹着聊天里的细节，而审图走的是另一家供应商，
   * 那边不该拿到这些。普通图只按 self 分两种固定说法；城市插画与真实街景各用一条固定说明。
   */
  function imageReviewIntent({ request, illustration = false, streetScene = null, stickerScene = false }) {
    if (stickerScene) return "一张静态表情图：角色做出参考图里的神态动作";
    if (streetScene) return "真实街景自拍：人物在前，已核过出处的真实街景在后";
    if (illustration) return "城市插画：按同城公开文字材料画的城市街景";
    return request?.self
      ? "一张人物出镜的生活照：这位伙伴自己在画面里"
      : "一张没有人出镜的生活照：画面里只有物件、食物或风景";
  }

  /**
   * 二次检查开着的时候，得先有配好并验过的识图模型。
   * 没有就不画：画出来也没人审，白花一次生图额度。
   */
  // 「关于我」的存储位置：一份设置 + 一张可选的形象图（2026-11-27）。
  const userProfileDir = path.join(ctx.dataDir, "v2", "user-profile");
  // 衣橱：每个风格一张参考图，图存在盘上，账存在设置里。
  const closetDir = path.join(ctx.dataDir, "v2", "closet");
  const closetBusy = new Set();
  // 后台画失败的原因先记着，前端轮询时能看到；下一次开画就清掉。
  const closetErrors = new Map();

  function closetStatus() {
    const base = closetSummary(readCloset());
    // 「用我这身」不是生成出来的：有形象图就能用，没传就不摆这一格。
    const hasPhoto = Boolean(findUserPhotoFile());
    const index = base.styles.findIndex((row) => row.id === CLOSET_OWN_ID);
    if (index >= 0) {
      if (hasPhoto) base.styles[index] = { ...base.styles[index], ready: true, own: true };
      else base.styles.splice(index, 1);
    }
    if (base.active === CLOSET_OWN_ID && !hasPhoto) base.active = "";
    return { ...base, generating: [...closetBusy], errors: Object.fromEntries(closetErrors) };
  }

  function readCloset() {
    return normalizeCloset(store.getGlobalSettings().closet);
  }

  function findClosetFile(styleId) {
    if (!fs.existsSync(closetDir)) return null;
    const name = fs.readdirSync(closetDir).find((row) => row.startsWith(`${styleId}.`));
    return name ? path.join(closetDir, name) : null;
  }

  /** 她传的那张形象图（只存一张）。衣橱拿它定画风，不拿它画人。 */
  function findUserPhotoFile() {
    if (!fs.existsSync(userProfileDir)) return null;
    const name = fs.readdirSync(userProfileDir).find((row) => row.startsWith("photo."));
    return name ? path.join(userProfileDir, name) : null;
  }

  function writeClosetFile(styleId, bytes, mimeType) {
    fs.mkdirSync(closetDir, { recursive: true });
    // 一个风格只留一张：重做就顶掉旧的，不在盘上越积越多。
    for (const name of fs.readdirSync(closetDir)) {
      if (name.startsWith(`${styleId}.`)) { try { fs.unlinkSync(path.join(closetDir, name)); } catch { /* 删不掉不挡事 */ } }
    }
    const ext = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
    const target = path.join(closetDir, `${styleId}.${ext}`);
    fs.writeFileSync(target, bytes);
    return target;
  }

  function readUserProfile() {
    const settings = store.getGlobalSettings();
    const profile = normalizeUserProfile(settings.userProfile);
    // 称呼只有一份，就是「聊天显示」里那个 userNameOverride（2026-11-27）。
    // 这里只把它的值带出来显示，不往 userProfile 里存第二份。
    profile.nickname = String(settings.userNameOverride ?? "").trim().slice(0, 24);
    return profile;
  }

  /**
   * 她此刻的听歌事实（2026-12-18）：一起听（joined）优先于自己听。
   * 自己听仍用 herListeningNow 的新鲜度：面板关掉、上报停了好久，不能一直挂「听歌中」。
   */
  function userMusicFacts() {
    const together = musicPlayback.get()?.together;
    const joined = Boolean(together && together.state === "joined");
    const listening = joined ? false : herListeningNow().playing;
    return { joined, listening };
  }

  /** 系统按事实自动摊在她头像上的听歌状态；没有就 null。 */
  function userAutoBadge() {
    return userMusicBadge(userMusicFacts());
  }

  /**
   * 她头上最终露出来的状态：一起听 > 听歌中 > 手动挂的那块。
   * 自动状态不写进 globalSettings.userBadge，停歌/散场后会自然露回手动那块。
   */
  function effectiveUserBadge() {
    return resolveUserBadge({ own: store.getGlobalSettings().userBadge, ...userMusicFacts() });
  }

  /**
   * 她自己挂的状态（2026-12-17）：给伙伴的那一小段话。
   * 没挂就是空串，不占提示词，也不替她猜一个；听歌状态自动摊上来时照事实说。
   */
  function userStatusLine() {
    return userStatusPrompt(effectiveUserBadge());
  }

  /**
   * 读她的形象图，把能看出来的那几项填好。
   *
   * 跟审图、备稿写画面描述用的是同一个识图模型，不另找通道。
   * 没配、没验过、调用失败一律返回 null：那就退回手填，不拦着存图。
   */
  async function describeUserPhoto({ bytes, mimeType } = {}) {
    if (!bytes?.length) return null;
    const vision = globalVision();
    const ref = normalizeModelRef(vision.model);
    if (!ref || vision.status !== "verified") return null;
    const requestId = `chahuahui_profile_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const raw = await withModelDeadline(ctx, {
        requestId, timeoutMs: 30_000, operation: "profile-vision", diagnostics,
        run: async () => {
          const response = await ctx.models.stream({
            requestId, provider: ref.provider, model: ref.model,
            messages: [{ role: "user", content: [
              { type: "text", text: userProfileVisionPrompt() },
              { type: "image", mimeType: mimeType ?? detectImageType(bytes), data: bytes.toString("base64") },
            ] }],
            maxTokens: 260, temperature: 0,
          });
          return typeof response?.text === "function" ? await response.text() : "";
        },
      });
      let text = "";
      for (const line of String(raw).split(/\r?\n/u)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "error") throw new Error(row.message || "识图模型调用失败");
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
      const patch = parseUserProfileVision(text);
      diagnostics({ event: "profile.vision.done", filled: Boolean(patch) });
      return patch;
    } catch (error) {
      diagnostics({ event: "profile.vision.failed", error: describeError(error) });
      return null;
    } finally {
      try { await ctx.models.cancel(requestId); } catch { /* 取消失败不影响结果 */ }
    }
  }

  function imageReviewReady(agentId) {
    const vision = globalVision();
    const ref = normalizeModelRef(vision.model);
    return Boolean(ref && vision.status === "verified");
  }

  /**
   * 生图发出前的二次质量检查（2026-11-23）。
   *
   * 复用已经配好并验过的识图模型：只给候选图和一句构图意图，不给聊天。
   * 判定严格三选一：pass / reject / unavailable。
   * 审图这头自己不可用（没配、没验过、调用失败）就是 unavailable：
   * 不换通道、不换 provider，更不新加域名。
   */
  async function reviewGeneratedImage(agentId, { bytes, mimeType, intent = "", kind = "chat" } = {}) {
    if (!imageReviewReady(agentId)) return { verdict: "unavailable", reason: "no-vision-model" };
    const vision = globalVision();
    const ref = normalizeModelRef(vision.model);
    if (!ref || !bytes) return { verdict: "unavailable", reason: "no-vision-model" };
    const requestId = `chahuahui_review_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const raw = await withModelDeadline(ctx, {
        requestId, timeoutMs: 60_000, operation: "image-review", diagnostics,
        // 响应读取也放在期限里：provider 挂住时不能把这一轮拖死。
        run: async () => {
          const response = await ctx.models.stream({
            requestId, provider: ref.provider, model: ref.model,
            messages: [{ role: "user", content: [
              { type: "text", text: imageReviewPrompt({ intent, kind }) },
              { type: "image", mimeType, data: bytes.toString("base64") },
            ] }],
            maxTokens: 200, temperature: 0,
          });
          return typeof response?.text === "function" ? await response.text() : "";
        },
      });
      let text = "";
      for (const line of String(raw).split(/\r?\n/u)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "error") throw new Error(row.message || "审图模型调用失败");
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
      const verdict = parseImageReviewVerdict(text);
      diagnostics({ event: "image.review.verdict", agentId, provider: ref.provider, model: ref.model, verdict });
      return { verdict, reason: text.trim().slice(0, 200) };
    } catch (error) {
      diagnostics({ event: "image.review.unavailable", agentId, error: describeError(error) });
      return { verdict: "unavailable", reason: describeError(error) };
    } finally {
      try { await ctx.models.cancel(requestId); } catch (error) { diagnostics({ event: "models.cancel.failed", error: describeError(error) }); }
    }
  }

  /**
   * 给自制表情打标签（2026-12-03）。
   *
   * 她定的方案：做出来的表情就当成正常表情包日常发，同一场景优先用自制的。
   * 要走得通，得先让这张图有能被搜到的标签：库里存的描述是生图提示词
   * （「参考图1的人物动作…」），拿这串字判断不了「她说困的时候该发哪张」。
   *
   * 后台跑，不挡她看图；没视觉模型、模型含糊、说不上来，都只记一笔，不影响这张图本身。
   */
  async function labelSelfMadeSticker(agentId, attachmentId) {
    let requestId = "";
    try {
      const meta = ownAttachmentMeta(agentId, attachmentId);
      if (!meta) return null;
      if (hasStickerLabel(meta.collection?.label)) return meta.collection.label;
      const file = attachmentPath(attachmentId);
      if (!file || !fs.existsSync(file)) return null;
      // 没配视觉模型就不发请求：后台调用也不该凭空撞一下模型（测试环境里尤其不能）。
      if (!imageReviewReady(agentId)) { diagnostics({ event: "sticker.label.skipped", agentId, attachmentId, reason: "no-vision-model" }); return null; }
      const vision = globalVision();
      const ref = normalizeModelRef(vision.model);
      if (!ref) { diagnostics({ event: "sticker.label.skipped", agentId, attachmentId, reason: "no-vision-model" }); return null; }
      const bytes = fs.readFileSync(file);
      const mimeType = detectImageType(bytes) ?? "image/png";
      const partnerName = (await listPartners()).find((row) => row.id === agentId)?.name ?? "";
      requestId = `chahuahui_stickerlabel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const raw = await withModelDeadline(ctx, {
        requestId, timeoutMs: 45_000, operation: "sticker-label", diagnostics,
        run: async () => {
          const response = await ctx.models.stream({
            requestId, provider: ref.provider, model: ref.model,
            messages: [{ role: "user", content: [
              { type: "text", text: stickerLabelPrompt({ partnerName }) },
              { type: "image", mimeType, data: bytes.toString("base64") },
            ] }],
            maxTokens: 300, temperature: 0,
          });
          return typeof response?.text === "function" ? await response.text() : "";
        },
      });
      let text = "";
      for (const line of String(raw).split(/\r?\n/u)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      }
      const label = parseStickerLabel(text);
      if (!label) { diagnostics({ event: "sticker.label.empty", agentId, attachmentId }); return null; }
      writeCollectionMeta(agentId, attachmentId, { label, displayName: stickerDisplayName(partnerName, label) });
      diagnostics({ event: "sticker.label.ok", agentId, attachmentId, description: label.description });
      return label;
    } catch (error) {
      diagnostics({ event: "sticker.label.failed", agentId, attachmentId, error: describeError(error) });
      return null;
    } finally {
      if (requestId) { try { await ctx.models.cancel(requestId); } catch { /* 取消失败不挡事 */ } }
    }
  }

  /**
   * 给备稿补一句画面描述（2026-11-27）。
   *
   * 为什么要有：照片存下来的 description 是来源原文（网页文本），拿它当描述
   * 等于没说。模型在候选里看到「豆瓣小组」四个字，根本判断不了这张能不能接上话。
   *
   * 用同一个已配好的识图模型，只换提示词；没配、没验过、调用失败一律返回空串，
   * 不另找通道，也不因为少一句描述就把稿子丢掉。
   */
  async function describeGeneratedImage(agentId, { bytes, mimeType } = {}) {
    if (!imageReviewReady(agentId) || !bytes) return "";
    const vision = globalVision();
    const ref = normalizeModelRef(vision.model);
    if (!ref || !ref.provider || !ref.model) return "";
    const requestId = `chahuahui_caption_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const raw = await withModelDeadline(ctx, {
        requestId, timeoutMs: 30_000, operation: "image-caption", diagnostics,
        run: async () => {
          const response = await ctx.models.stream({
            requestId, provider: ref.provider, model: ref.model,
            messages: [{ role: "user", content: [
              { type: "text", text: imageCaptionPrompt() },
              { type: "image", mimeType: mimeType ?? detectImageType(bytes), data: bytes.toString("base64") },
            ] }],
            maxTokens: 90, temperature: 0,
          });
          return typeof response?.text === "function" ? await response.text() : "";
        },
      });
      let text = "";
      for (const line of String(raw).split(/\r?\n/u)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "error") throw new Error(row.message || "识图模型调用失败");
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
      const caption = String(text).replace(/\s+/g, " ").replace(/^["“”「」]+|["“”「」]+$/g, "").trim().slice(0, 120);
      diagnostics({ event: "pending-share.caption", agentId, ok: Boolean(caption), chars: caption.length });
      return caption;
    } catch (error) {
      diagnostics({ event: "pending-share.caption.failed", agentId, error: describeError(error) });
      return "";
    } finally {
      try { await ctx.models.cancel(requestId); } catch (error) { diagnostics({ event: "models.cancel.failed", error: describeError(error) }); }
    }
  }

  /**
   * 落盘前的二次检查：不合格就最多重画一次，第二张也要审；仍不合格就不落附件。
   *
   * 返回 { bytes, stale }：bytes 为空表示这张不发（文字照发）；
   * stale 表示这一轮已经被取消或作废，整条作罢。
   */
  async function reviewedImageBytes(agentId, { bytes, generationInput, stillValid, request, illustration = false, streetScene = null, stickerScene = false }) {
    if (store.getGlobalSettings().imageReviewEnabled !== true) return { bytes, stale: false };
    const intent = imageReviewIntent({ request, illustration, streetScene, stickerScene });
    const kind = stickerScene ? "sticker" : illustration ? "city-illustration" : streetScene ? "street" : "chat";
    // 每次审图前都核一次这一轮还在不在：作废了就不审，也不发。
    if (!stillValid()) return { bytes: null, stale: true };
    const first = await reviewGeneratedImage(agentId, { bytes, mimeType: detectImageType(bytes), intent, kind });
    if (first.verdict === "pass") {
      if (!stillValid()) return { bytes: null, stale: true };
      return { bytes, stale: false };
    }
    // 审图期间这一轮被取消了：整条作罢，别拿旧稿凑。
    if (!stillValid()) return { bytes: null, stale: true };
    // 只有明确 reject 才重画；unavailable 不重画（没人审，画了也是白画）。
    const repaint = shouldRepaintAfterReview({
      verdict: first.verdict,
      stillCurrent: true,
      quotaAvailable: imageQuota?.available(agentId) === true,
      sameProvider: true, sameReference: true,
    });
    if (!repaint) {
      diagnostics({ event: "image.review.blocked", agentId, verdict: first.verdict, repainted: false });
      return { bytes: null, stale: false };
    }
    // 独立预占：重画是另一次生成，照原额度记一次。
    let reservation2 = null;
    try { reservation2 = imageQuota.reserve(agentId, "review-repaint"); }
    catch (error) { diagnostics({ event: "image.review.repaint.failed", agentId, error: describeError(error) }); }
    if (!reservation2) return { bytes: null, stale: false };
    let settled2 = false;
    try {
      const retry = await generateChatImage(ctx, generationInput, reservation2, stillValid);
      imageQuota.settle(reservation2, "success");
      settled2 = true;
      // 重画回来后这一轮若已作废：不能再发一次审图，直接作罢。
      if (!stillValid()) return { bytes: null, stale: true };
      const second = await reviewGeneratedImage(agentId, { bytes: retry.bytes, mimeType: detectImageType(retry.bytes), intent, kind });
      if (second.verdict === "pass") return { bytes: retry.bytes, stale: false };
      diagnostics({ event: "image.review.blocked", agentId, verdict: second.verdict, repainted: true });
      return { bytes: null, stale: false };
    } catch (error) {
      if (!settled2) {
        try { imageQuota.settle(reservation2, error?.imageOutcome || "unknown"); }
        catch { /* 结算失败不影响这一轮的判定 */ }
      }
      diagnostics({ event: "image.review.repaint.failed", agentId, error: describeError(error) });
      return { bytes: null, stale: false };
    }
  }

  async function prepareChatImage(agentId, request, { stillCurrent = () => true, signal = null, street = null, illustration = null, sticker = null, pendingDraft = false, purpose = "chat" } = {}) {
    if (!request) return { attachment: null, fallback: "" };
    if (!stillCurrent() || signal?.aborted) return { attachment: null, stale: true };
    if (!imageQuota?.available(agentId)) return { attachment: null, fallback: "这会儿先不拍，陪你聊会儿。" };
    let reference = null;
    try { if (request.self) reference = imageReferences.current(agentId); }
    catch { return { attachment: null, fallback: "参考照这会儿没能读到，先不拍自己。" }; }
    if (request.self && !reference) return { attachment: null, fallback: "还没定好我的参考照，这回先不拍自己。" };
    if (street && (!request.self || !street.path || !fs.existsSync(street.path))) return { attachment: null, stale: true };
    // 自制表情：动作参考图与角色参考照都得在手上，缺一张就不画。
    if (sticker && (!reference || !sticker.path || !fs.existsSync(sticker.path))) return { attachment: null, stale: true };
    // 城市插画两种都行：self=true 带且只带一张角色参考照，self=false 零参考图只画街景。
    // 二次检查开着、却没配好识图模型：先别画——画了也没人审，白花额度。
    if (store.getGlobalSettings().imageReviewEnabled === true && !imageReviewReady(agentId)) {
      diagnostics({ event: "image.review.skipped", agentId, reason: "no-vision-model" });
      return { attachment: null, fallback: "还没配好识图模型，这回先不拍。" };
    }
    const streetScene = street;
    let reservation;
    try { reservation = imageQuota.reserve(agentId, purpose); }
    catch (error) {
      imageQuotaError = new Error("生图次数账本无法保存，聊天生图已暂停，请检查数据目录权限和剩余空间后重载应用");
      imageQuota = null;
      diagnostics({ event: "chat.image.quota-write.failed", agentId, error: describeError(error) });
      return { attachment: null, fallback: "照片这会儿没能发出来，先聊着。" };
    }
    if (!reservation) return { attachment: null, fallback: "这会儿先不拍，陪你聊会儿。" };
    let settled = false;
    try {
      const choice = normalizeImageModelPatch(store.getGlobalSettings().imageModel);
      const prefix = sticker
        ? stickerPromptPrefix()
        : streetScene
        ? streetScenePromptPrefix()
        : illustration
          ? cityIllustrationPrompt(illustration, { self: request.self })
          : request.self
            ? "画面人物必须保持参考照中的同一角色、外貌特征和画风；按场景自然构图，可露脸、背影或局部，遵循画面描述，不因参考照强制露脸，不加文字水印。"
            : "只呈现下面的物件、食物或风景，不出现人物或陌生人的自拍。";
      // 参考图顺序：角色在前、已验证的真实街景在后。
      // 自制表情例外：动作参考在前、角色参考在后（图一只管动作、图二只管角色）。
      const referencePaths = sticker
        ? [sticker.path, reference.path]
        : [
          ...(reference ? [reference.path] : []),
          ...(streetScene ? [streetScene.path] : []),
        ];
      const generationInput = {
        // 今日穿搭：普通自拍把当天这套缀在后面，同一场上下午画出来的衣服才对得上。
        prompt: sticker ? request.prompt || prefix : streetScene || illustration ? prefix : [prefix, request.prompt,
          request.self ? outfitConsistencyHint(todayLookOf(agentId)) : ""].filter(Boolean).join("\n"),
        referencePaths, provider: choice.provider || undefined, model: choice.model || undefined,
      };
      const stillValid = () => stillCurrent() && !signal?.aborted
        && store.getGlobalSettings().imageTier !== "off" && store.getPartnerSettings(agentId).imageTier !== "off"
        && (!reference || imageReferences.view(agentId).currentId === reference.id)
        && (!streetScene || fs.existsSync(streetScene.path))
        && (!sticker || fs.existsSync(sticker.path));
      const result = await generateChatImage(ctx, generationInput, reservation, stillValid);
      // 成功就算一次，即便等待期间旧稿作废或附件写入失败。
      imageQuota.settle(reservation, "success");
      settled = true;
      // 额度归因（2026-11-26）：哪个用途吃掉这张图，诊断里能直接数出来。
      diagnostics({ event: "chat.image.used", agentId, purpose });
      // 今日穿搭落库（2026-11-26）：模型拍穿搭时顺带交的那一套，当天后面所有自拍都读它。
      // 已经在今天定过的直接覆盖：她说「换一套」时模型下一张自然会带新的。
      // 写不进去只影响后面的一致性，不能把这张已经画好的图丢了。
      if (request.outfit) {
        try {
          const at = new Date().toISOString();
          store.setProactiveState(agentId, { todayLook: { date: dayKey(new Date()), look: request.outfit, at, photoAt: at } });
          diagnostics({ event: "outfit.look.saved", agentId, chars: request.outfit.length });
        } catch (error) {
          diagnostics({ event: "outfit.look.save.failed", agentId, error: describeError(error) });
        }
      }
      const changed = reference && imageReferences.view(agentId).currentId !== reference.id;
      if (!stillCurrent() || signal?.aborted || changed || store.getGlobalSettings().imageTier === "off" || store.getPartnerSettings(agentId).imageTier === "off") return { attachment: null, stale: true };
      // 拍成了：通道恢复，把上次的失败记忆掉，下一轮该拍就拍。
      if (store.getProactiveState(agentId).imageChannel) {
        try { store.setProactiveState(agentId, { imageChannel: null }); } catch { /* 清不掉只影响下一轮要不要先垫存货 */ }
      }
      if (streetScene && !fs.existsSync(streetScene.path)) return { attachment: null, stale: true };
      if (!detectImageType(result.bytes)) throw new Error("生成结果不是可用图片");
      // 二次质量检查（2026-11-23）：查在落盘前——被判坏的图不留在这台机器上。
      const reviewed = await reviewedImageBytes(agentId, {
        bytes: result.bytes, generationInput, stillValid, request, illustration, streetScene, stickerScene: Boolean(sticker),
      });
      if (reviewed.stale) return { attachment: null, stale: true };
      if (!reviewed.bytes) return { attachment: null, fallback: "这张暂时没发出来，先聊着。" };
      const saved = saveAttachment({ name: sticker ? "自制表情" : illustration ? "城市插画" : "聊天照片", mimeType: detectImageType(reviewed.bytes), data: reviewed.bytes.toString("base64"), agentId, pendingDraft });
      const { data, ...attachment } = saved;
      recordAttachmentDescription(attachment.id, { title: sticker ? "伙伴自制表情" : "伙伴分享的照片", description: sticker ? stickerDraftPrompt() : request.prompt, via: "generated" });
      // 自制表情的来路要留着：动作参考是哪张图，她什么时候授权的，都记在附件上。
      if (sticker) {
        recordAttachmentSource(attachment.id, {
          kind: "self-made-sticker",
          title: sticker.title ?? "",
          url: sticker.url ?? "",
          sourceAttachmentId: sticker.sourceAttachmentId ?? "",
          sourceStickerId: sticker.sourceStickerId ?? "",
        });
      }
      // 街景素材的来路要留着：这张图的背景是哪张真实街景、谁拍的、什么许可，都记在附件上。
      if (illustration) {
        recordAttachmentSource(attachment.id, {
          kind: "city-illustration",
          city: normalizeLifeCity(illustration.city),
          title: illustration.title,
          url: illustration.url,
        });
      }
      if (streetScene) {
        const source = {
          kind: "wikimedia-commons",
          city: normalizeLifeCity(streetScene.city ?? ""),
          title: streetScene.scene?.title ?? "",
          author: streetScene.scene?.author ?? "",
          license: streetScene.scene?.license ?? "",
          licenseName: streetScene.scene?.licenseName ?? "",
          licenseUrl: streetScene.scene?.licenseUrl ?? "",
          descriptionUrl: streetScene.scene?.descriptionUrl ?? "",
          placeEvidence: streetScene.scene?.placeEvidence ?? "",
          streetEvidence: streetScene.scene?.streetEvidence ?? "",
        };
        recordAttachmentSource(attachment.id, source);
      }
      return { attachment: { ...attachment, description: request.prompt }, fallback: "" };
    } catch (error) {
      if (!settled) {
        try { imageQuota.settle(reservation, error?.imageOutcome || "unknown"); }
        catch (quotaError) {
          imageQuotaError = new Error("生图次数账本无法保存，聊天生图已暂停，请检查数据目录权限和剩余空间后重载应用");
          imageQuota = null;
          diagnostics({ event: "chat.image.quota-write.failed", agentId, error: describeError(quotaError) });
        }
      }
      diagnostics({ event: "chat.image.failed", agentId, outcome: error?.imageOutcome || "unknown", error: describeError(error) });
      // 记一笔：这条通道这会儿拍不出来。接下来一段时间里，发图直接走存货（2026-12-06）。
      // 连续失败次数一起记下（2026-12-07）：额度是五小时一个窗口，光记时间不够，
      // 得知道这回是第几次撞墙，才能把冷却拉到跟窗口对得上。
      try {
        const prev = store.getProactiveState(agentId).imageChannel ?? null;
        store.setProactiveState(agentId, {
          imageChannel: {
            failedAt: new Date().toISOString(),
            reason: String(error?.message ?? "").slice(0, 120),
            failStreak: (Number(prev?.failStreak) || 0) + 1,
          },
        });
      } catch { /* 记不上不影响这次失败本身 */ }
      return { attachment: null, fallback: "这张暂时没发出来，先聊着。" };
    }
  }

  function removeAttachment(id) {
    for (const file of [attachmentPath(id), path.join(attachmentsDir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, "_")}.json`)]) {
      try { fs.rmSync(file, { force: true }); } catch { /* 临时附件清理失败不影响聊天 */ }
    }
  }

  /**
   * 生图委托：这一轮不等图，图转到后台去拍。
   *
   * 现场生图要十几秒到一分钟，挂在回复回合里等于让那条消息干等；而模型知道要等，
   * 干脆就不写标记了（实机近两日 60 次机会 59 次没写）。委托制把两件事拆开：
   * 这一轮照常回话，画面的活登记下来交给后台；拍好了再作为一条新消息送出去。
   *
   * 返回值跟 prepareChatImage 同形，好让调用方不用改：没有附件，只有一句先发的话。
   */
  async function commissionPhoto(agentId, request, { caption = "", scene = null, meta = null, sticker = null } = {}) {
    if (!request) return { attachment: null, fallback: "" };
    // 通道刚撞过墙：别再登记一单注定拍不出来的图（2026-12-07）。
    // 以前只查额度，于是话先答应了，图却没出来，兜底又只能拿一张不相干的旧图顶上。
    if (imageChannelCoolingDown(agentId)) {
      diagnostics({ event: "photo.commission.refused", agentId, reason: "channel-down" });
      return { attachment: null, fallback: "这会儿拍不成，等能拍了再给你看。", imageUnavailable: true };
    }
    // 额度不够就别登记：登记了却拍不成，她那边只会等一张不来的图。
    if (!imageQuota?.available(agentId)) {
      diagnostics({ event: "photo.commission.refused", agentId, reason: "quota" });
      return { attachment: null, fallback: "这会儿先不拍，陪你聊会儿。", imageUnavailable: true };
    }
    const rows = store.getPhotoCommissions(agentId);
    const open = rows.filter((row) => row.status === "pending");
    if (open.length >= COMMISSION_CAP) {
      diagnostics({ event: "photo.commission.skipped", agentId, reason: "too-many-open" });
      return { attachment: null, fallback: "这会儿排队拍不下了，先聊着。" };
    }
    let referenceId = "";
    try { referenceId = imageReferences.view(agentId).currentId ?? ""; } catch { referenceId = ""; }
    const id = `commission_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const row = {
      id,
      status: "pending",
      prompt: String(request.prompt ?? "").slice(0, 4000),
      self: Boolean(request.self),
      outfit: request.outfit ?? "",
      caption: String(caption ?? "").slice(0, 200),
      referenceId,
      // 系统定好的画面（真实街景自拍、城市插画、今日穿搭）：后台要照原样重建。
      scene: scene ? {
        kind: String(scene.kind ?? ""),
        ...(scene.street ? { street: scene.street } : {}),
        ...(scene.illustration ? { illustration: scene.illustration } : {}),
      } : null,
      // 由头与分类：图是随后才送到的，但这条消息当初属于哪一类、是哪一场照片，
      // 得跟着图一起过去，不能因为晚了一步就丢掉。
      // 自制表情（2026-12-02）：动作参考与她那张图的来路也跟着走，后台照它画。
      sticker: sticker ? {
        path: String(sticker.path ?? ""),
        title: String(sticker.title ?? "").slice(0, 120),
        sourceAttachmentId: String(sticker.sourceAttachmentId ?? ""),
        sourceStickerId: String(sticker.sourceStickerId ?? ""),
      } : null,
      meta: meta && typeof meta === "object" ? {
        proactiveKind: String(meta.proactiveKind ?? ""),
        proactiveExpression: String(meta.proactiveExpression ?? ""),
        ...(meta.photoScene ? { photoScene: meta.photoScene } : {}),
        ...(meta.streetView ? { streetView: meta.streetView } : {}),
        ...(meta.cityIllustration ? { cityIllustration: meta.cityIllustration } : {}),
        // 欠她那张表情包：委托单上带着欠条的时点，送到才算还完，没成就当一次没做成。
        ...(meta.stickerErrandAt ? { stickerErrandAt: String(meta.stickerErrandAt) } : {}),
      } : null,
      createdAt: new Date().toISOString(),
    };
    try { store.savePhotoCommissions(agentId, [...rows, row]); }
    catch (error) {
      diagnostics({ event: "photo.commission.save.failed", agentId, error: describeError(error) });
      return { attachment: null, fallback: "" };
    }
    diagnostics({ event: "photo.commission.opened", agentId, id, self: row.self, scene: row.scene?.kind ?? "", hasIllustration: Boolean(row.scene?.illustration), hasStreet: Boolean(row.scene?.street) });
    // 后台跑，不等它：这一轮的消息不能被一张图拖住。
    void runPhotoCommission(agentId, id);
    // 正文原样发，不再替它换一句台词（2026-12-03）。
    return {
      attachment: null,
      fallback: row.sticker ? stickerOpeningText(row.caption) : commissionOpeningText({ caption: row.caption }),
      commission: row,
    };
  }

  async function draftStickerDeliveryLine(agentId, opening) {
    const signal = AbortSignal.timeout(5_000);
    const knowing = store.getKnowing(agentId);
    const [persona, catalog, agentRef] = await Promise.all([getPersona(agentId), ctx.models.list(), agentDefaultModel(agentId)]);
    const choice = resolveModelChoice(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model, agentRef });
    const result = await generateReply(ctx, {
      systemPrompt: [renderPersona(persona, { userName: USER_NAME, nameFallback: true }),
        relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
        "【自制表情交付配文】现在图片已经做出来，下一条会和你这句话一起发到聊天里。用自己的口气说一句短话，让她知道这是你做的那张。不要重念开工时说过的话，不要再说等做完；你还没核对成图，别描述它的颜色、衣物、动作或效果。只输出一句聊天正文，不写表情标记、链接或舞台动作。",
      ].filter(Boolean).join("\n\n"),
      messages: [{ role: "user", content: "【后台状态，非对方发言】这张自制表情已经生成，可以随配文送出。" }],
      catalog, modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
      diagnostics, maxTokens: 900, signal, retryDelaysMs: [], allowUtilityFallback: false,
      usageTag: { agentId, kind: "chat" },
    });
    const text = stripTimeHeader(cleanVoice(result.text, "voice"));
    if (!text || text.length > 60 || /[\[\]<>【】\n]|https?:|还没|还在做|等.?(?:做|弄)好|我这就|歪|半睁|颜色|帽檐/u.test(text)
      || !/好[啦咯了]|出来[啦咯了]|完[啦咯了]|成[啦咯了]|交差|这[一]?张/u.test(text)
      || isRepeatedPhrasing([{ text: opening, at: new Date().toISOString() }], text, { now: Date.now() }).repeated) return "";
    return text;
  }

  /**
   * 照片送到时配的那句话。
   *
   * 2026-12-09：她翻聊天记录点出来——先说「不太好意思拿给你看」，图随后到了，
   * 却一个字都没有。表情那条早补上了（stickerDeliveryText），照片一直空着。
   * 写死台词的毛病是「每次都一样」；解法不是闭嘴，是让它自己说，一次一句。
   *
   * 说不出来（超时、跑题、撞了上一句）就返回空串，由调用点用兜底那几句垫上。
   */
  async function draftPhotoDeliveryLine(agentId, { said = "", scene = "", recent = [] } = {}) {
    const signal = AbortSignal.timeout(6_000);
    const knowing = store.getKnowing(agentId);
    const [persona, catalog, agentRef] = await Promise.all([getPersona(agentId), ctx.models.list(), agentDefaultModel(agentId)]);
    const choice = resolveModelChoice(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model, agentRef });
    const shot = String(scene ?? "").trim().slice(0, 300);
    const opening = String(said ?? "").trim().slice(0, 200);
    const result = await generateReply(ctx, {
      systemPrompt: [renderPersona(persona, { userName: USER_NAME, nameFallback: true }),
        relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
        "【照片配文】照片已经拍好，下面这条消息会连着你这句话一起发到聊天里。就着照片里的东西说一句短话，像当面把手机递过去给她看：画面里的一点细节，或者你此刻的一点心情都行。",
        "不要重复你上一条说过的话，也不要说「拍好了」「给你看看」「这就发你」这类交代流程的话；不提拍摄、生成、系统。只输出一句聊天正文，最多 25 个字，不写动作、表情标记或链接。",
        shot ? `照片里是：${shot}` : "",
        opening ? `你上一条跟她说的是：「${opening}」` : "",
      ].filter(Boolean).join("\n\n"),
      messages: [{ role: "user", content: "【后台状态，非对方发言】照片已经生成，可以随配文送出。" }],
      catalog, modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
      diagnostics, maxTokens: 600, signal, retryDelaysMs: [], allowUtilityFallback: false,
      usageTag: { agentId, kind: "chat" },
    });
    const text = stripTimeHeader(cleanVoice(result.text, "voice"));
    const usable = usablePhotoDeliveryLine(text, { said: opening, recent });
    if (!usable) diagnostics({ event: "photo.delivery.line.rejected", agentId, head: String(text ?? "").slice(0, 40) });
    return usable;
  }

  /**
   * 后台把委托拍完。
   *
   * 拍成了就作为一条新消息发出去（她之前那一轮已经说过话了，这张是随后送到的）；
   * 没拍成不硬凑，也不再补一条解释：她已经知道了，没必要拿失败去打扰。
   */
  async function runPhotoCommission(agentId, id) {
    const rows = store.getPhotoCommissions(agentId);
    const row = rows.find((entry) => entry.id === id);
    if (!row || row.status !== "pending") return;
    const settle = (status, extra = {}) => {
      try {
        const current = store.getPhotoCommissions(agentId);
        store.savePhotoCommissions(agentId, current.map((entry) => (entry.id === id ? { ...entry, status, ...extra } : entry)));
      } catch (error) {
        diagnostics({ event: "photo.commission.settle.failed", agentId, id, error: describeError(error) });
      }
    };
    // 没送到就是没送到：记一次失败，欠条那样记一次尝试，别让账上一直挂着「在挂」。
    const failCommission = (reason) => {
      settle("failed");
      // 欠她那张表情包没做成：试一次记一次，到上限就认栽（下次聊天里说清楚）。
      const owedAt = String(row.meta?.stickerErrandAt ?? "");
      if (owedAt) {
        const owed = normalizeErrand(store.getProactiveState(agentId).selfStickerErrand);
        if (owed && owed.at === owedAt) store.setProactiveState(agentId, { selfStickerErrand: errandTryFailed(owed) });
      }
      diagnostics({ event: "photo.commission.failed", agentId, id, reason });
    };
    try {
      const scene = row.scene || null;
      const stickerScene = row.sticker && row.sticker.path ? row.sticker : null;
      // 配文跟生图并行：图要十几秒，一句配文用不了这么久，等图出来再写就白等一遍。
      // 配文只要画面描述和上一句话，两样登记时就全有了，不用等图。（2026-12-09）
      const recentlySaid = store.getThread(agentId).messages
        .filter((item) => item.role === "assistant" && !item.recalled && isSpeechMessage(item) && String(item.text ?? "").trim())
        .slice(-6);
      const photoLineTask = !stickerScene && !focusCompanion.active()
        ? withTimeout(draftPhotoDeliveryLine(agentId, { said: row.caption, scene: row.prompt, recent: recentlySaid }), 6_000)
        : Promise.resolve(null);
      let prepared = await prepareChatImage(agentId, { prompt: row.prompt, self: row.self, outfit: row.outfit }, {
        purpose: stickerScene ? "sticker" : scene?.kind === "street" ? "street"
          : scene?.kind === "illustration" ? "illustration"
            : scene?.kind === "outfit" ? "outfit" : "commission",
        street: scene?.kind === "street" ? scene.street : null,
        illustration: scene?.kind === "illustration" ? scene.illustration : null,
        // 自制表情：动作参考在前、角色参考在后，两张都在才能画（跟后台备稿同一条路）。
        sticker: stickerScene ? {
          path: stickerScene.path,
          title: stickerScene.title ?? "",
          sourceAttachmentId: stickerScene.sourceAttachmentId ?? "",
          sourceStickerId: stickerScene.sourceStickerId ?? "",
        } : null,
        stillCurrent: () => commissionStillValid(row, {
          referenceId: imageReferences.view(agentId)?.currentId ?? "",
          // 全局或伙伴任一档位关掉，这张就不该再拍：档位是她的开关，不是我的。
          tier: store.getGlobalSettings().imageTier === "off" || store.getPartnerSettings(agentId).imageTier === "off"
            ? "off" : store.getPartnerSettings(agentId).imageTier,
        }),
      });
      let borrowed = null;
      // 只给「不露面」的照片兑底：说好了拍自己，拿一张街景顶上去就是不说实话。
      if (!prepared.attachment && !stickerScene && !row.self) {
        // 生图这条路断了（额度、通道）：话已经说出口，图得给得出来（2026-12-06）。
        // 实机连着两晚：这边写着「给你看一眼」，后台一张都拍不出来，那边就一直等。
        // 手上备着照片就先拿一张顶上，挑最贴这一轮由头的那张；实在没有才认栽。
        const why = prepared.fallback || "unavailable";
        borrowed = takeStockPhotoForPromise(agentId, row);
        if (borrowed) {
          prepared = { attachment: borrowed.attachment, fallback: "", stale: false };
          diagnostics({ event: "photo.commission.stock.used", agentId, id, attachmentId: borrowed.attachment.id, reason: why });
        }
      }
      if (!prepared.attachment) {
        failCommission(prepared.fallback || "unavailable");
        return;
      }
      // 自制表情不是附件图：它走表情气泡，不该再挂一个「[图片]」占位，也不能一声不吧丢张图过去。
      // 实机（2026-12-02）：表情送到时 bubbles 是 ["[图片]", 表情]，界面上先闪一个空泡。
      // 2026-12-06：图到了必须有一句交代，不能只丢一张图；没有现成的话就补一句最短的。
      const stickerLine = stickerScene && !focusCompanion.active()
        ? await withTimeout(draftStickerDeliveryLine(agentId, row.caption), 5_000) : "";
      if (stickerScene && !commissionStillValid(store.getPhotoCommissions(agentId).find((entry) => entry.id === id), {
        referenceId: imageReferences.view(agentId)?.currentId ?? "",
        tier: store.getGlobalSettings().imageTier === "off" ? "off" : store.getPartnerSettings(agentId).imageTier,
      })) {
        failCommission("stale-before-delivery");
        return;
      }
      // 普通照片也得接话（2026-12-09）：先说「不太好意思拿给你看」，图随后到了却一个字都没有。
      // 表情那条早就补上了，照片这条一直空着；写死台词该拆，但不能一句话不说。
      // 话是并行那边写好的，这里只等它落定；一句都没成也不能空手，拿兑底垫上。
      let photoLine = "";
      if (!stickerScene) {
        photoLine = (await photoLineTask) ?? "";
        if (!photoLine) photoLine = photoDeliveryFallback({ recent: recentlySaid });
      }
      const text = stickerScene
        ? (stickerLine || stickerDeliveryText(row.caption) || STICKER_DELIVERY_FALLBACK)
        : photoLine;
      // 有配文时，图就是这条消息的附件，不再单独占一个气泡；
      // 没配文才用 [图片] 占个位（前端按它渲染成图）。
      // 以前两个都给，界面上就多出一个空空气泡（2026-12-02 实机：拍好了… 下面还挂一条空白）。
      const bubbles = stickerScene
        ? (text ? [text] : [])
        : (text ? [text] : ["[图片]"]);
      const meta = row.meta || null;
      // 自制表情送到了（2026-12-02）：它不走“附件图”，走表情气泡——
      // 记进自己的图库，之后能反复用；不挂附件，免得一条消息里两张图。
      if (stickerScene && prepared.attachment) {
        try {
          writeCollectionMeta(agentId, prepared.attachment.id, {
            sticker: true, origin: "self-made-sticker", at: new Date().toISOString(), sourceAt: Date.now(),
            sourceMessageId: "", sourceImageMessageId: "", sourceRole: "assistant",
          });
        } catch (error) {
          diagnostics({ event: "photo.commission.sticker.collect.failed", agentId, id, error: describeError(error) });
        }
        // 打标签放后台：她该先看到图，不该等一次视觉调用（2026-12-03）。
        void labelSelfMadeSticker(agentId, prepared.attachment.id);
        bubbles.push(encodeStickerBubble(prepared.attachment.id));
      }
      const stored = appendPartnerMessage(agentId, {
        role: "assistant",
        text,
        bubbles,
        // 表情当气泡发，不挂附件；普通照片才挂。
        // 顶上来的存货不是照着 row.prompt 画的：描述用那张图自己的，别把拍摄意图当画面。
        ...(stickerScene ? {} : { attachment: { ...prepared.attachment, description: borrowed
          ? String(borrowed.entry.description || borrowed.entry.title || row.prompt)
          : row.prompt } }),
        proactive: true,
        form: "word",
        proactiveKind: meta?.proactiveKind || "photo-commission",
        // 这条一定是照片消息：即便当初没抽中照片机会、她自己要发的，也是照片。
        proactiveExpression: meta?.proactiveExpression || "photo",
        ...(borrowed
          ? { photoScene: { key: meta?.photoScene?.key ?? "", source: String(borrowed.entry.sourceKind ?? "stock"), city: String(borrowed.entry.city ?? "") } }
          : meta?.photoScene ? { photoScene: meta.photoScene } : { photoScene: { source: "commission", prompt: row.prompt } }),
        ...(meta?.streetView ? { streetView: meta.streetView } : {}),
        ...(meta?.cityIllustration ? { cityIllustration: meta.cityIllustration } : {}),
      });
      // 真的落进聊天才算送到：被专注伙伴拦下、写不进去，都不能记成已发送。
      if (!stored) {
        failCommission("not-stored");
        return;
      }
      settle("sent", { attachmentId: prepared.attachment.id });
      // 顶上来的那张真发出去了：从备稿池里移走，不能再被下一轮当存货算一遍。
      if (borrowed) {
        // 私藏稿的标记得一起解除（2026-12-07）：读取接口把 pendingDraft 当「还没发出去的稿」，
        // 直接回 404，聊天里那张图就变成了灰框「这张图已经清掉了」，还把描述里的原文漏在屏上。
        const draftMeta = ownAttachmentMeta(agentId, borrowed.attachment.id);
        if (draftMeta?.pendingDraft) {
          writeJsonAtomic(path.join(attachmentsDir, `${draftMeta.id}.json`), { ...draftMeta, pendingDraft: false });
        }
        store.savePendingShares(agentId, store.getPendingShares(agentId)
          .filter((entry) => String(entry.attachmentId) !== String(borrowed.attachment.id)));
        diagnostics({ event: "photo.commission.stock.sent", agentId, id, attachmentId: borrowed.attachment.id });
      }
      // 街景自拍真的发出去了才记账（委托是在后台送到的，记账也得跟到这里）：
      // 一天最多一张，不记就等于没有冷却，会连着发。
      if (scene?.kind === "street" && scene.street) {
        const st = scene.street;
        store.setProactiveState(agentId, {
          streetView: { usedAt: new Date().toISOString(), city: st.city, lifeCityCode: st.lifeCityCode, title: st.scene?.title ?? "", placeEvidence: st.scene?.placeEvidence ?? "" },
        });
        diagnostics({ event: "proactive.streetview.sent", agentId, city: st.city, title: st.scene?.title ?? "", license: st.scene?.license ?? "" });
        streetViewLibrary?.release({ city: st.city, lifeCityCode: st.lifeCityCode, agentId });
      }
      diagnostics({ event: "photo.commission.delivered", agentId, id, messageId: stored?.id ?? null });
      // 真送到她手上才算还完。
      const doneAt = String(row.meta?.stickerErrandAt ?? "");
      if (doneAt) {
        const owed = normalizeErrand(store.getProactiveState(agentId).selfStickerErrand);
        if (owed && owed.at === doneAt) {
          store.setProactiveState(agentId, { selfStickerErrand: errandDone(owed) });
          diagnostics({ event: "chat.sticker.errand.done", agentId, id });
        }
      }
    } catch (error) {
      settle("failed");
      diagnostics({ event: "photo.commission.failed", agentId, id, error: describeError(error) });
    }
  }

  /**
   * 彻底删除一位伙伴时，把他在聊天里发过的图片附件也带走。
   * 附件的属主写在同名 .json 里，按属主扫一遍就行，不用反查聊天记录。
   */
  function purgePartnerAttachments(agentId) {
    let removed = 0;
    let names = [];
    try { names = fs.readdirSync(attachmentsDir); } catch { return 0; }
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(attachmentsDir, name), "utf8"));
        if (String(meta?.agentId ?? "") !== String(agentId)) continue;
      } catch {
        continue; // 读不出属主的附件不猜，交给总量闸管
      }
      removeAttachment(id);
      removed += 1;
    }
    return removed;
  }

  async function describeImage(modelRef, attachment, context = "", { appearance = "" } = {}) {
    const ref = normalizeModelRef(modelRef);
    if (!ref || !attachment?.data) throw new Error("识图模型不可用");
    const requestId = `chahuahui_image_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    // 用完就释放：识图失败或中断时别让请求一直挂在模型那一侧
    // （文字那条路早就在 finally 里 cancel 了，识图这处漏了）。
    // 2026-11-02：这条首选路以前没有期限。带图降级时它卡在回复的关键路径上，
    // provider 挂住就是整轮干等；给 90 秒，超时按识图失败往上抛，不把回复一起拖死。
    try {
      return await withModelDeadline(ctx, {
        requestId,
        timeoutMs: 90_000,
        operation: "vision",
        diagnostics,
        run: () => describeImageOnce(ref, attachment, requestId, context, appearance),
      });
    } finally {
      try {
        await ctx.models.cancel(requestId);
      } catch (error) {
        diagnostics({ event: "models.cancel.failed", error: describeError(error) });
      }
    }
  }

  /**
   * 识图的两条路。
   *
   * 首选配好的那个识图模型；它配额用完、凭据出事这类挂掉时，
   * 先看宿主那条备用通道能不能看图——能看就让它看，总比让 ta 收一张“没能看清”强。
   * 只有备用通道也看不了（模型只吃文字、或者它也挂了），才轮到界面提示。
   */
  async function describeImageWithFallback(modelRef, attachment, context = "", { appearance = "" } = {}) {
    const ref = normalizeModelRef(modelRef);
    if (!ref || !attachment?.data) throw new Error("识图模型不可用");
    let firstError = null;
    try {
      return { note: await describeImage(ref, attachment, context, { appearance }), via: `${ref.provider}/${ref.model}` };
    } catch (error) {
      firstError = error;
    }
    // 只在「真挂」时才去动备用通道：超时、断网这类首选模型多半还在等，
    // 换模型反而会让 ta 在两个视觉之间飘。
    const kind = classifyModelFailure({ code: firstError?.code, message: firstError?.message, status: firstError?.status });
    if (!shouldTryVisionFallback(kind)) throw firstError;
    // 不猜备用通道用哪个模型：它不能指定模型，而目录里标 isCurrent 的那个是宿主焦点模型
    // （实测是 codex/gpt-6.1-sol），跟 utility 实际走的（MiniMax）压根不是一回事。
    // 猜错等于把这条路由封死，所以直接问一次：能看就拿回说明，看不了就老实提示。
    diagnostics({ event: "vision.fallback.try", kind });
    let note = "";
    try {
      note = await describeImageViaUtility(attachment, appearance);
    } catch (error) {
      diagnostics({ event: "vision.fallback.failed", kind, error: describeError(error) });
      throw firstError;
    }
    return { note, via: "utility" };
  }

  /**
   * ta 缓过来接上之前，先把漏掉的图补上。
   *
   * 昨晚识图没成的那条，早上 ta 补话时并没有重新看一眼图，只能照着「没能看清」接——
   * 于是 ta 只能说“你得再发一次”，白让用户再发一遍。回复前补一次识图，
   * ta 这回是真看得见。补不上就算了，不影响这一轮能不能说话。
   */
  async function backfillVisionNote(agentId, messages) {
    const targets = (Array.isArray(messages) ? messages : [])
      .filter((row) => row?.role === "user" && row?.attachment?.id && !row.visionNote && !row.recalled)
      .slice(-2);
    if (!targets.length) return 0;
    const vision = globalVision();
    if (!vision.model || vision.status !== "verified") return 0;
    let filled = 0;
    for (const row of targets) {
      const stored = readAttachment(row.attachment.id, agentId);
      if (!stored?.data) continue;
      try {
        const described = await describeImageWithFallback(vision.model, stored, row.text, { appearance: await visionIdentityHint(agentId) });
        if (described.note) {
          store.patchMessage(agentId, row.id, { visionNote: described.note, visionVia: described.via });
          const split = splitVisionNote(described.note);
          recordAttachmentDescription(row.attachment.id, { ...split, via: described.via });
          filled += 1;
        }
      } catch (error) {
        diagnostics({ event: "vision.backfill.failed", agentId, messageId: row.id, error: describeError(error) });
      }
    }
    if (filled) diagnostics({ event: "vision.backfill.ok", agentId, filled });
    return filled;
  }

  /** 借宿主备用通道识图：它不能指定模型，用的就是目录里宿主当前那个。 */
  async function describeImageViaUtility(attachment, appearance = "") {
    const prepared = await prepareVisionFrames(attachment);
    const prompt = (prepared.animated
      ? `请用简洁中文描述这张动图：以下 ${prepared.parts.length} 张图按时间顺序截取自同一个 GIF。请综合前后变化理解完整动作和梗，再补上主要对象、氛围、可见文字。只输出图片说明。`
      : "请用简洁中文描述这张图片：主要对象、动作、氛围、可见文字；不确定的内容请标明不确定。只输出图片说明。") + appearance;
    const requestId = `chahuahui_vision_fallback_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const utility = await withModelDeadline(ctx, {
        requestId,
        timeoutMs: 60_000,
        operation: "vision-fallback",
        diagnostics,
        run: () => ctx.models.utility({
          requestId,
          scope: "app",
          systemPrompt: "你只负责看图说话，不做别的。",
          messages: [{
            role: "user",
            content: [
              { type: "text", text: prompt },
              ...prepared.parts.map((part) => ({ type: "image", mimeType: part.mimeType, data: part.data.toString("base64") })),
            ],
          }],
          maxTokens: prepared.animated ? 3600 : 2400,
          temperature: 0.2,
        }),
      });
      const text = String(utility?.text ?? "").trim();
      if (!text) throw new Error("备用通道没有返回图片说明");
      return text.slice(0, 4000);
    } finally {
      try {
        await ctx.models.cancel(requestId);
      } catch (error) {
        diagnostics({ event: "models.cancel.failed", error: describeError(error) });
      }
    }
  }

  async function describeImageOnce(ref, attachment, requestId, context = "", appearance = "") {
    // 动图先在本地抽帧：只把 GIF 原样丢给模型的话，它解码出来的是静止的一帧，
    // 动作过程和梗全丢。抽成几张按时间顺序排好的 PNG，它才读得出"动起来"是什么。
    const prepared = await prepareVisionFrames(attachment);
    // 她发图时说的那句话是这张图在当时的意思。不把它给模型，出来的就是
    // 「一张电脑屏幕的截图」这种三十天后连她自己也认不出的废话。
    const said = String(context ?? "").trim().slice(0, 300);
    const saidLine = said ? `\n她发这张图时说的是：「${said}」。把这句当线索，别照抄。` : "";
    // 固定两段：标题是往后找图的检索键，描述是回忆用的。
    const formatLine = "\n按这个格式回答，不要多余的话：\n【标题】十五字以内，能让她一眼认出是哪张图\n【描述】两三句：主要对象、动作、氛围，以及图上看得见的文字（照抄原文，看不清就写看不清）";
    const visionPrompt = (prepared.animated
      ? `请用简洁中文描述这张动图：以下 ${prepared.parts.length} 张图按时间顺序截取自同一个 GIF（原动画共 ${prepared.totalFrames} 帧）。请综合前后变化理解完整动作和梗，不要只描述第一帧。不确定的内容请标明不确定。`
      : "请用简洁中文描述这张图片。不确定的内容请标明不确定。") + appearance + saidLine + formatLine;
    // 预算给“思考 + 描述”合计：思考很重的模型（如 MiniMax M3.1 Flash）会把 500 吃光、正文留空。
    // 拿到空正文就只在同一路把预算翻倍重试一次，不换模型也不换通道。
    const base = prepared.animated ? 3600 : 2400;
    let empty = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = attempt === 0 ? requestId : `chahuahui_image_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        const response = await ctx.models.stream({
          requestId: id,
          provider: ref.provider,
          model: ref.model,
          messages: [{
            role: "user",
            content: [
              { type: "text", text: visionPrompt },
              ...prepared.parts.map((part) => ({ type: "image", mimeType: part.mimeType, data: part.data.toString("base64") })),
            ],
          }],
          maxTokens: attempt === 0 ? base : base * 2,
          temperature: 0.2,
        });
        const raw = typeof response?.text === "function" ? await response.text() : "";
        let text = "";
        for (const line of String(raw).split(/\r?\n/)) {
          try {
            const row = JSON.parse(line);
            if (row.type === "error") throw new Error(row.message || "识图模型调用失败");
            if (row.type === "text-delta") text += String(row.delta ?? "");
            if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
              text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
            }
          } catch (error) {
            if (error instanceof SyntaxError) continue;
            throw error;
          }
        }
        if (!text.trim()) { empty = text; diagnostics({ event: "vision.retry.empty", attempt, maxTokens: base * (attempt + 1) }); continue; }
        return text.trim().slice(0, 4000);
      } finally {
        try { await ctx.models.cancel(id); } catch { /* 释放失败不影响本次结果 */ }
      }
    }
    throw new Error("识图模型没有返回图片说明");
  }

  async function testVisionModel(modelRef) {
    const ref = normalizeModelRef(modelRef);
    if (!ref) return { ok: false, error: { message: "识图模型引用不完整", code: "VISION_MODEL_MISSING" } };
    const imagePath = path.join(appDir, "assets", "icon.png");
    const imageData = fs.readFileSync(imagePath).toString("base64");
    const requestId = `chahuahui_vision_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const response = await ctx.models.stream({
        requestId,
        provider: ref.provider,
        model: ref.model,
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "请只回答：识图测试通过。不要描述图片，不要补充其他内容。" },
            { type: "image", mimeType: "image/png", data: imageData },
          ],
        }],
        maxTokens: 800,
        temperature: 0,
      });
      const raw = typeof response?.text === "function" ? await response.text() : "";
      let text = "";
      const errorLine = String(raw).split(/\r?\n/).map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      }).find((row) => row?.type === "error");
      if (errorLine) return { ok: false, error: { message: errorLine.message || "识图模型调用失败", code: errorLine.code || "VISION_PROVIDER_ERROR" } };
      for (const line of String(raw).split(/\r?\n/)) {
        try {
          const row = JSON.parse(line);
          if (row.type === "text-delta") text += String(row.delta ?? "");
          if (row.type === "done" && !text && Array.isArray(row.assistant?.content)) {
            text = row.assistant.content.filter((part) => part?.type === "text").map((part) => part.text).join("");
          }
        } catch { /* 非 JSON 行不是成功凭据 */ }
      }
      if (!text.trim()) return { ok: false, error: { message: "识图模型没有返回内容", code: "VISION_EMPTY_RESPONSE" } };
      if (!/识图测试通过/.test(text)) return { ok: false, error: { message: "模型没有按识图测试协议确认图片输入", code: "VISION_TEST_UNCONFIRMED" } };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    } finally {
      // 测试没通过也别把请求挂在那里。
      try {
        await ctx.models.cancel(requestId);
      } catch { /* 取消失败不影响测试结果 */ }
    }
  }

  /**
   * 把用户的名字读回来。读盘是异步的，但第一轮聊天之前肯定跑得完；
   * 万一没跑完，也只是称呼平淡一轮，不影响任何功能。
   */
  async function loadUserName() {
    const override = store.getGlobalSettings().userNameOverride;
    if (override) {
      USER_NAME = override;
      diagnostics({ event: "user.name", source: "chahuahui", name: override });
      return USER_NAME;
    }
    try {
      const resolved = await resolveUserDisplayName(ctx, guessedHanaHome);
      USER_NAME = resolved || USER_NAME_FALLBACK;
      diagnostics({ event: "user.name", source: resolved ? "config" : "fallback", name: resolved || null });
    } catch (error) {
      USER_NAME = USER_NAME_FALLBACK;
      diagnostics({ event: "user.name.failed", error: describeError(error) });
    }
    return USER_NAME;
  }
  // 装载期不预热用户名：读名字要走 ctx.resources.read，那是受权限保护的接口，
  // 不能出现在 apply() 里（宿主可能判定装载失败并回滚安装记录）。真正用到的地方各自 await。

  /**
   * 面向用户开口的那几条路（主动来找、半夜留言、等回音的催问）也要先发一块名牌，
   * 不然模型在开头几句最容易自称 AI。后台那些整理活儿（记忆、性格、爱好）不加：
   * 那是工具调用，不是跟人说话。
   */
  function withNamePlate(systemPrompt, partnerName) {
    return `${identityBlock({ partnerName, userName: USER_NAME })}\n\n${systemPrompt}`;
  }

  /** 正在跑的回合：turnId → { status, ... } */
  const turns = new Map();
  const COMPLETED_TURN_TTL_MS = 10 * 60 * 1000;
  function scheduleTurnCleanup(turn) {
    const timer = setTimeout(() => {
      if (turns.get(turn.id) === turn && ["ready", "error"].includes(turn.status)) turns.delete(turn.id);
    }, COMPLETED_TURN_TTL_MS);
    timer.unref?.();
  }
  /** 清空聊天后递增；旧模型回包即使回来，也不能再写进新线程。 */
  const threadGenerations = new Map();
  const threadGeneration = (agentId) => threadGenerations.get(agentId) ?? 0;
  const replyComposer = createInterruptibleComposer();

  // ─────────────────────────── 伙伴 ───────────────────────────

  async function listAllPartners() {
    const result = await ctx.bus.request("agent:list", { scope: "all", lifecycle: "active" });
    const rows = result?.agents ?? result?.items ?? [];
    const hanaPartners = rows
      .filter((row) => row?.id && row?.state !== "retired")
      .map((row) => ({
        id: String(row.id),
        name: String(row.name ?? row.id),
        yuan: row.yuan ?? null,
        visibility: row.visibility ?? null,
        isCurrent: Boolean(row.isCurrent),
        isLocal: false,
      }));
    const orderedRows = [...hanaPartners, ...store.listLocalPartners()];
    const rank = new Map(store.partnerOrder().map((id, index) => [id, index]));
    return orderedRows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const ar = rank.has(a.row.id) ? rank.get(a.row.id) : Number.MAX_SAFE_INTEGER;
        const br = rank.has(b.row.id) ? rank.get(b.row.id) : Number.MAX_SAFE_INTEGER;
        return ar - br || a.index - b.index;
      })
      .map(({ row }) => row);
  }

  async function listPartners() {
    return (await listAllPartners()).filter((row) => !store.isPartnerHidden(row.id));
  }

  /**
   * 这位伙伴在 Hana 里给自己配的默认模型（agents/<id>/config.yaml 的 models.chat）。
   *
   * 为什么走宿主正门：茶话会在沙箱里跑，fs 只放行了它自己的 dataDir，
   * 直接去读别人的 config.yaml 会被拒；而且那是用户资源，走正门才是规矩。
   * 读不到就返回 null，选型链自然往下退，不硬编一个。
   *
   * 2026-09-28 加：以前没这一档，没单独指定时直接退到宿主的“当前焦点模型”，
   * 那是模型选择器里选中的那个，跟“这位伙伴平时用什么”根本对不上。
   */
  const agentModelCache = new Map();
  const AGENT_MODEL_TTL_MS = 10 * 60 * 1000;
  async function agentDefaultModel(agentId) {
    const hit = agentModelCache.get(agentId);
    if (hit && Date.now() - hit.at < AGENT_MODEL_TTL_MS) return hit.ref;
    let ref = null;
    try {
      const result = await ctx.bus.request("agent:profile", { agentId, scope: "all" });
      const models = result?.profile?.models ?? result?.models ?? {};
      ref = normalizeModelRef(models.chat ?? models.chatModel ?? null);
    } catch (error) {
      diagnostics({ event: "agent.model.failed", agentId, error: describeError(error) });
    }
    agentModelCache.set(agentId, { at: Date.now(), ref });
    return ref;
  }

  /**
   * 这位伙伴算不算已经住进茶话会了。
   *
   * 判定跟界面那道门禁用同一把尺（见 /onboarding）：捏过性格盘，或者走完过一遍认识流程。
   * 还没捏的伙伴，只是在 Hana 里有这么个人，茶话会这间屋子 ta 还没进门——
   * 不该被主动联系，也不该被后台顺手补性格、补作息、补动作文案。
   * 她自己建的角色例外：建的时候就算入了门。
   */
  function isSettled(agentId) {
    if (store.localPartner(agentId)) return true;
    const knowing = store.getKnowing(agentId);
    // 兼容旧版茶话会：已有旧 personality 的伙伴可以继续聊天，不因新版采访未完成被拦在门外。
    // everCompleted 是重做（清空采访）之后留的痕，否则她一点「重新认识」就会掉出入住名单。
    return isPaletteDone(knowing.palette)
      || hasPersonality(knowing.personality)
      || knowing.recognition?.status === "complete"
      || knowing.recognition?.everCompleted === true;
  }

  async function getPersona(agentId, { force = false } = {}) {
    const local = store.localPartner(agentId);
    if (local) {
      const localDescription = local.tavernCard
        ? renderImportedPersona(local.tavernCard)
        : local.description || null;
      return {
        agentId,
        readAt: local.updatedAt ?? local.createdAt,
        files: { identity: null, description: localDescription, public: null, pinned: null, facts: null, experience: null, dialect: null },
        rawKeys: local.tavernCard ? ["description"] : [],
        extras: {},
        errors: {},
      };
    }
    const cached = store.getPersonaCache(agentId);
    if (!force && cached?.readAt && Date.now() - Date.parse(cached.readAt) < PERSONA_TTL_MS) {
      return cached;
    }
    try {
      const persona = await loadPersona(ctx, { agentsRoot, agentId });
      store.setPersonaCache(agentId, persona);
      diagnostics({ event: "persona.loaded", agentId, errors: persona.errors });
      return { readAt: persona.readAt, files: persona.files, errors: persona.errors };
    } catch (error) {
      diagnostics({ event: "persona.failed", agentId, error: describeError(error) });
      return cached ?? { readAt: null, files: {}, errors: { load: String(error?.message ?? error) } };
    }
  }

  // ─────────────────────────── 头像 ───────────────────────────
  //
  // 读 Hana 那边现成的头像文件（agents/<id>/avatars、user/avatars）。
  // 宿主那条 /api/agents/:id/avatar 要 chat 权限，应用面够不着，所以自己读同一份文件。
  // 伙伴没配头像的话，再退到宿主自带的那张默认脸（按「缘」分）——跟 Hana 里显示的是同一张。

  const { getAvatar } = createAvatarReader({
    ctx,
    agentsRoot,
    userRoot,
    diagnostics,
    ttlMs: AVATAR_TTL_MS,
  });

  // ─────────────────── 她自己的样子 ───────────────────
  //
  // 2026-11-28：她发了一张给自己做的猫耳帽插画，伙伴只夸衣服、没认出是自己，
  // 她只好主动问「看出来这个是你了不」。
  // 根因是材料缺一块：识图没人告诉它本人长什么样，聊天提示词里也只有人设没有长相。
  // Hana 那边有现成的一份外观摘要（agents/<id>/appearance-summary.json），这里读它。
  const SELF_APPEARANCE_TTL_MS = 10 * 60 * 1000;
  const selfAppearanceCache = new Map();

  async function selfAppearanceOf(agentId) {    const id = String(agentId ?? "");
    if (!id) return "";
    const hit = selfAppearanceCache.get(id);
    if (hit && Date.now() - hit.at < SELF_APPEARANCE_TTL_MS) return hit.summary;
    let summary = "";
    // 茶话会自己导入的角色没有 Hana 的 agents 目录，读不到就当没有，不报错。
    if (!store.localPartner(id)) {
      const file = path.join(agentsRoot, id, SELF_APPEARANCE_FILE);
      try { summary = normalizeAppearance(await readResourceText(file)); }
      catch (error) { summary = ""; }
    }
    selfAppearanceCache.set(id, { at: Date.now(), summary });
    return summary;
  }

  /**
   * 识图时给模型的身份线索：这个伙伴自己长什么样，加上她（聊天的那个人）长什么样。
   * 两边都是动漫风少女，只给一边的话，识图分不清画的是谁。
   */
  async function visionIdentityHint(agentId) {
    const selfText = await selfAppearanceOf(agentId);
    const herProfile = normalizeUserProfile(store.getGlobalSettings().userProfile);
    return [selfAppearanceVisionHint(selfText), userAppearanceVisionHint(herProfile)].filter(Boolean).join("");
  }

  /** agentId → { at, yuan }：头像那条路上要问「这位是什么缘」，卡个时间下限别每次都去敲宿主。 */
  const YUAN_TTL_MS = 10 * 60 * 1000;
  const yuanCache = new Map();

  async function yuanOf(agentId) {
    const hit = yuanCache.get(agentId);
    if (hit && Date.now() - hit.at < YUAN_TTL_MS) return hit.yuan;
    let yuan = null;
    try {
      yuan = (await listAllPartners()).find((row) => row.id === agentId)?.yuan ?? null;
    } catch (error) {
      diagnostics({ event: "avatar.yuan.failed", agentId, error: describeError(error) });
    }
    yuanCache.set(agentId, { at: Date.now(), yuan });
    return yuan;
  }

  /**
   * 一位伙伴的头像：茶话会本地角色只认自己 dataDir 里的导入头像，不去 Hana 的 agents 目录找同名文件；
   * 宿主伙伴先认 agents/<id>/avatars，再退到按「缘」分的默认脸。都没有返回 null（界面退回首字）。
   * HTTP 路由和陪读 bus 服务都走这里，规则只有一份。
   */
  async function resolvePartnerAvatar(agentId) {
    const id = String(agentId ?? "");
    if (!isValidPartnerId(id)) return null;
    if (store.localPartner(id)) {
      const localAvatar = store.getLocalPartnerAvatar(id);
      if (!localAvatar || !looksLikeImage(localAvatar.bytes)) return null;
      return { bytes: localAvatar.bytes, contentType: localAvatar.contentType };
    }
    const avatar = await getAvatar("agent", id, await yuanOf(id));
    return avatar ? { bytes: avatar.bytes, contentType: avatar.contentType } : null;
  }

  // ─────────────────── 茶话会里多加的那层 ───────────────────
  //
  // 关系账 + 性格 + 爱好。这层设计来自一个已经停用的自家实验项目，但只活在茶话会自己这一本账里：
  // 不挂全局钩子、不碰任何人格文件、一步都不外溢到主对话。

  /** 她说完一句，账就往前挪一格。纯写盘，不挡后面的生成。 */
  function advancePartnerRelationship(agentId, text, stickerText = "", sourceMessageId = "") {
    const knowing = store.getKnowing(agentId);
    const step = advanceRelationship(knowing.relationship, { text, stickerText, sourceMessageId });
    store.saveKnowing(agentId, { ...knowing, relationship: step.relationship });
    if (step.stageChanged) {
      diagnostics({
        event: "knowing.stage",
        agentId,
        stage: step.relationship.stage,
        // 台阶跨了、披露也跟着挪了；把坡上的位置一起记下来，方便回头查「为什么里层还没露」
        disclosure: Number(disclosureRatio(effectiveRelationship({ ...knowing, relationship: step.relationship })).toFixed(3)),
      });
    }
    return step;
  }

  // ── 起跑线 ─────────────────────────────────────────────
  //
  // 她跟这些伙伴在 Hana 那边早就是熟人，不能因为换了个应用又装作初次见面。
  // 但茶话会看不到那边的会话（v2 应用只能列自己名下的会话，宿主会拦），
  // 所以只量「那边留了多少痕迹」：钉选、事实、经历三样材料的份量，
  // 内容一个字都不带走。量出来的只是相处史，亲近度一个字不动。

  const SEED_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
  /** 量不出痕迹时重试的节流（跟性格初稿一个路子） */
  const SEED_RETRY_MS = 6 * 60 * 60 * 1000;

  /** 判断用的关系账 = 账本 + 起跑线。凡是要看「多熟了」的地方都走这个。 */
  function effectiveRelationship(knowing) {
    return mergeRelationship(knowing?.relationship, knowing?.relationSeed);
  }

  /** 量一次痕迹，存成起跑线；量不出来就没起点。pick 是「auto」或她锁的那一档。 */
  async function measureRelationSeed(agentId, { pick = "auto" } = {}) {
    store.setPartnerSettings(agentId, { seedMeasuredAt: new Date().toISOString() });
    const persona = await getPersona(agentId);
    const trace = traceSizeFromFiles(persona?.files);
    const seed = pick === "auto" ? seedFromTrace(trace) : seedByPick(pick, trace);
    const knowing = store.getKnowing(agentId);
    store.saveKnowing(agentId, { ...knowing, relationSeed: seed });
    diagnostics({
      event: "knowing.seed",
      agentId,
      source: pick === "auto" ? "auto" : "manual",
      pick,
      trace,
      turns: seed?.turns ?? 0,
      activeDays: seed?.activeDays ?? 0,
    });
    return seed;
  }

  /** 该不该重新量：没量过、自动量那份谝了一周、或上次量不出东西又过了六小时。 */
  function seedStale(seed, lastTryMs = 0) {
    if (!seed) return Date.now() - lastTryMs > SEED_RETRY_MS;
    if (seed.source === "manual") return false;
    const at = Date.parse(seed.measuredAt ?? "") || 0;
    return Date.now() - at > SEED_RECHECK_MS;
  }

  // ─────────────────────────── 记忆整理 ───────────────────────────
  //
  // 分层记忆里的"远处"靠这几个任务长出来。它们都在后台跑，不挡她看消息，
  // 但每个伙伴一条串行链：分条发送和摘要都是慢活，串行才不会互相踩。

  const memoryChain = new Map();
  const memoryRetryAt = new Map(); // 失败退避只管后台任务，不拦眼前聊天。
  const memoryWorkScheduled = new Set();
  const memoryModelPause = new Map(); // 缺模型时的安静暂停：这段时间内不再翻目录。
  const MEMORY_MODEL_PAUSE_MS = 5 * 60_000;

  function queueMemoryJob(agentId, job) {
    const prev = memoryChain.get(agentId) ?? Promise.resolve();
    const next = prev
      .then(() => job())
      .catch((error) => diagnostics({ event: "memory.job.failed", agentId, error: describeError(error) }));
    memoryChain.set(agentId, next);
    void next.finally(() => {
      if (memoryChain.get(agentId) === next) memoryChain.delete(agentId);
    });
    return next;
  }

  /**
   * 删除之后的记忆重建：延后跑、同一伙伴只留一个。
   *
   * 重建里有模型调用（日账、摘要、关系档案），一次几十秒；以前它紧跟删除请求入队，
   * 她在几十秒内再动一次删除就得排在后面干等，等过头界面上就是一个
   * "Internal Server Error"（服务端其实已经删完了，只是响应没等到）。
   * 合并与延后逻辑在 lib/rebuild-queue.js，那里有单测。
   */
  const threadRebuild = createThreadRebuildScheduler({
    readState: (agentId) => store.getPartnerSettings(agentId).memoryRebuild ?? null,
    writeState: (agentId, state) => store.setPartnerSettings(agentId, { memoryRebuild: state }),
    retryDelaysMs: [60_000, 300_000],
    run: (agentId, days) => {
      const generation = store.getPartnerSettings(agentId).memoryRebuild?.generation;
      if (!Number.isSafeInteger(generation)) return { ok: false, error: "missing-rebuild-generation" };
      return queueMemoryJob(agentId, async () => {
        if (store.getPartnerSettings(agentId).memoryRebuild?.generation !== generation) return { ok: false, error: "superseded" };
        const failures = [];
        for (const day of days) {
          const result = await rebuildLedgerDay(agentId, day);
          if (!result.updated && result.reason !== "no-remaining-messages") failures.push(`ledger:${day}:${result.reason}`);
        }
        const rolled = await maybeRollup(agentId);
        if (!rolled.rolled && rolled.reason) failures.push(`archive:${rolled.reason}`);
        const profile = await refreshProfile(agentId, 30, { remainingOnly: true });
        if (!profile.updated && profile.reason !== "no-material") failures.push(`profile:${profile.reason}`);
        diagnostics({ event: "memory.rebuild.result", agentId, ok: failures.length === 0, failures });
        return { ok: failures.length === 0, error: failures.join("; ") || null };
      }).then((result) => typeof result?.ok === "boolean" ? result : { ok: false, error: "记忆重建任务未返回有效结果" });
    },
    onSchedule: ({ agentId, delayMs, days }) => diagnostics({ event: "memory.rebuild.scheduled", agentId, delayMs, days }),
  });
  for (const agentId of Object.keys(store.allPartnerSettings())) threadRebuild.resume(agentId);

  /**
   * 后台小事的模型（2026-11-17 改）：先走茶话会自己的轻量模型，它额度用完或者通道挂了，
   * 才降级到宿主 utility。
   *
   * 起因：宿主辅助模型额度耗尽那阵，主动消息整条链在无声处断掉——界面上既不报错也不出声，
   * 排了半天才在宿主日志里看到「usage limit reached」。所以主路得握在自己手里，
   * utility 只当最后那道兜底。
   */
  let ambientCatalogCache = { at: 0, rows: [] };
  const catalogHasModel = (rows, ref) => rows.some((row) => {
    const provider = row?.provider ?? row?.providerId ?? null;
    const model = row?.model ?? row?.modelId ?? row?.id ?? null;
    return provider === ref.provider && model === ref.model;
  });
  /** 轻量模型没单独指的时候跟茶话会默认模型；两条都没有才算没得选。 */
  const ambientModelRef = () => {
    const global = store.getGlobalSettings();
    return normalizeModelRef(global.ambientModel) ?? normalizeModelRef(global.model);
  };

  // 旧调用方只给 systemPrompt/userText 时行为不变（不传 messages，仍然包一条 user）。
  // 需要带真实聊天历史的那几路（主动开口、视频分享）在这里把 messages 转交下去。
  const askCheap = async (systemPrompt, userText, maxTokens, options = {}) => {
    const messages = options.messages ?? null;
    const ambient = ambientModelRef();
    if (ambient) {
      try {
        if (!ambientCatalogCache.rows.length || Date.now() - ambientCatalogCache.at > 60_000) {
          const catalog = await ctx.models.list();
          ambientCatalogCache = { at: Date.now(), rows: Array.isArray(catalog) ? catalog : (catalog?.models ?? []) };
        }
        const rows = ambientCatalogCache.rows;
        if (catalogHasModel(rows, ambient)) {
          const result = await generateReply(ctx, {
            systemPrompt,
            messages: messages ?? [{ role: "user", content: String(userText ?? "") }],
            diagnostics,
            // 小事也要给思考留余量：预算被推理吃干净时拿到的是一段空正文。
            maxTokens: Math.max(800, maxTokens),
            temperature: 0.4,
            modelRef: ambient,
            catalog: rows,
            retryDelaysMs: [1200],
          });
          const text = String(result?.text ?? "").trim();
          if (text) {
            diagnostics({ event: "models.ambient.ok", provider: ambient.provider, model: ambient.model, requestedMaxTokens: maxTokens });
            return text;
          }
          diagnostics({ event: "models.ambient.empty", provider: ambient.provider, model: ambient.model });
        } else {
          diagnostics({ event: "models.ambient.missing", provider: ambient.provider, model: ambient.model });
        }
      } catch (error) {
        // 额度、鉴权、通道挂了都到这里；不往上抛，交给 utility 兜底。
        diagnostics({ event: "models.ambient.failed", provider: ambient.provider, model: ambient.model, error: describeError(error) });
      }
    }
    return askUtility(ctx, {
      systemPrompt,
      userText,
      messages,
      maxTokens,
      timeoutMs: options.timeoutMs ?? 120_000,
      diagnostics,
    });
  };

  const memorySourceStamp = (agentId) => JSON.stringify(store.getThread(agentId).messages.map((row) =>
    [row.id, row.role, row.text, row.at, row.kind, row.recalled, row.recallMode, row.proactive, row.repliedTo]));

  // 自服务RPC由宿主重新进入App作用域，避免延后任务继承已经结束的工具调用凭证。
  // 只包模型调用，业务串行队列仍在外层，不能在服务里再次排同一把队列。
  try {
    ctx.bus.handle("memory-generate", async (payload, { callerAppId, signal }) => {
      if (callerAppId !== "chahuahui") throw new Error("记忆生成服务仅供本应用调用");
      const modelRef = normalizeModelRef(payload?.modelRef);
      if (!modelRef || typeof payload?.systemPrompt !== "string" || typeof payload?.userText !== "string"
        || !Number.isFinite(payload?.maxTokens) || payload.maxTokens < 8192 || payload.maxTokens > 16384) {
        throw new Error("记忆生成参数不完整");
      }
      return generateReply(ctx, {
        systemPrompt: payload.systemPrompt, messages: [{ role: "user", content: payload.userText }],
        modelRef, catalog: [modelRef], maxTokens: payload.maxTokens, temperature: 0.4,
        diagnostics, retryDelaysMs: [], allowUtilityFallback: false, strictOutput: true, signal,
      }).catch((error) => {
        // provider 明说被长度截断的（stopReason=length）不算稿子：拒绝，不拿半截充数。
        if (error?.code === "MODEL_INCOMPLETE_RESPONSE" && error?.stopReason === "length") {
          const truncated = new Error("记忆生成被长度截断");
          truncated.code = "MEMORY_TRUNCATED";
          throw truncated;
        }
        throw error;
      });
    }, { allowCrossApp: false });
  } catch (error) {
    diagnostics({ event: "memory.service.unavailable", error: describeError(error) });
  }

  try {
    ctx.bus.handle("chat-image-generate", async (payload, { callerAppId, signal }) => {
      if (callerAppId !== "chahuahui") throw new Error("聊天生图服务仅供本应用调用");
      const job = typeof payload?.id === "string" ? chatImageJobs.get(payload.id) : null;
      if (!job || job.started) return { ok: false, imageOutcome: "unknown", message: "本次生图工作已失效" };
      job.started = true;
      try {
        if (signal?.aborted || !job.canStart()) return { ok: false, imageOutcome: "failed", message: "聊天情境已经变化，本次不再生图" };
      } catch (error) {
        return { ok: false, imageOutcome: "failed", message: "生图前检查未通过，本次未提交图片请求" };
      }
      try {
        job.result = await generateViaHost(ctx, job.options);
        return { ok: true };
      } catch (error) {
        return { ok: false, imageOutcome: error?.imageOutcome || "unknown", message: String(error?.message || "本次生图未完成").slice(0, 240) };
      }
    }, { allowCrossApp: false });
    chatImageServiceReady = true;
  } catch (error) {
    chatImageServiceError = new Error("聊天生图服务未能启动，请重载应用；仍失败时查看应用诊断");
    diagnostics({ event: "chat.image.service.unavailable", error: describeError(error) });
  }

  /**
   * 缺模型不是错，是「这会儿没得选」：后台安静停着，不写也不推水位。
   * 上层按 code 认出它，别当成模型炸了去烧重试。
   */
  function memoryNoModelError(message) {
    const error = new Error(message);
    error.code = "MEMORY_NO_MODEL";
    return error;
  }

  /**
   * 记忆材料交给该伙伴自己的模型；一次任务固定选择，不借共享工具模型代写。
   *
   * 2026-12-02：只认三档——本应用给这位伙伴指定的、本应用全局指定的、
   * 这位伙伴在 Hana 里给自己配的默认。刻意不退回宿主的「当前焦点模型」：
   * 那是用户此刻在模型选择器里选中的，跟后台整理对不上，也可能是条付费通道。
   * 三档都没有可用模型时安静停着：这一位伙伴的后台不整理，不影响正常回复，
   * 也不影响别的伙伴（选型是按伙伴算的）。
   */
  function memoryAsker(agentId) {
    let selected;
    const resolveChoice = async () => {
      const paused = memoryModelPause.get(agentId);
      if (paused && Date.now() - paused.at < MEMORY_MODEL_PAUSE_MS) {
        throw memoryNoModelError(paused.reason);
      }
      let catalog = null;
      try {
        catalog = await ctx.models.list();
      } catch (error) {
        diagnostics({ event: "memory.model.catalog-failed", agentId, error: describeError(error) });
        memoryModelPause.set(agentId, { at: Date.now(), reason: "记忆整理读不到模型目录" });
        throw memoryNoModelError("记忆整理读不到模型目录");
      }
      const choice = resolveMemoryModelChoice(catalog, {
        partnerRef: store.getPartnerSettings(agentId).model,
        globalRef: store.getGlobalSettings().model,
        agentRef: await agentDefaultModel(agentId),
      });
      if (!choice) {
        diagnostics({ event: "memory.model.missing", agentId });
        memoryModelPause.set(agentId, { at: Date.now(), reason: "记忆整理没有可用的伙伴聊天模型" });
        throw memoryNoModelError("记忆整理没有可用的伙伴聊天模型");
      }
      memoryModelPause.delete(agentId);
      diagnostics({ event: "memory.model.choice", agentId, ...choice });
      return { catalog, choice };
    };
    return async (systemPrompt, userText, maxTokens = 500) => {
      if (!selected) {
        selected = resolveChoice().catch((error) => {
          // 失败不缓存：她等会儿把模型配好了，下一次就该能做上。
          selected = null;
          throw error;
        });
      }
      const { choice } = await selected;
      const result = await ctx.bus.request("app:chahuahui/memory-generate", {
        systemPrompt, userText: String(userText ?? ""), modelRef: choice,
        maxTokens: Math.max(8192, Number(maxTokens) || 0),
      }, { timeout: 180_000 });
      if (typeof result?.text !== "string" || !result.text.trim()) throw new Error("记忆生成没有有效正文");
      return result.text;
    };
  }

  /** 摘要输入被掐头去尾或取样过：记一笔，说明这一份覆盖到哪儿了。 */
  function noteSummaryInput(agentId, kind, stats) {
    if (!stats?.elided && !stats?.sampled) return;
    diagnostics({
      event: "memory.summary.input",
      agentId,
      kind,
      inputChars: stats.inputChars,
      budget: stats.budget,
      messages: stats.messages,
      covered: stats.covered,
      sampled: Boolean(stats.sampled),
      elided: stats.elided,
    });
  }

  /**
   * 后台这次没写成：不落库、不推整理水位，旧稿留着。
   * 缺模型不是模型的错，单独记一笔「暂停」，别混进失败堆里。
   */
  function noteMemoryFailure(agentId, event, reason, error) {
    if (reason === "no-model") {
      diagnostics({ event: "memory.paused", agentId, reason });
      return;
    }
    diagnostics({ event, agentId, reason, error: error ?? null });
  }

  /**
   * 明确偏好只在候选消息上走一次短 reconciler。
   * 模型只负责理解，落账仍经过 adaptation 的本地协议校验；失败不挡正常聊天。
   */
  async function reconcileAdaptationFromUserMessage(agentId, stored) {
    const hint = adaptationCandidate(stored?.text);
    if (!hint.candidate) return { ok: false, reason: "not-candidate" };
    const now = new Date();
    const partnerBook = store.getPartnerAdaptation(agentId);
    const userBook = store.getUserAdaptation();
    const partners = await listPartners();
    const partnerName = partners.find((row) => row.id === agentId)?.name ?? agentId;
    const recentExceptions = partnerBook.exceptions.filter((row) => {
      const at = Date.parse(String(row.committedAt ?? ""));
      return row.outcome === "committed" && Number.isFinite(at) && now.getTime() - at <= 24 * 60 * 60 * 1000;
    });
    const spec = buildGuideReconcileSpec({
      message: stored.text,
      existingGuides: [...userBook.guides, ...partnerBook.guides],
      recentExceptions,
      userName: USER_NAME,
      partnerName,
    });
    let raw = "";
    try {
      raw = await askCheap(spec.systemPrompt, spec.userText, 420, { timeoutMs: 60_000 });
    } catch (error) {
      diagnostics({ event: "adaptation.reconcile.failed", agentId, sourceMessageId: stored.id, error: describeError(error) });
      return { ok: false, reason: "model-failed" };
    }
    const parsed = parseGuideReconcileResult(raw, {
      sourceMessageId: stored.id,
      currentTurnId: stored.id,
      lifeDay: dayKey(now),
      message: stored.text,
      now,
    });
    if (!parsed.ok) {
      diagnostics({ event: "adaptation.reconcile.ignored", agentId, sourceMessageId: stored.id, reason: parsed.reason });
      return parsed;
    }
    const saveFeedback = () => {
      if (!parsed.feedbackProposal) return null;
      let result = null;
      store.updatePartnerAdaptation(agentId, (book) => {
        result = attributeFeedback({
          exceptions: book.exceptions,
          feedbackEvents: book.feedbackEvents,
          proposal: parsed.feedbackProposal,
          sourceMessageId: stored.id,
          lifeDay: dayKey(now),
          now,
        });
        if (!result.ok) return book;
        const feedbackEvents = [...book.feedbackEvents, result.event].slice(-128);
        return {
          ...book,
          feedbackEvents,
          habitChanges: consolidateHabitChanges({ exceptions: book.exceptions, feedbackEvents, habitChanges: book.habitChanges, guides: [...userBook.guides, ...book.guides] }),
        };
      });
      if (result?.ok) diagnostics({ event: "adaptation.feedback.saved", agentId, exceptionId: result.event.exceptionId, polarity: result.event.polarity });
      return result;
    };
    if (parsed.operation === "none") {
      const feedback = saveFeedback();
      diagnostics({ event: "adaptation.reconcile.none", agentId, sourceMessageId: stored.id,
        filtered: parsed.filtered?.reason ?? null });
      return { ...parsed, feedback };
    }
    if (parsed.operation === "revoke") {
      const partnerHas = partnerBook.guides.some((row) => row.id === parsed.guideId);
      const next = partnerHas
        ? store.savePartnerAdaptation(agentId, applyGuideOperation(partnerBook, parsed, now))
        : store.saveUserAdaptation(applyGuideOperation(userBook, parsed, now));
      const feedback = saveFeedback();
      diagnostics({ event: "adaptation.reconcile.saved", agentId, sourceMessageId: stored.id, operation: parsed.operation, guideId: parsed.guideId });
      return { ...parsed, book: next, feedback };
    }
    const nextBook = parsed.guide.scope === "user-wide"
      ? store.saveUserAdaptation(applyGuideOperation(userBook, parsed, now))
      : store.savePartnerAdaptation(agentId, applyGuideOperation(partnerBook, parsed, now));
    const feedback = saveFeedback();
    diagnostics({ event: "adaptation.reconcile.saved", agentId, sourceMessageId: stored.id, operation: parsed.operation, guideId: parsed.guide.id, scope: parsed.guide.scope });
    return { ...parsed, book: nextBook, feedback };
  }

  function observeAdaptationFromHistory(agentId) {
    const partnerBook = store.getPartnerAdaptation(agentId);
    const userBook = store.getUserAdaptation();
    const observed = inferObservedGuide({
      messages: conversationMessages(store.getThread(agentId).messages),
      guides: [...userBook.guides, ...partnerBook.guides],
      locks: [...userBook.observationLocks, ...partnerBook.observationLocks],
      now: new Date(),
    });
    if (!observed.guide) return null;
    const saved = store.updatePartnerAdaptation(agentId, (book) => ({ ...book, guides: [...book.guides, observed.guide] }));
    diagnostics({ event: "adaptation.observed", agentId, pattern: observed.pattern, evidenceCount: observed.evidenceCount, lifeDays: observed.lifeDays, guideId: observed.guide.id });
    return saved.guides.find((guide) => guide.id === observed.guide.id) ?? observed.guide;
  }

  function adaptationTextFor(agentId, knowing = store.getKnowing(agentId), now = new Date(), currentContext = {}) {
    const userBook = store.getUserAdaptation();
    const partnerBook = store.getPartnerAdaptation(agentId);
    return buildRelationshipAdaptationBlock({
      userGuides: userBook.guides,
      partnerGuides: partnerBook.guides,
      habitChanges: [...userBook.habitChanges, ...partnerBook.habitChanges],
      relationship: effectiveRelationship(knowing),
      personality: knowing.personality,
      now,
      currentContext: { lifeDay: dayKey(now), ...currentContext },
    });
  }

  /**
   * 放肆的档位料：能损到什么份上，只跟关系到哪一步有关，
   * 跟「她有没有先开火」无关——她不骂人，那扇门就不能指望她来推。
   */
  function teaseTextFor(agentId, knowing = store.getKnowing(agentId)) {
    return buildTeaseText({ stage: getStage(effectiveRelationship(knowing)) });
  }

  function adaptationEvidence(agentId, guideIds = []) {
    const wanted = new Set((Array.isArray(guideIds) ? guideIds : []).map(String));
    const allGuides = [...store.getUserAdaptation().guides, ...store.getPartnerAdaptation(agentId).guides];
    const guides = allGuides.filter((guide) => wanted.has(guide.id));
    return {
      guideIds: [...new Set(guides.map((guide) => guide.id))],
      sourceMessageIds: [...new Set(guides.flatMap((guide) => guide.sourceMessageIds ?? []))],
      guides: allGuides,
    };
  }

  let legacyFactsMigrationPromise = null;

  /**
   * 过期临时相处理解的日常清理（2026-11-25，她同意删掉已过期的临时附加记录）。
   *
   * 只清“已经确定过期”的 life-day / until / current-turn；长期（含建议复核）、
   * 仍在有效期内的临时、撤回/被取代的历史、聊天与其他记忆、反馈账一笔不动。
   * 缺字段、时间解不开、当天内的 current-turn 都当作“还不能确定”，留着。
   *
   * 节奏：启动一次 + 每六小时一次（跟 dayKey 同源边界，不追着四点对齐：
   * 清的是已经过期的东西，早一点晚一点不影响当下是否生效）。
   * 全同步、只写真有变化的账本；与专注/陪读无关，也不会叫模型。
   */
  const ADAPTATION_TEMPORARY_PRUNE_MS = 6 * 3600_000;
  function pruneExpiredAdaptations({ reason = "timer", now = new Date() } = {}) {
    const lifeDay = dayKey(now);
    const report = { reason, lifeDay, wide: 0, partners: 0, guides: 0 };
    // 全局那一本：被清掉的若有伙伴账引用，交给同一套失效路径收尾。
    try {
      const userBook = store.getUserAdaptation();
      const pruned = pruneExpiredTemporaryGuides(userBook, { now, lifeDay });
      if (pruned.removed.length) {
        store.saveUserAdaptation({
          ...pruned.book,
          pendingInvalidationGuideIds: [...new Set([...(userBook.pendingInvalidationGuideIds ?? []),
            ...pruned.removed.map((row) => row.id).filter(Boolean)])],
        });
        report.wide = pruned.removed.length;
        diagnostics({ event: "adaptation.temporary.pruned", scope: "user-wide", count: pruned.removed.length,
          reasons: pruned.removed.map((row) => row.reason).slice(0, 8) });
      }
    } catch (error) {
      diagnostics({ event: "adaptation.temporary.prune.failed", scope: "user-wide", error: describeError(error) });
    }
    // 伙伴各自的账：扫 app 自己的目录，不靠宿主名单（伙伴被移出也要清）。
    const agentIds = store.listPartnerAdaptationIds();
    for (const agentId of Array.isArray(agentIds) ? agentIds : []) {
      try {
        const book = store.getPartnerAdaptation(agentId);
        const pruned = pruneExpiredTemporaryGuides(book, { now, lifeDay });
        if (!pruned.removed.length) continue;
        store.savePartnerAdaptation(agentId, pruned.book);
        report.partners += 1;
        report.guides += pruned.removed.length;
        diagnostics({ event: "adaptation.temporary.pruned", agentId, count: pruned.removed.length,
          reasons: pruned.removed.map((row) => row.reason).slice(0, 8) });
      } catch (error) {
        diagnostics({ event: "adaptation.temporary.prune.failed", agentId, error: describeError(error) });
      }
    }
    if (report.wide || report.guides) diagnostics({ event: "adaptation.temporary.prune", ...report });
    return report;
  }
  // 启动扫一次；之后定时。unref：不因为这个计时器把进程的命运拖住。
  try { pruneExpiredAdaptations({ reason: "startup" }); } catch { /* 清理失败不影响装载 */ }
  try {
    const pruneTimer = setInterval(() => {
      try { pruneExpiredAdaptations({ reason: "timer" }); } catch { /* 单次失败下一轮再试 */ }
    }, ADAPTATION_TEMPORARY_PRUNE_MS);
    pruneTimer?.unref?.();
  } catch { /* 宿主没有计时器就只靠启动那一次 */ }

  async function migrateLegacyFactsOnce() {
    store.repairPendingUserAdaptationInvalidations();
    let partners;
    try {
      partners = await listAllPartners();
    } catch (error) {
      diagnostics({ event: "adaptation.facts-migration.no-partners", error: describeError(error) });
      return { ok: false, reason: "no-partners" };
    }
    const report = [];
    for (const partner of partners) {
      try {
        const agentId = partner.id;
        const book = store.getPartnerAdaptation(agentId);
        if (book.migration?.factsV1CompletedAt) {
          report.push({ agentId, action: "already-complete" });
          continue;
        }
        const userBook = store.getUserAdaptation();
        const migrated = migrateLegacyFacts({
          facts: store.readMemory(agentId).facts,
          messages: conversationMessages(store.getThread(agentId).messages),
          book,
          existingGuides: [...userBook.guides, ...book.guides],
          now: new Date(),
        });
        store.savePartnerAdaptation(agentId, migrated.book);
        diagnostics({ event: "adaptation.facts-migration.ok", agentId, added: migrated.added.length, skipped: migrated.skipped.length });
        report.push({ agentId, action: "migrated", added: migrated.added.length, skipped: migrated.skipped.length });
      } catch (error) {
        diagnostics({ event: "adaptation.facts-migration.failed", agentId: partner.id, error: describeError(error) });
        report.push({ agentId: partner.id, action: "failed" });
      }
    }
    return { ok: !report.some((row) => row.action === "failed"), report };
  }

  async function ensureLegacyFactsMigration() {
    if (!legacyFactsMigrationPromise) {
      legacyFactsMigrationPromise = migrateLegacyFactsOnce().then((result) => {
        if (!result?.ok) throw new Error("旧 facts 迁移尚未完成");
        return result;
      });
    }
    try {
      return await legacyFactsMigrationPromise;
    } catch (error) {
      legacyFactsMigrationPromise = null;
      throw error;
    }
  }

  function commitAdviceStyleException(agentId, stored, text, triggerMessageId, currentTurnId = "") {
    const now = new Date(stored?.at ?? new Date());
    const userBook = store.getUserAdaptation();
    const partnerBook = store.getPartnerAdaptation(agentId);
    const entries = effectiveClaimEntries({
      userGuides: userBook.guides,
      partnerGuides: partnerBook.guides,
      capability: "reply.advice-style",
      now,
      currentTurnId,
      lifeDay: dayKey(now),
    }).filter(({ guide, claim }) => guide.kind === "preference" && claim.effect === "prefer" && claim.value === "comfort-first");
    if (!entries.length || !observeAdviceStyle(text, "comfort-first").observed) return null;
    const evidence = adaptationEvidence(agentId, entries.map(({ guide }) => guide.id));
    return store.commitException(agentId, {
      id: `reply.advice-style|${stored.id}`,
      behavior: "reply.advice-style",
      description: "这次回复真实采用了先陪伴、再给建议的顺序",
      normalRule: "普通回复不保证固定采用先陪伴后建议",
      chosenAction: "先接住感受，再给具体建议",
      guideIds: evidence.guideIds,
      sourceMessageIds: evidence.sourceMessageIds,
      triggerMessageId,
      resultMessageId: stored.id,
      outcome: "committed",
      committedAt: stored.at ?? now.toISOString(),
      lifeDay: dayKey(now),
      consolidated: false,
    }, evidence.guides);
  }

  function contactPolicyFor(agentId, now = new Date(), kind = "proactive") {
    const knowing = store.getKnowing(agentId);
    const userBook = store.getUserAdaptation();
    const partnerBook = store.getPartnerAdaptation(agentId);
    return resolveProactivePolicy({
      userGuides: userBook.guides,
      partnerGuides: partnerBook.guides,
      relationship: effectiveRelationship(knowing),
      personality: knowing.personality,
      context: { kind, lifeDay: dayKey(now) },
      runtime: store.getProactiveState(agentId),
      now,
    });
  }

  function adaptationFeedbackRuntime(agentId) {
    const book = store.getPartnerAdaptation(agentId);
    const userBook = store.getUserAdaptation();
    return buildAdaptationFeedbackRuntime({ ...book, guides: [...userBook.guides, ...book.guides] });
  }

  function commitWakeExceptionIfReady(agentId, pending) {
    if (pending?.wakeDecision !== "exception" || pending?.wakeOutcome !== "committed") return null;
    const triggerMessageId = pending.triggerMessageId ?? pending.messageId ?? "";
    const resultMessageId = pending.resultMessageId ?? "";
    if (!triggerMessageId || !resultMessageId) return null;
    const evidence = adaptationEvidence(agentId, pending.guideIds);
    return store.commitException(agentId, {
      id: `sleep.wake|${triggerMessageId}`,
      behavior: "sleep.wake",
      description: "这次在原本会继续睡的情况下醒来接住了消息",
      normalRule: "睡眠期间通常延后到后来看到",
      chosenAction: "醒来并完成回复",
      guideIds: evidence.guideIds,
      sourceMessageIds: evidence.sourceMessageIds,
      triggerMessageId,
      resultMessageId,
      outcome: "committed",
      committedAt: pending.committedAt ?? new Date().toISOString(),
      lifeDay: dayKey(new Date(pending.committedAt ?? new Date())),
      consolidated: false,
    }, evidence.guides);
  }

  /**
   * 「认识 ta」这条链用哪个模型。
   * 默认走宿主的 utility 通道（不占聊天额度，而且默认就是跟着当前对话模型）；
   * 她把 recognitionModel 单独指了一个，就用那一个，好让分享版不会被便宜的 utility 拖低质量。
   * 指的那个在目录里找不到了就退回默认那条，不硬用。
   */
  async function askRecognition(systemPrompt, userText, maxTokens) {
    const ref = normalizeModelRef(store.getGlobalSettings().recognitionModel);
    if (!ref) return askCheap(systemPrompt, userText, maxTokens);
    try {
      const catalog = await ctx.models.list();
      const rows = Array.isArray(catalog) ? catalog : (catalog?.models ?? []);
      const usable = rows.some((row) => {
        const provider = row?.provider ?? row?.providerId ?? null;
        const model = row?.model ?? row?.modelId ?? row?.id ?? null;
        return provider === ref.provider && model === ref.model;
      });
      if (!usable) {
        diagnostics({ event: "recognition.model.missing", provider: ref.provider, model: ref.model });
        return askCheap(systemPrompt, userText, maxTokens);
      }
      const result = await generateReply(ctx, {
        systemPrompt,
        messages: [{ role: "user", content: String(userText ?? "") }],
        diagnostics,
        maxTokens,
        modelRef: ref,
        catalog,
      });
      const text = String(result?.text ?? "").trim();
      if (!text) return askCheap(systemPrompt, userText, maxTokens);
      return text;
    } catch (error) {
      diagnostics({ event: "recognition.model.failed", error: describeError(error) });
      return askCheap(systemPrompt, userText, maxTokens);
    }
  }

  /**
   * 出声。末尾混进无关字符时的重试，同一段聊天历史照样带着——
   * 重试的目的是重写这一条，不是让她失忆。
   */
  async function askVoice(systemPrompt, userText, maxTokens, agentId, event = "voice", options = {}) {
    const pass = options.messages ? { messages: options.messages } : {};
    const ask = options.generate ?? askCheap;
    let raw = await ask(systemPrompt, userText, maxTokens, pass);
    const risk = inspectVoice(raw);
    if (risk.level !== "retry") return raw;
    diagnostics({ event: `${event}.retry`, agentId, reason: risk.reason, tail: risk.tail });
    const retryPrompt = `${systemPrompt}\n\n刚才的输出末尾疑似混入了无关字符。请只重新输出要说给对方的自然正文，不要解释格式。`;
    const retried = await ask(retryPrompt, userText, maxTokens, pass);
    const retryRisk = inspectVoice(retried);
    diagnostics({ event: `${event}.retry.result`, agentId, level: retryRisk.level, reason: retryRisk.reason });
    return retryRisk.level === "retry" ? raw : retried;
  }

  /** 中间层：滚出窗口的段落压成一段摘要，靠 rolledThroughId 保证不重压。 */
  async function maybeRollup(agentId, { force = false } = {}) {
    const retryKey = `${agentId}:rollup`;
    // 后台撞了坏结果就退避五分钟，不慌着反复烧钱；她亲手点「整理」不算退避：
    // 按钮按下去没反应，她会以为坏了，而这里确实没在干活。
    if (!force && Date.now() < (memoryRetryAt.get(retryKey) ?? 0)) return { rolled: false, reason: "backoff" };
    const pending = store.pendingMessages(agentId);
    const conversational = conversationMessages(pending);
    const plan = planRollup(conversational, { ...DEFAULT_CONTEXT, ...(store.getPref(agentId).context ?? {}) });
    if (!plan.need) return { rolled: false, pending: pending.length };
    // 用完整线程判定主动消息有没有被接，再取本批；不能在截断批次边界误判。
    const eligible = new Set(dropUnansweredProactive(conversationMessages(store.getThread(agentId).messages))
      .filter((row) => !row.recalled).map((row) => row.id));
    const material = plan.batch.filter((row) => eligible.has(row.id));
    const batchCurrent = () => {
      const live = new Map(store.getThread(agentId).messages.map((row) => [row.id, row]));
      const currentEligible = new Set(dropUnansweredProactive(conversationMessages([...live.values()]))
        .filter((row) => !row.recalled).map((row) => row.id));
      return plan.batch.every((row) => {
        const current = live.get(row.id);
        return current && !current.recalled && current.text === row.text && current.role === row.role
          && eligible.has(row.id) === currentEligible.has(row.id);
      });
    };
    if (!material.length) {
      store.markRolledThrough(agentId, plan.batch.at(-1).id);
      return { rolled: true, count: 0 };
    }
    const askMemory = memoryAsker(agentId);
    const spec = segmentSpec(material, USER_NAME);
    noteSummaryInput(agentId, "segment", spec.stats);
    if (!spec.messages.length) {
      // 这一批没有能进材料的话（全是空话）：照旧推水位，别卡在这儿。
      store.markRolledThrough(agentId, plan.batch.at(-1).id);
      return { rolled: true, count: 0 };
    }
    const result = await runSummary(askMemory, spec);
    if (!result.ok) {
      memoryRetryAt.set(retryKey, Date.now() + 5 * 60_000);
      noteMemoryFailure(agentId, "memory.rollup.failed", result.reason, result.error);
      return { rolled: false, reason: result.reason };
    }
    // 只认真正被模型看到的那一段：事实提取、摘要落库、水位推进都对齐它。
    // 没被看到的消息不推水位——它们还得留着，下一趟再被整理。
    const covered = spec.messages;
    const partners = await listPartners();
    const partnerName = partners.find((row) => row.id === agentId)?.name ?? agentId;
    try {
      // 取证请求用裁后副本：一条百万字的话不能把请求撑爆。
      // 逐字证据仍认原件（下面两处传的是 covered），省略记号当不了证据。
      const factSpec = buildLongtermSpec(boundMaterialRows(covered, { userName: USER_NAME, partnerName }), { userName: USER_NAME, partnerName, eligibleIds: eligible });
      // 复用原事实整理这一次调用；结构化结果留足正文空间，不增加每轮后台调用。
      const factRaw = await askMemory(factSpec.systemPrompt, factSpec.userText, 2000);
      const parsedEntries = parseLongtermResult(factRaw, covered, new Date(), { eligibleIds: eligible });
      const parsedFacts = parseFactsResult(factRaw, covered);
      if (!parsedEntries.ok || !parsedFacts.ok) throw new Error("facts.parse-failed");
      if (parsedFacts.facts.length) throw new Error("facts.missing-evidence-schema");
      // 模型等待期间撤回或删除的原文不得再被写回，也不推进整理水位。
      if (!batchCurrent()) return { rolled: false, reason: "source-changed" };
      store.appendLongterm(agentId, parsedEntries.entries);
      // 新写入统一走有逐字证据的条目。旧数组/事实字段仅认格式，不把无证据候选再写进旧事实账。
      store.appendArchive(agentId, makeArchiveEntry(result.text, covered));
      diagnostics({ event: "memory.facts.ok", agentId, count: 0, ignoredLegacyFacts: parsedFacts.facts.length, longtermCount: parsedEntries.entries.length });
    } catch (error) {
      memoryRetryAt.set(retryKey, Date.now() + 5 * 60_000);
      diagnostics({ event: "memory.facts.failed", agentId, error: describeError(error) });
      return { rolled: false, reason: "facts-failed" };
    }
    memoryRetryAt.delete(retryKey);
    store.markRolledThrough(agentId, covered.at(-1).id);
    diagnostics({ event: "memory.rollup.ok", agentId, count: covered.length, chars: result.text.length });
    return { rolled: true, text: result.text, count: covered.length };
  }

  /** 关系档案：把新聊到的并进"我认识的她"。 */
  async function refreshProfile(agentId, sampleSize = 30, { remainingOnly = false } = {}) {
    const sourceStamp = memorySourceStamp(agentId);
    const memory = store.readMemory(agentId);
    // 她没接住的主动独白不进画像素材（2026-10-06 修）：那些话只是伙伴自己在琢磨的东西，
    // 混进去就会被写成「我们商量过的事」「她还没定」，档案一脏，后面每条消息都踩着假来处走。
    const recent = dropUnansweredProactive(conversationMessages(store.getThread(agentId).messages)).slice(-sampleSize);
    // Hana 那边记着的「关于她的事」也带进来：那边抽出的事实和这边聊出来的印象，合起来才是一个人
    const persona = remainingOnly ? null : await getPersona(agentId);
    const facts = remainingOnly ? "" : String(persona?.files?.facts ?? "");
    // 这边还没聊过也不要紧：只要那边有关于她的事，就先起一版底稿（跟起跑线一个道理）
    if (recent.length === 0 && !facts.trim()) {
      if (remainingOnly) {
        if (memorySourceStamp(agentId) !== sourceStamp) return { updated: false, reason: "source-changed" };
        store.writeMemory(agentId, { ...store.readMemory(agentId), profile: { text: "", updatedAt: null, source: null, quarantine: null } });
        store.setPartnerSettings(agentId, { profileRefreshedAt: null });
      }
      return { updated: false, reason: "no-material" };
    }
    const partner = (await listPartners()).find((row) => row.id === agentId);
    const partnerName = partner?.name ?? agentId;
    const judgmentText = remainingOnly ? "" : longtermBlock(recallMemoryEntries(memory, recent.slice(-8).map((row) => row.text ?? "").join(" ")));
    const spec = profileSpec(remainingOnly ? "" : memory.profile.text, recent, USER_NAME, facts, partnerName, judgmentText);
    noteSummaryInput(agentId, "profile", spec.stats);
    const result = await runSummary(memoryAsker(agentId), spec);
    if (!result.ok) {
      noteMemoryFailure(agentId, "memory.profile.failed", result.reason, result.error);
      return { updated: false, reason: result.reason };
    }
    if (memorySourceStamp(agentId) !== sourceStamp) return { updated: false, reason: "source-changed" };
    if (!isProfileIdentitySafe(result.text, partnerName)) {
      store.quarantineProfile(agentId, result.text, "identity-mismatch", {
        partnerName,
        userName: USER_NAME,
        recentMessageCount: recent.length,
        factsIncluded: Boolean(facts.trim()),
      });
      diagnostics({ event: "memory.profile.rejected", agentId, reason: "identity-mismatch", partnerName });
      return { updated: false, reason: "identity-mismatch" };
    }
    store.setProfile(agentId, result.text, new Date(), {
      kind: "profile-refresh",
      partnerName,
      userName: USER_NAME,
      recentMessageCount: recent.length,
      factsIncluded: Boolean(facts.trim()),
    });
    store.setPartnerSettings(agentId, { profileRefreshedAt: new Date().toISOString() });
    diagnostics({ event: "memory.profile.ok", agentId, chars: result.text.length });
    return { updated: true, text: result.text };
  }

  const PROFILE_MIN_GAP_MS = 30 * 60 * 1000;

  /** 档案不用每句话都重写，卡个时间下限。 */
  async function maybeRefreshProfile(agentId, { force = false } = {}) {
    const last = Date.parse(store.getPartnerSettings(agentId).profileRefreshedAt ?? "") || 0;
    if (!force && Date.now() - last < PROFILE_MIN_GAP_MS) return { updated: false, reason: "throttled" };
    return refreshProfile(agentId);
  }

  /** 跨天了：给最近一个尚未收口的旧日子补一条日账，顺手更新档案。 */
  async function maybeCloseDay(agentId) {
    const rows = conversationMessages(store.getThread(agentId).messages);
    if (rows.length === 0) return { closed: false, reason: "empty" };
    const today = dayKey();
    const ledgerDays = new Set(store.readMemory(agentId).ledger.map((row) => String(row?.day ?? "")));
    const days = [...new Set(rows.map((row) => dayKey(row.at)).filter((day) => day && day !== today && !ledgerDays.has(day)))].sort();
    const lastDay = days.filter((day) => Date.now() >= (memoryRetryAt.get(`${agentId}:ledger:${day}`) ?? 0)).at(-1);
    if (!lastDay) return { closed: false, day: today, reason: days.length ? "backoff" : "up-to-date" };
    const retryKey = `${agentId}:ledger:${lastDay}`;
    const dayStamp = () => JSON.stringify(conversationMessages(store.getThread(agentId).messages).filter((row) => dayKey(row.at) === lastDay));
    const sourceStamp = dayStamp();
    const sameDay = rows.filter((row) => dayKey(row.at) === lastDay);
    if (sameDay.length === 0) return { closed: false, day: lastDay };
    const spec = dailySpec(sameDay, lastDay, USER_NAME);
    noteSummaryInput(agentId, "daily", spec.stats);
    const result = await runSummary(memoryAsker(agentId), spec);
    if (!result.ok) {
      memoryRetryAt.set(retryKey, Date.now() + 5 * 60_000);
      noteMemoryFailure(agentId, "memory.ledger.failed", result.reason, result.error);
      return { closed: false, day: lastDay, reason: result.reason };
    }
    if (dayStamp() !== sourceStamp) return { closed: false, day: lastDay, reason: "source-changed" };
    memoryRetryAt.delete(retryKey);
    store.upsertLedger(agentId, lastDay, result.text);
    diagnostics({ event: "memory.ledger.ok", agentId, day: lastDay, chars: result.text.length });
    await maybeRefreshProfile(agentId, { force: true });
    return { closed: true, day: lastDay, text: result.text };
  }

  /** 回复删除后，按剩下的聊天记录重建被清理的那一天；失败时旧摘要已清掉，不会继续引用被删内容。 */
  async function rebuildLedgerDay(agentId, day) {
    const sourceStamp = memorySourceStamp(agentId);
    const rows = conversationMessages(store.getThread(agentId).messages).filter((row) => dayKey(row.at) === day);
    // 删过消息的那一天：旧账还挂在盘上，带着被删的那几条（2026-12-06）。
    // 有旧账就在它上面删句子，其余原话保留；没有才从头写。
    const prior = (store.readMemory(agentId).ledger ?? [])
      .find((row) => String(row?.day ?? "") === String(day) && row?.revise) ?? null;
    if (!rows.length && !prior) return { updated: false, reason: "no-remaining-messages" };
    const spec = prior
      ? dailyRevisionSpec({
        day,
        priorText: String(prior.text ?? ""),
        removedTexts: Array.isArray(prior.revise?.removed) ? prior.revise.removed : [],
        messages: rows,
        userName: USER_NAME,
      })
      : dailySpec(rows, day, USER_NAME);
    noteSummaryInput(agentId, "daily", spec.stats);
    const result = await runSummary(memoryAsker(agentId), spec);
    if (!result.ok) {
      noteMemoryFailure(agentId, "memory.ledger.rebuild-after-delete.failed", result.reason, result.error);
      return { updated: false, reason: result.reason };
    }
    if (memorySourceStamp(agentId) !== sourceStamp) return { updated: false, reason: "source-changed" };
    store.upsertLedger(agentId, day, result.text);
    return { updated: true };
  }

  /** 把一条主动消息送进她那个窗（她不在也照发，显示未读）。 */
  /**
   * 这一轮要做的是一张欠她的自制表情（2026-12-02）。
   *
   * 画面照她那张参考的神态动作来，不是自己发明一个；做好了按表情发到她那儿，
   * 所以不许在这一轮里说成「已经做好」。
   */
  function stickerErrandPrompt() {
    return [
      "【这一轮你在弄答应她的那张表情包】你之前说过要给她做一版自己的表情，手上她那张就是照子。",
      "图已经在后台做了，你**不用写任何图标记**，也不用挑画面：就照你平时说话那样对她提一句你在弄这张就行。",
      "别假装已经做好，也别又把这事推给「等腾出手」。",
    ].join("\n");
  }

  async function deliverProactive(agentId, { partnerName, topic, hobby, discovery, seed, video = null, news = null, videoLoginNotice = null, photoShare = null, photoContext = null, reason = null, reasonCandidates = [], exception, followup, wakeEcho, sceneEcho, kind = "proactive", activity = null, sleepStart = "", greetingOnly = false, morningFirst = false, todoNudge = "", publicEvent = null, musicDropby = null, stillCurrent = null }) {
    const photoStamp = threadStamp(agentId);
    const videoStamp = video || videoLoginNotice ? photoStamp : null;
    await loadUserName();
    const memoryQuery = [reason?.kind === "interest" ? topic : "", reason?.text, hobby?.name, discovery?.text, seed?.title, video?.video?.title, news?.title, followup?.text, sceneEcho?.text, musicDropby?.track?.title, musicDropby?.track?.artists, timeRecallCue(new Date())]
      .filter((value) => typeof value === "string").join(" ");
    const memoryText = buildMemoryBlock(store.readMemory(agentId), { query: memoryQuery, sceneAware: true });
    // 主动开口也得是「ta 本人」在说话：跟面对面回复用同一份人格来源。
    // 以前这条路只有名字加通用口语规矩，谁开口都是同一个路人腔（实机：不同人设的
    // 伙伴发出同一句「你人嘞，溜哪儿去了嘛」）。nameFallback 与聊天那头一致：
    // 分享版里没写过人设的伙伴，至少把名字锚死。
    const persona = await getPersona(agentId);
    const personaText = renderPersona(persona, { partnerName, userName: USER_NAME, nameFallback: true });
    // 特别场景由头优先（2026-10-12）：这一轮已经带着待办、醒来回声、未回复跟进、晚安或
    // 夜间例外时，多传进来的 reason 一律不启用；低信号那一关也只跟着实际用上的那条由头走。
    const reasonAllowed = kind === "proactive"
      && !exception
      && !String(todoNudge ?? "").trim()
      && !followup
      && !wakeEcho
      && !greetingOnly;
    // 问候、回声和提醒没有使用兴趣素材：不注入、不核查，也不消耗候选库存。
    // 关系式由头（非兴趣那几种）同样不用兴趣素材：给 seed/discovery 当由头等于拿话题冒充「想找她」，
    // 所以连核查和消耗都一并关掉——兴趣那一份的种子和发现留在账上等下次。
    const interestContent = (
      // __CHAHUAHUI_DEV_ONLY__
      devForceInterest === agentId ? true :
      // __CHAHUAHUI_DEV_ONLY_END__
      !videoLoginNotice && !exception && kind === "proactive" && !String(todoNudge ?? "").trim()
      && !proactiveHasFollowup(followup) && !wakeEcho && !greetingOnly
      && !(reasonAllowed && reason && reason.kind !== "interest")
    );
    if ((video || videoLoginNotice) && !videoPartnerEnabled(agentId)) return { ok: false, reason: "video-partner-off" };
    if (videoLoginNotice) {
      const currentLogin = await videoLoginManager.status();
      if (currentLogin.episodeId !== videoLoginNotice.episodeId || !videoNoticeDue(currentLogin) || !videoPartnerEnabled(agentId)) {
        return { ok: false, reason: "video-login-notice-stale" };
      }
    }
    if (video && isListeningTogetherWith(agentId)) return { ok: false, reason: "video-together-active" };
    const shareableVideo = interestContent && video && videoPartnerEnabled(agentId) && videoQuota() ? video : null;
    // 新闻排在观察式前面（2026-10-20）：它一天最多两条、有冷却，而观察式已经限了每日一条。
    // 这样“有话想说”的名额优先给外面正在发生的事，种子和探索发现留在账上等下一次。
    const shareableNews = interestContent && !proactiveHasFollowup(followup) && !shareableVideo
      && news && localNewsCurrent(news, agentId) && newsQuota() ? news : null;
    const shareableDiscovery = interestContent && !shareableVideo && !shareableNews ? discoveryForProactiveMessage(discovery, { exception }) : null;
    const shareableSeed = interestContent && !shareableVideo && !shareableNews ? seed ?? null : null;
    const shareableHobby = shareableSeed
      ? hobby ?? { id: shareableSeed.motifId, name: shareableSeed.motifName }
      : shareableDiscovery || shareableVideo ? hobby : null;
    const searchContext = shareableDiscovery ? formatSearchContext(shareableDiscovery.results) : "";
    const now = new Date();
    const currentTimeText = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日，${spokenClock(now)}（时间戳：${zonedTimestamp(now)}）`;
    const rhythmSettings = store.getGlobalSettings();
    const userRhythm = rhythmSettings.rhythmEnabled
      ? userRhythmText(store.getThread(agentId).messages, {
          now,
          since: rhythmSettings.rhythmResetAt,
          includeStyle: rhythmSettings.rhythmStyleEnabled,
        })
      : "";
    // 开口的语气也要跟着起跑线走：熟人不能发出来像初次搭讪的话
    const knowing = store.getKnowing(agentId);
    const relationNote = relationshipNote(effectiveRelationship(knowing), knowing.relationSeed);
    const adaptationText = adaptationTextFor(agentId, knowing, now, { kind: "proactive", lifeDay: dayKey(now) });
    let contextText = "";
    // 生理期作为主动找你的由头：一个周期只给一次，给没给出去以「真的发出去」为准。
    let periodNotePending = false;
    if (!exception) {
      try {
        // 今日情境要她自己打开才带：没开就当没这回事
        if (daybookOn()) {
          const snapshot = await readDaybook(ctx);
          const today = dayKey(now);
          const decision = periodNoteDecision(store.getGlobalSettings().proactivePeriodNote, {
            day: today,
            period: daybookEntry(snapshot, "")?.period === true,
          });
          // 「窗外情境」也守同一道冷却（2026-12-12）：天气提醒那条早就有三小时口径，
          // 主动消息这条路却是每轮都把同一片天再摆一遗。她 22:03 刚说过那边没下雪，
          // 22:46 的跟进又带着「小雪轻飘」出去，于是就有了「你那边真飘起来了」。
          const ambientWeather = decideWeatherMention({
            weather: daybookEntry(snapshot, "")?.weather ?? null,
            lastState: {
              weatherLastMentionAt: store.getProactiveState(agentId).weatherLastMentionAt,
              weatherLastFactKey: store.getProactiveState(agentId).weatherLastFactKey,
            },
            now,
          });
          contextText = buildAmbientContextText(snapshot, {
            periodNote: decision.include,
            userName: USER_NAME,
            includeWeather: ambientWeather.should,
          });
          if (ambientWeather.should && ambientWeather.factKey) {
            store.setProactiveState(agentId, {
              weatherLastMentionAt: Date.now(),
              weatherLastFactKey: ambientWeather.factKey,
            });
          }
          periodNotePending = decision.include;
          const previous = store.getGlobalSettings().proactivePeriodNote;
          if (JSON.stringify(previous ?? null) !== JSON.stringify(decision.state)) {
            store.setGlobalSettings({ proactivePeriodNote: decision.state });
          }
        }
      } catch (error) {
        diagnostics({ event: "proactive.context.failed", agentId, error: describeError(error) });
      }
      // 到点待办不走背景块，它有自己的位置与语气（见 compose 的 todoLead）：
      // 背景是「她此刻在什么日子里」，这件事是「你这次为什么来找她」，两者混在一起会脱口成捎带。
    }
    let stickerText = "";
    let stickerCatalog = null;
    if (!exception) {
      try {
        const stickerIndex = await readCatalog(ctx);
        if (stickerIndex) {
          stickerCatalog = withSelfMadeStickers(agentId, learnedStickerCatalog(agentId, buildCatalog(stickerIndex, agentId)));
          stickerText = buildStickerHint(stickerCatalog);
        }
      } catch (error) {
        diagnostics({ event: "proactive.sticker-hint.failed", agentId, error: describeError(error) });
      }
    }
    // 电脑原话只当共同经历/吐槽的凭据；普通问候用已有忙闲状态，不背工作流水。
    let workfeedText = "";
    if (reasonAllowed && !publicEvent && !sceneEcho?.text && ["shared", "tease"].includes(reason?.kind) && workfeedOn()) {
      try {
        const feed = store.readWorkfeed();
        const lifeDay = dayKey(new Date());
        workfeedText = buildWorkfeedText(feed, agentId, { lifeDay, limit: 2, userName: USER_NAME })
          || buildWorkfeedText(feed, agentId, { lifeDay: "", limit: 2, userName: USER_NAME });
      } catch (error) {
        diagnostics({ event: "proactive.workfeed.failed", agentId, error: describeError(error) });
      }
    }
    // 问句额度（2026-10-06）：连着几条都留了问句，这一条就别再追问，免得像采访。
    const threadRows = store.getThread(agentId).messages;
    // 这个兴趣方向以前真说出口过什么（2026-10-30）：只给“这一轮真走种子内容”的出站段和那一次语义核查用。
    // 正文和出处都回到这位伙伴的线程里对（撤回、删除、编辑都不清 usedText，拿它当历史会复活删掉的话）；
    // 没有种子时是空的，待办、跟进、由头、招呼那些路径不查账，也不多调一次模型。
    const interestHistory = shareableSeed
      ? seedHistoryFor(store.getProactiveState(agentId).topicSeeds, shareableSeed, { now, messages: threadRows })
      : [];
    // 主动开口跟正常聊天一样，把最近这段真聊天直接送进模型请求（2026-10-19）。
    // 跟面对面的 composeReply 用同一套：先滤掉不是话的行（动作、戳、酒馆初见、硬撤回），
    // 再走同一份上下文预算（默认 24 条 / 4000 字），最后交给 threadToMessages 带上角色与时间。
    // 不另造短摘要、不只取最后一问一答，也不再把上一轮那两行摘进提示词。
    const historyWindow = splitForContext(conversationMessages(threadRows)).recent;
    const stickerLabels = stickerLabelMap({ library: readStickerLibrary(ctx.dataDir), catalog: stickerCatalog });
    const historyMessages = threadToMessages(historyWindow, historyWindow.length, {
      userName: USER_NAME,
      describeSticker: (id) => stickerLabels.get(id) ?? null,
    });
    // 主动开口也可能撞上她刚发的图：同一个记号，同一套塞法。
    // 2026-11-02：attachNativeImage 改成返回副本、不再就地改写数组，这里必须接住返回值——
    // 丢掉它的话记号会原样当字面文进提示词，ta 主动开口时看不见那张图（也0.16.0 是就地改，才没露）。
    const proactiveMessages = attachNativeImage(historyMessages, agentId);
    // 照片这一轮的依据是不是已经在模型手上：上下文里已经有那两行就不重复塞进提示词；
    // 缺了才补进去——照片不能只有一个「有依据」的开关，模型得真拿得到那段对话。
    const photoContextKnown = Boolean(photoContext)
      && historyWindow.some(row => Boolean(photoContext.userId) && row?.id === photoContext.userId)
      && historyWindow.some(row => Boolean(photoContext.assistantId) && row?.id === photoContext.assistantId);
    const recentAsks = threadRows
      .filter((row) => row.proactive && row.text)
      .slice(-3)
      .map((row) => row.text);
    const askSpent = askBudgetSpent(recentAsks, { isAsk: hasOpenHook });
    // 防重清单包含普通回复，排除撤回和非对话行；recentAsks 仍只管主动问句额度。
    const recentSentTexts = threadRows
      .filter((row) => row.role === "assistant" && !row.recalled && isSpeechMessage(row) && String(row.text ?? "").trim())
      .slice(-3)
      .map((row) => String(row.text));
    // 「已经介绍过什么」只认这位伙伴实际送出去的正文：后台的种子和探索不算，那只是备料，她还没听过。
    const introducedText = introducedTextFrom(threadRows);
    // 关系式由头的凭据到这一步才拼得全：同一位伙伴的近况正文，以及已经说过、别重复的话。
    // 公共事件不跑这一步（2026-10-24）：它手上的事实是拾光记摊的天气事件或节日名，
    // 不是“你们最近聊过什么”，让 enrichReasonContext 重拼一遍会把事实直接换掉。
    const reasonResolved = publicEvent
      ? { reason: publicEvent.reason, dropped: false }
      : enrichReasonContext(reasonAllowed ? reason : null, { sceneEcho, workfeedText, sentTexts: recentSentTexts });
    if (reasonResolved.dropped) {
      // 候选时说有凭据，到出站那一步却拿不出来（电脑那边的动静刚好没了、或只剩去重段）。
      // 这不是时机不合适，暂存的意图得留着：不标 preserveIntent，通用失败分支会把「想找你」丢掉。
      diagnostics({ event: "proactive.reason.dropped", agentId, reason: reason?.kind ?? null });
      return { ok: false, reason: "reason-context-empty", preserveIntent: true };
    }
    const sendReason = reasonResolved.reason;
    // 晨间首次联系在出站再核一次（2026-10-19）：调度那一步算的是那一刻，
    // 这一趟真要发出去时可能已经有人先联系过她了；过期就当普通的一轮，不自称首次。
    const morningFirstScene = morningFirst && isFirstProactiveOfLifeDay(store.getProactiveState(agentId).lastSentAt, now);

    // 气泡（2026-11-26）：先把「我穿什么、她穿什么、今天能不能自己换一套」算好。
    // 只算不写：真发了才记账，没发出去的一轮不动任何东西（见下面落库那一段）。
    const skinChangeBook = store.getSkinChangeBook(agentId);
    const herSkinState = syncHerSkin(agentId, now);
    const herSkin = herSkinState.herSkin;
    const mySkinBook = store.getPartnerSkinBook(agentId);
    const skinPlan = planSkinChange({
      skinBook: mySkinBook,
      moodDay: store.getTodayMood(agentId, { now, sleepHours: hoursToday(store.getPartnerSettings(agentId)?.sleep, now) }),
      changeBook: skinChangeBook,
      now,
    });
    const bubbleText = !skinPlan.allowed && !herSkinState.changed ? "" : bubbleContextText({
      mine: mySkinBook.skin ?? null,
      hers: herSkin,
      // 她换了没：变化后三天内都算「刚换」，给 ta 几轮机会，不赌在某一轮的心情上。
      hersChanged: herSkinState.changed,
      plan: skinPlan,
      herName: USER_NAME,
    });
    const spec = exception
      ? nightSpec({
          partnerName,
          userName: USER_NAME,
          personaText,
          memoryText,
          relationNote,
          adaptationText,
          worry: topic ? `${topic.title}${topic.note ? ` —— ${topic.note}` : ""}` : null,
          correction: topic?.correction ?? "",
          currentTimeText,
        })
      : kind === "farewell"
        ? farewellSpec({
            partnerName,
            userName: USER_NAME,
            personaText,
            memoryText,
            relationNote,
            adaptationText,
            currentTimeText,
            workfeedText,
            busy: activity?.at ? Boolean(activity.active) : null,
            sleepStart,
            stickerText,
          })
        : kind === "stirred"
          ? stirredSpec({
              partnerName,
              userName: USER_NAME,
              personaText,
              memoryText,
              relationNote,
              adaptationText,
              currentTimeText,
              workfeedText,
              sleepStart,
              stickerText,
            })
          : kind === "music"
            ? musicDropbySpec({
                partnerName,
                userName: USER_NAME,
                personaText,
                memoryText,
                relationNote,
                adaptationText,
                currentTimeText,
                track: musicDropby?.track ?? null,
                mode: musicDropby?.mode === "invite" ? "invite" : musicDropby?.mode === "together" ? "together" : "chat",
                candidates: Array.isArray(musicDropby?.candidates) ? musicDropby.candidates : [],
              })
            : proactiveSpec({ partnerName, userName: USER_NAME, personaText, hobby: shareableHobby, discovery: shareableDiscovery, seed: shareableSeed, interestHistory, video: shareableVideo, news: shareableNews, videoLoginNotice, memoryText, relationNote, adaptationText, searchContext, currentTimeText, followup, wakeEcho, sceneEcho, contextText, todoNudge, stickerText, userRhythmText: userRhythm, workfeedText, greetingOnly, morningFirst: morningFirstScene, askBudgetSpent: askSpent, reason: sendReason, introducedText, moodText: moodLineFor(agentId), bubbleText });

    // 照片沿用普通聊天的动作与额度；提醒、告别和新闻/视频分享不混入付费生图。
    const ordinaryProactive = kind === "proactive" && !exception && !followup && !wakeEcho && !greetingOnly
      && !String(todoNudge ?? "").trim() && !publicEvent && !shareableVideo && !shareableNews && !videoLoginNotice;
    const imageEnabled = ordinaryProactive && chatImageServiceReady && imageQuota?.available(agentId) === true;
    // 这一轮为什么轮不到照片：只报标识（哪个门槛挡的），不带任何聊天正文。
    const sceneExcludedBy = imageSceneExclusions({
      exception: Boolean(exception),
      followup: Boolean(followup),
      wakeEcho: Boolean(wakeEcho),
      greetingOnly: Boolean(greetingOnly),
      todoNudge,
      publicEvent: Boolean(publicEvent),
      video: Boolean(shareableVideo),
      news: Boolean(shareableNews),
      videoLoginNotice: Boolean(videoLoginNotice),
    });
    diagnostics({ event: "chat.image.offered", agentId, source: "proactive", enabled: imageEnabled,
      reason: imageEnabled ? "available" : kind !== "proactive" ? "message-kind"
        : sceneExcludedBy.length ? "scene-excluded"
        : !chatImageServiceReady ? "service-unavailable" : "quota-or-tier",
      excludedBy: sceneExcludedBy });
    let photoReferenceId = null;
    if (imageEnabled) {
      try { photoReferenceId = imageReferences.current(agentId)?.id || null; } catch { /* 不能凭坏参考照编脸 */ }
    }
    // 抽中生活照、但这轮生图不可用时退回普通文字主动（不能整条丢掉，那等于这一轮白等）。
    if (shouldDegradePhotoShare({ photoShare: Boolean(photoShare), imageEnabled })) {
      diagnostics({ event: "proactive.photo.skipped", agentId, reason: "image-disabled" });
      photoShare = null;
    }
    // 今日穿搭（2026-11-26）：当天定过的那套，任何自拍都要穿它，不能同一个白天换两次衣服。
    const todayLook = todayLookOf(agentId)?.look ?? "";
    const optionalPhoto = photoShare?.source === "scene" || photoShare?.source === "moment";
    const imagePromptText = musicDropby ? "" : chatImagePrompt({ enabled: imageEnabled, hasReference: Boolean(photoReferenceId), tier: store.getPartnerSettings(agentId).imageTier, shareOnly: Boolean(photoShare), optionalShare: optionalPhoto, todayLook });
    // 旧图候选：主动开口时也能翻自己以前发过的图与收藏，不只生图那一条路。
    const proactiveKeyword = keywordTokens(String([...store.getThread(agentId).messages].reverse().find((row) => row.role === "user")?.text ?? ""));
    const playContext = oldImageContext(agentId, { keyword: proactiveKeyword, learn: false });
    const oldImageText = playContext.text;
    // 待分享队列：这位伙伴自己早先备好的稿子。身份或城市变了就不再给（旧稿对不上了）。
    let currentReferenceId = "";
    try { currentReferenceId = imageReferences.current(agentId)?.id ?? ""; } catch { currentReferenceId = ""; }
    const pendingCity = effectiveCityFor(agentId);
    const pendingShares = dropStalePendingShares(store.getPendingShares(agentId), {
      referenceId: currentReferenceId,
      cityCode: String(pendingCity.code ?? ""),
      // 城市插画要求她自己开着插画与同城发现；关掉后这类旧稿不再适用。
      cityIllustration: pendingCity.illustrations === true && pendingCity.discoveries === true,
      sourceStates: pendingShareSourceStates(playContext.metas, store.getThread(agentId).messages),
    });
    // 身份或城市变了：旧稿当场作废，不留在队列里。
    if (pendingShares.length !== store.getPendingShares(agentId).length) store.savePendingShares(agentId, pendingShares);
    const pendingShareIds = new Map(pendingShares.map((row) => [row.attachmentId, row.kind]));
    // 存货主动（2026-11-27）：这一轮是专程来送图的，候选放宽、指令提到最前。
    const isStockOutreach = reason?.kind === "stock";
    // 照片主动（2026-12-02）：这一轮先用手头留着的图，没有合适的才现拍。
    const photoFirst = photoShare?.source === "moment";
    const stockPick = selectPendingShareCandidates(pendingShares, {
      keyword: proactiveKeyword,
      limit: isStockOutreach || photoFirst ? 4 : 3,
      preferStickers: photoFirst,
    });
    const pendingShareText = formatPendingShareCandidates(stockPick.rows, { preferStickers: photoFirst });
    const stockLead = isStockOutreach
      ? [
        "【这一轮就为了一张存货】你手上有几张早先备好的图一直没送出去。这一轮是专程来把其中一张给她看的。",
        "挑最贴她最近状态、或贴得上你们最近那句话的那张，配一句自然的话，用 [旧图:{\"id\":\"img_xxx\",\"as\":\"image\"}] 挂上。",
        "不要说成刚刚拍的，也不要向她提库存、存货、备稿这类系统词。",
        "真的一张都对不上，就写普通文字，不用硬发。",
      ].join("\n")
      : "";
    // 存货积压提醒（2026-11-27）：库存不拿出来用，备了也是白备。
    // 只陈述事实（多少张、最老几天、备不进新的），发不发仍由它自己定。
    const pendingStockText = pendingStockNudge(pendingShares);
    if (pendingStockText) diagnostics({ event: "pending-share.stock.nudge", agentId, count: pendingShares.length, full: pendingShares.length >= PENDING_SHARE_CAP });
    // 照片依据真到模型手上：上下文里没有那两行，就把这段最近聊天明写进照片提示词。
    // 街景自拍换一套提示词：这一轮要的是「人在真实的街上拍的这张」。
    const streetView = photoShare?.source === "street" ? photoShare.street ?? null : null;
    const cityIllustration = photoShare?.source === "city-illustration" ? photoShare.illustration ?? null : null;
    const isOutfitShare = photoShare?.source === "outfit";
    // 欠她那张自制表情（2026-12-02）：动作参考在前、角色参考在后，跟聊天里当场做同一条路。
    const stickerErrandSource = photoShare?.source === "sticker-errand" ? photoShare.sticker ?? null : null;
    // 候选画面（2026-11-28）：主动这一轮也让她挑编号，不用现场发明画面。
    // 系统已经定好画面的那几种（真实街景自拍、城市插画、今日穿搭）：画面不用她写，
    // 挑一下表示「就这张」就行。
    const proactivePhotoCandidates = photoShare
      ? buildProactiveCandidates({
        streetScene: streetView, illustration: cityIllustration, look: photoShare.look ?? "", todayLook,
        userText: photoContext?.userText ?? "", assistantText: photoContext?.assistantText ?? "",
        city: effectiveCityFor(agentId)?.city ?? "", hasReference: Boolean(photoReferenceId), limit: 3,
        maskNames: [partnerName, USER_NAME].filter(Boolean),
        // 想你了这类只给能出本人的画面；静物空景跟“想你”配不上。
        selfOnly: photoShare?.selfOnly === true,
        now,
      })
      : [];
    const photoShareText = streetView
      ? streetViewPhotoPrompt({ city: streetView.city })
      : cityIllustration ? cityIllustrationPrompt(cityIllustration, { self: Boolean(photoReferenceId) })
        // 今日穿搭：这一轮要的是「今天穿的这身」，拍法靠局部和随手拍。
        : isOutfitShare ? outfitPhotoPrompt({ look: photoShare.look ?? null, hasReference: Boolean(photoReferenceId) })
          // 欠她那张表情包：画面照她那张的动作来，不是随便拍一张。
          : stickerErrandSource ? stickerErrandPrompt()
          : photoShare ? photoSharePrompt({ hasReference: Boolean(photoReferenceId), context: photoContextKnown ? null : photoContext, standalone: !photoContext, todayLook, candidates: proactivePhotoCandidates, selfOnly: photoShare?.selfOnly === true }) : "";
    const lockedCandidateText = (streetView || cityIllustration || isOutfitShare) && proactivePhotoCandidates.length
      ? formatPhotoCandidates(proactivePhotoCandidates, { locked: true })
      : "";
    const photoShareTextFull = [photoShareText, lockedCandidateText].filter(Boolean).join("\n\n");
    if (photoShare) diagnostics({ event: "proactive.photo.context", agentId, inHistory: photoContextKnown, age: photoContext ? Date.now() - Date.parse(photoContext.at ?? "") : null });
    let raw = "";
    try {
      // 主动来找这一路同样得报出当前佩戴结果：ta 得知道「自己现在是什么状态」才谈得上换。
      // 还要告诉它戴了多久、今天的账跟牌子还贴不贴（2026-12-07）：不说，它就没理由摘。
      const badgeSettings = store.getPartnerSettings(agentId);
      const badgeHint = badgeGuide({
        current: badgeSettings.badge,
        since: badgeSinceFor(agentId),
        moodDay: moodDayFor(agentId),
      });
      const places = lifePlacesPrompt({ ...store.getGlobalSettings(), lifeCity: effectiveCityFor(agentId).city });
      const herStatusText = userStatusLine();
      if (ordinaryProactive || shareableVideo || videoLoginNotice) {
        // 普通主动消息与视频分享都由伙伴聊天模型出声，留足照片标记的输出空间。
        const catalog = await ctx.models.list();
        // 主动这一路也走降级链（2026-12-04）：以前这里只取链上第一档，那一档调不动整轮就哑了。
        // 实机是给伙伴指定的 DeepSeek 429，主动那轮连「要不要发图」都没走到，照片机会白扣。
        // 顺序跟主聊天同一套：伙伴指定 > 全局指定 > 伙伴自己的默认 > 宿主焦点，前一档不通换下一档。
        const modelChain = resolveModelChain(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
          globalRef: store.getGlobalSettings().model, agentRef: await agentDefaultModel(agentId) });
        const choice = modelChain[0] ?? null;
        if ((shareableVideo || videoLoginNotice) && (!videoPartnerEnabled(agentId) || threadStamp(agentId) !== videoStamp || focusCompanion.active()
          || (shareableVideo && !videoQuota()))) return { ok: false, reason: "video-stale" };
        // 照片机会抽中了：把“这轮就是发图”放到提示词最前。
    // 之前只靠中段那段“可以考虑发图”，后面还紧跟着一句“不必硬凑”，
    // 模型基本都选了省事的那条（2026-11-27 实机：四次机会一次标记都没写）。
    const photoLead = photoShare
      ? (photoShare.source === "sticker-errand"
        // 欠她的那张表情包（2026-12-02）：这一轮就是来交这件东西的。
        ? [
          "【这一轮你就是来交那张表情包的】别的事都可以放一放。",
          "图已经在后台做了，这一轮不用写图标记、不用挑画面；就提一句你在弄这张。",
          "别假装已经做好。",
        ].join("\n")
        : photoShare.source === "moment"
        // 照片主动（2026-12-02）：这一轮的由头就是这张图。素材已经让位，
        // 再不写标记，这条消息就变成空口一句找话。
        ? [
          "【这一轮你带着一张图来找她】别的没什么事，你就是想给她看样东西。",
          "先看你手头留着的那些（下面【你之前留的图】里列着）：有贴得上你此刻想说的、或者贴得上她最近状态的，就发那一张，写 [旧图:{\"id\":\"img_xxx\",\"as\":\"image\"}]；是你自己做的表情就写 as:\"sticker\"，头一回发，可以顺口一句是你自己弄的，像给她看个新鲜东西。",
          "手头一张都不合适，或者你确实有幅眼前的画面想给她看，才现拍：从下面候选里挑个编号，写 [生图:{\"pick\":编号}]；候选里若有一张「你画的一张」，那是你刻意创作的，画就画，别把它说成实拍。",
          "照片在后台拍，别假装已经到了。这一轮最多一张图，旧图和现拍别一起发；真没什么可给的，说一句也就够了。",
        ].join("\n")
        : [
          "【这一轮你带着一张图来找她】照片机会已经抽中：有真正想给的画面就写标记（挑上面一个编号就写 [生图:{\"pick\":编号}]，或者自己写画面）。",
          "图在后台生成，好了会作为另一条消息发到她那儿：你这一轮就开口说话，别假装图已经到了。",
          "话里给这张图留个位置：说清你为什么现在想给她看（刚看到什么、正在做什么、忽然想到谁），让图和话是一件事；配文和图说的是同一件事。",
          "可以是一张真实的生活照，也可以是你刻意创作的一张（涂鸦、插画、视觉笑话）——画就画，别把它说成刚拍的真实经历。实在没有值得给的画面，就只说话，这一轮不是非出图不可。",
        ].join("\n"))
      : "";
    const systemPrompt = withNamePlate([photoLead, stockLead, spec.systemPrompt, places, badgeHint, herStatusText, imagePromptText, photoShareTextFull, oldImageText, pendingShareText, pendingStockText].filter(Boolean).join("\n\n"), partnerName);
        const generate = async (prompt, userText, maxTokens, options = {}) => {
          const turnMessages = options.messages ?? [...proactiveMessages, { role: "user", content: userText }];
          const attempts = modelChain.length ? modelChain : [null];
          let failure = null;
          for (let index = 0; index < attempts.length; index += 1) {
            const candidate = attempts[index];
            try {
              const out = await generateReply(ctx, {
                systemPrompt: prompt,
                messages: turnMessages, diagnostics, maxTokens,
                modelRef: candidate ? { provider: candidate.provider, model: candidate.model } : null, catalog,
                // 第一档给一次快重试，再不行就换档：主动消息拖太久就没意义了。
                retryDelaysMs: index === 0 ? [1500] : [],
                allowUtilityFallback: false,
                usageTag: { agentId, kind: "proactive" },
              });
              if (index > 0) {
                diagnostics({ event: "proactive.model.degrade", agentId,
                  from: modelKey(attempts[index - 1]), to: modelKey(candidate) });
              }
              return out.text;
            } catch (error) {
              if (error?.code !== "MODEL_UNAVAILABLE") throw error;
              failure = error;
              diagnostics({ event: "proactive.model.unavailable", agentId, kind: error.kind ?? "provider",
                model: error.model ?? (candidate ? modelKey(candidate) : null), attempt: index + 1, of: attempts.length });
            }
          }
          throw failure ?? new Error("模型这会儿用不了");
        };
        raw = shareableVideo || videoLoginNotice ? await generate(systemPrompt, spec.userText, 1800)
          : await askVoice(systemPrompt, spec.userText, 1800, agentId, "proactive", {
            generate, messages: [...proactiveMessages, { role: "user", content: spec.userText }],
          });
      } else {
        const background = musicDropby ? [spec.systemPrompt, badgeHint, herStatusText] : [spec.systemPrompt, places, badgeHint, herStatusText, imagePromptText];
        raw = await askVoice(withNamePlate(background.filter(Boolean).join("\n\n"), partnerName), spec.userText, 300, agentId, "proactive",
          { messages: [...proactiveMessages, { role: "user", content: spec.userText }] });
      }
    } catch (error) {
      diagnostics({ event: "proactive.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "threw" };
    }
    if (followup?.read && String(raw ?? "").trim() === "[戳]") {
      await deliverAction(agentId, { partnerName, from: "partner" });
      return { ok: true, action: "poke" };
    }
    if (followup?.read && isNoReply(String(raw ?? "").trim())) {
      diagnostics({ event: "proactive.silent", agentId, reason: "read-followup" });
      return { ok: false, reason: "silent" };
    }
    // 主动轮只取用，不以自己的新独白给共同梗续证据；协议仍须剥净。
    const oldImage = parseOldImageProtocol(extractSharedPlay(raw, playContext.book, [], []).text);
    const chatPhoto = parseChatImage(oldImage.text);
    // 旧图与生图撞上时旧图优先：只要出现过旧图标记（哪怕是坏的），这一轮就不生图。
    // 她挑的是候选编号：画面由系统按这一轮的候选表补齐；编号对不上就当她没挑。
    let photoRequest = oldImage.status !== "none" ? null : chatPhoto.request;
    if (photoRequest?.pick) {
      const picked = resolvePhotoPick(photoRequest, proactivePhotoCandidates);
      if (!picked) {
        diagnostics({ event: "chat.image.pick.invalid", agentId, source: "proactive", pick: photoRequest.pick });
        photoRequest = null;
      } else {
        photoRequest = picked;
      }
    }
    diagnostics({ event: "chat.image.parsed", agentId, source: "proactive", status: chatPhoto.status });
    diagnostics({ event: "chat.oldimage.parsed", agentId, source: "proactive", status: oldImage.status });
    // 旧图这一关先过：坏协议、发不出去的旧图，整轮安全收手——
    // 不改徽章、不出声、不落库，也不发空头配文。
    let oldImagePrepared = prepareOldImage(agentId, oldImage.request, { messages: store.getThread(agentId).messages, playBook: playContext.book, pendingIds: pendingShareIds });
    if (oldImage.status === "invalid" || (oldImage.request && !oldImagePrepared.ok)) {
      diagnostics({ event: "proactive.oldimage.rejected", agentId, status: oldImage.status, reason: oldImagePrepared.reason ?? "invalid-protocol" });
      return { ok: false, reason: "silent" };
    }
    const badgeMarker = parseBadgeMarker(chatPhoto.text);
    const moodTextAfterBadge = badgeMarker.found
      ? [badgeMarker.before, badgeMarker.after].filter(Boolean).join("\n")
      : chatPhoto.text;
    // 主动这条只说 ta 自己记的那笔；不拿她旧话里的关心重复算一次。
    const moodMarker = parseMoodMarker(moodTextAfterBadge);
    const badgeLessRaw = moodMarker.found
      ? [moodMarker.before, moodMarker.after].filter(Boolean).join("\n")
      : moodTextAfterBadge;
    applyBadgeWear(agentId, badgeMarker);
    // 气泡换装（2026-11-26）：标记先摘下来，只认今天真放权的那几套。
    // 没放权、或者挑了一套不在候选里的，就当作没这回事：正文照发，标记一律剥净。
    const skinMarker = parseSkinChange(badgeLessRaw);
    const skinPick = skinMarker.skinId && skinPlan.allowed && skinPlan.pool.some((row) => row.id === skinMarker.skinId)
      ? skinMarker.skinId
      : null;
    if (skinMarker.skinId && !skinPick) {
      diagnostics({ event: "bubble.change.rejected", agentId, skinId: skinMarker.skinId, reason: skinPlan.allowed ? "not-in-pool" : skinPlan.reason });
    }
    const marker = parseStickerMarker(skinMarker.text);
    const markerlessRaw = marker.keyword
      ? [marker.before, marker.after].filter(Boolean).join("\n")
      : skinMarker.text;
    const text = cleanVoice(markerlessRaw, "voice");
    // 普通主动跟进没有执行邀请的权限，不能拿一条文字冒充卡片。
    if (unconfirmedInvite('', text) || /邀请卡?(?:已经|都)?(?:发|送)(?:出去|过去|给你)?[了啦咯]/u.test(text)) {
      diagnostics({ event: 'music.together.proactive.unconfirmed', agentId });
      return { ok: false, reason: 'unconfirmed-invite' };
    }
    if (videoLoginNotice && isNoReply(text)) {
      const currentLogin = await videoLoginManager.status();
      if (currentLogin.episodeId !== videoLoginNotice.episodeId || !videoNoticeDue(currentLogin) || !videoPartnerEnabled(agentId)) {
        return { ok: false, reason: "video-login-notice-stale" };
      }
      store.setGlobalRuntime({ videoLoginNotice: { episodeId: videoLoginNotice.episodeId || "expired", offeredAt: new Date().toISOString() } });
      return { ok: false, reason: "video-login-notice-silent" };
    }
    if (shareableVideo && isNoReply(text)) {
      // 明确不想分享才冷却；生成失败或旧稿被门禁作废不消耗这次候选。
      store.saveVideoBook(agentId, offerVideoCandidate(store.getVideoBook(agentId), shareableVideo.id));
      return { ok: false, reason: "video-not-shared" };
    }
    // 安静收尾是所有主动由头共用的协议：提示词里到处写着「只想得出旧话就只输出[不回]」，
    // 只认 followup 那一条就会把标记当正文发出去（2026-11-05 实机：shared 由头冒出 [不回]）。
    if (isNoReply(text)) {
      diagnostics({ event: "proactive.silent", agentId, reason: "no-reply-marker" });
      return { ok: false, reason: "silent" };
    }
    if (!exception && kind === "proactive" && !String(todoNudge ?? "").trim() && isNighttimeSleepQuestion(text, now)) {
      diagnostics({ event: "proactive.sleep-check-skipped", agentId });
      return { ok: false, reason: "nighttime-sleep-check" };
    }
    if (photoRequest && !imageEnabled) return { ok: false, reason: "image-disabled" };
    // 照片候选不是硬性出图（2026-11-15）：模型给了普通文字就按普通主动发出去，
    // 别因为“这一轮本来想拍照”把整轮丢掉——那是白等一场。只有协议写坏才当这一轮不成：
    // 坏标记不能当正文发，也不能触发生图。
    if (streetView && photoRequest && !photoRequest.self) return { ok: false, reason: "photo-declined" };
    // 「想你了」那一轮只配本人出镜：模型自己写了一张静物/风景，不算数——
    // 把这张图退掉，只留正文（她想看的是人，不是那瓶花）。
    if (photoShare?.selfOnly && photoRequest && !photoRequest.self) {
      diagnostics({ event: "proactive.photo.skipped", agentId, reason: "affection-needs-self-static" });
      photoRequest = null;
    }
    if (photoShare && photoRequest && chatPhoto.status === "invalid") {
      diagnostics({ event: "proactive.photo.skipped", agentId, reason: "invalid-marker" });
      return { ok: false, reason: "photo-declined" };
    }
    if (photoShare && photoRequest) {
      const previousPhotos = threadRows.filter(row => row.role === "assistant" && !row.recalled && row.attachment?.description)
        .slice(-6).map(row => ({ ...row, text: row.attachment.description }));
      if (isRepeatedPhrasing(previousPhotos, chatPhoto.request.prompt, { now: Date.now() }).repeated) {
        diagnostics({ event: "proactive.photo.skipped", agentId, reason: "repeat-image" });
        return { ok: false, reason: "repeat-image" };
      }
    }
    // 有货先发货（2026-12-06）：池子是主图库，现拍是缺货才走的备用入口。
    // 这一轮要点图时，先看池里有没有对得上的；实机 21:05 就是池里躺着同城插画，
    // 却从头重画一张，正撞上生图额度 429，先说了一句「给你看一眼」，图却没出来。
    // 走旧图那条路才进得了聊天、出得了池子、记得上账，所以在 photoRequest 这里换掉它。
    // 要拍自己时不用存货顶：那得是本人出镜。
    if (photoRequest && photoShare && !photoShare.selfOnly && photoShare.source !== "sticker-errand") {
      const stockId = pickStockPhotoForShare(agentId, {
        ...photoShare,
        city: String(cityIllustration?.city ?? streetView?.city ?? photoShare.city ?? ""),
        keyword: proactiveKeyword,
      });
      if (stockId) {
        const stock = prepareOldImage(agentId, { id: stockId, as: "image" }, {
          messages: store.getThread(agentId).messages,
          playBook: playContext.book,
          pendingIds: pendingShareIds,
        });
        if (stock.ok) {
          oldImagePrepared = stock;
          photoRequest = null;
          diagnostics({ event: "proactive.photo.stock.used", agentId, attachmentId: stockId, source: String(photoShare.source ?? "") });
        } else {
          diagnostics({ event: "proactive.photo.stock.rejected", agentId, attachmentId: stockId, reason: stock.reason ?? "" });
        }
      }
    }
    const imageOnlyReply = (Boolean(photoRequest) || oldImagePrepared.ok) && !text && !marker.keyword;
    if (!isUsableVoice(text) && !marker.keyword && !imageOnlyReply) {
      diagnostics({ event: "proactive.empty", agentId, rawHead: String(raw ?? "").slice(0, 160) });
      return { ok: false, reason: "empty" };
    }
    // 无正文的纯表情或有效纯照片可跳过正文内容关；有配文时，图不能替文字走后门。
    const stickerOnlyReply = isStickerOnlyReply({ keyword: marker.keyword, text })
      || (oldImagePrepared.ok && oldImagePrepared.as === "sticker" && !String(text ?? "").trim());
    if (!stickerOnlyReply && !imageOnlyReply && isLowSignalProactive(text, { reason: sendReason })) {
      diagnostics({ event: "proactive.low-signal", agentId, head: text.slice(0, 40) });
      return { ok: false, reason: "low-signal" };
    }
    if (!stickerOnlyReply && !imageOnlyReply && isAbstractOnlyProactive(text, { topic })) {
      diagnostics({ event: "proactive.abstract-only", agentId, topic: topic?.title ?? null, head: text.slice(0, 40) });
      return { ok: false, reason: "abstract-only" };
    }
    // 出口兜底：同一句话别换个说法再发一遍。
    // 探索角度另由短期发现索引避重；这里仅挡最近几条成品消息的近似复述。
    // 普通回复也参与判重，与提示词清单使用相同过滤口径。
    const saidRecently = store.getThread(agentId).messages
      .filter((row) => row.role === "assistant" && !row.recalled && isSpeechMessage(row) && String(row.text ?? "").trim())
      .slice(-6);
    const repeat = isRepeatedPhrasing(saidRecently, text, { now: Date.now() });
    if (repeat.repeated) {
      diagnostics({
        event: "proactive.repeat",
        agentId,
        score: Number(repeat.score.toFixed(3)),
        head: text.slice(0, 40),
      });
      return { ok: false, reason: "repeat-phrasing" };
    }
    let newsReviewed = false;
    if (text && needsClarityReview({ seed: shareableSeed, discovery: shareableDiscovery, news: shareableNews, exception, kind, todoNudge, followup, greetingOnly, wakeEcho })) {
      const clarity = await reviewProactiveClarity({
        text, seed: shareableSeed, discovery: shareableDiscovery, news: shareableNews, interestHistory,
        sharedContext: JSON.stringify({
          currentTime: currentTimeText,
          conversationMemory: memoryText,
          samePartnerComputerConversation: workfeedText,
          environmentFactsNotSharedExperience: contextText,
          recentScene: sceneEcho ?? null,
          recentMessages: store.getThread(agentId).messages.slice(-12).map(row => ({ at: row.at, role: row.role, text: row.text })),
        }),
        ask: askCheap,
      });
      if (!clarity.ok) {
        persistClarityRejection(store, agentId, clarity, { seed: shareableSeed, discovery: shareableDiscovery, news: shareableNews });
        diagnostics({ event: "proactive.clarity-skipped", agentId, seedId: shareableSeed?.id ?? null, discoveryId: shareableDiscovery?.id ?? null, newsId: shareableNews?.id ?? null, reason: clarity.reason });
        return { ok: false, reason: "clarity-skipped" };
      }
      newsReviewed = Boolean(shareableNews);
    }
    // 委托（2026-11-28）：主动发消息也不等图。
    // 她这一轮先开口（正文里不出现“给你看看”这类空头承诺），照片在后台拍，
    // 拍好了随后作为另一条消息送到。
    let commissioned = null;
    if (stickerErrandSource) {
      // 欠她那张表情包不靠模型想起来写标记：她点的这张，系统直接开工，模型只管配那句话。
      // 实机（2026-12-02 12:59）：主动那轮已抽中欠条，模型却只回了「我这张表情还没弄出来」，一张图都没做。
      const design = stickerDesignFromReply(chatPhoto.request?.self ? chatPhoto.request.prompt : "", text) || photoShare.stickerDesign;
      commissioned = await commissionPhoto(agentId, { prompt: stickerDraftPrompt(design), self: true }, {
        caption: String(text ?? "").trim(),
        sticker: stickerErrandSource,
        meta: {
          proactiveKind: kind,
          proactiveExpression: "",
          photoScene: { key: photoShare?.key ?? "", source: "sticker-errand" },
          stickerErrandAt: String(photoShare?.errandAt ?? ""),
        },
      });
      if (commissioned?.commission) {
        const prev = store.getProactiveState(agentId).selfSticker ?? null;
        const sameDay = String(prev?.day ?? "") === dayKey(now);
        store.setProactiveState(agentId, { selfSticker: { at: new Date().toISOString(), day: dayKey(now), count: (sameDay ? Number(prev?.count) || 0 : 0) + 1 } });
        diagnostics({ event: "proactive.sticker.errand.commissioned", agentId });
      }
    } else if (photoRequest) {
      const photoScene = streetView
        ? { kind: "street", street: { city: streetView.city, lifeCityCode: streetView.lifeCityCode, referenceId: photoReferenceId, path: streetView.path, scene: streetView.scene } }
        : cityIllustration ? { kind: "illustration", illustration: cityIllustration }
          : isOutfitShare ? { kind: "outfit" }
            : null;
      diagnostics({ event: "proactive.photo.commission.scene", agentId, photoShareSource: String(photoShare?.source ?? ""), hasCityIllustration: Boolean(cityIllustration), hasStreetView: Boolean(streetView), isOutfitShare: Boolean(isOutfitShare) });
      commissioned = await commissionPhoto(agentId, photoRequest, {
        caption: String(text ?? "").trim(),
        // 系统定好的画面（真实街景自拍、城市插画、今日穿搭）原样带过去，后台照它重建。
        scene: photoScene,
        // 由头与分类跟着图一起过去：图是随后才送到，但这条当初属于哪一类不能丢。
        meta: {
          proactiveKind: kind,
          proactiveExpression: photoShare ? "photo" : "",
          photoScene: streetView ? { key: photoShare?.key ?? "", source: "street", city: streetView.city }
            : cityIllustration ? { key: photoShare?.key ?? "", source: "city-illustration", city: cityIllustration.city }
              : photoShare ?? null,
          streetView: streetView ? {
            city: streetView.city, title: streetView.scene?.title ?? "", author: streetView.scene?.author ?? "",
            license: streetView.scene?.license ?? "", licenseName: streetView.scene?.licenseName ?? "",
            licenseUrl: streetView.scene?.licenseUrl ?? "", descriptionUrl: streetView.scene?.descriptionUrl ?? "",
          } : null,
          cityIllustration: cityIllustration ? { city: cityIllustration.city, title: cityIllustration.title, url: cityIllustration.url, label: "城市插画" } : null,
        },
      });
    }
    const commissionedText = commissioned?.commission
      ? (stickerErrandSource
        ? stickerOpeningText(String(text ?? "").trim())
        : commissionOpeningText({ caption: String(text ?? "").trim() }))
      : (photoRequest && hasImagePromise(text) ? String(commissioned?.fallback ?? "") : "");
    const replyText = marker.keyword
      ? [commissionedText || text, `[表情:${marker.keyword}]`].filter(Boolean).join("\n")
      : (commissionedText || text);
    const composed = await composeBubbles(agentId, replyText, {
      maxBubbles: 4,
      history: store.getThread(agentId).messages,
    });
    let bubbles = [...composed.bubbles];
    if (oldImagePrepared.ok) {
      if (oldImagePrepared.as === "sticker") {
        bubbles.push(encodeStickerBubble(oldImagePrepared.id));
      } else {
        touchAttachment(oldImagePrepared.meta);
      }
    }
    if (bubbles.length === 0 && !photoRequest && !oldImagePrepared.attachment) return { ok: false, reason: marker.keyword ? "sticker-unavailable" : "no-bubbles" };
    if (shareableVideo) {
      // 分享这一段由系统给：真人点 B 站「分享」拿到的就是「【标题-哔哩哔哩】 短链」，
      // 让模型自己写只会写成一条裸链接（而且它没能力生成短链，也不该编）。
      // 位置每次掷一次（2026-10-22）：有时先说两句再补链接，有时先甩卡片再补话。
      const linkFirst = Math.random() < 0.5;
      const shareCount = shareableVideo.video.shareText ? 1 : 0;
      bubbles = arrangeShareBubbles(bubbles, shareableVideo.video, { linkFirst });
      diagnostics({
        event: "video.share.card", agentId, videoId: shareableVideo.id, linkFirst,
        droppedBubbles: composed.bubbles.length - (bubbles.length - shareCount),
      });
    }
    if (shareableVideo && !hasVideoShareLink(visibleTextOf(bubbles), shareableVideo.video)) {
      return { ok: false, reason: "video-link-lost" };
    }
    // 新闻的稿子发出去之前再核一遍：配额、伙伴开关、这条是不是还在池子里。
    // 跟视频同一个道理——中间可能已经过了一轮，天也可能已经换了。
    if (shareableNews?.url) {
      if (!text) return { ok: false, reason: "news-empty" };
      if (!newsReviewed) return { ok: false, reason: "news-unreviewed" };
      // 出处一律由系统附：提示词里就说了「链接不用你写」，模型于是不写标题也不写链接。
      // 原来只有同城发现会附，普通资讯就成了一段没头没尾的吐槽（2026-11-28 实机：
      // 她只看到一句「这话摆得也太直了」，根本不知道在说哪件事）。
      const kept = bubbles.filter(bubble => !/https?:\/\//iu.test(bubble)).slice(0, 3);
      bubbles = [...kept, newsShareBubble(shareableNews)].filter(Boolean);
      if (bubbles.length < 2) return { ok: false, reason: "news-empty" };
    }
    if (shareableNews && (!localNewsCurrent(shareableNews, agentId) || !newsQuota() || !store.getProactiveState(agentId).newsBook
      || !normalizeNewsBook(store.getProactiveState(agentId).newsBook).items.some((row) => row.id === shareableNews.id && !row.sharedAt && !row.rejectedAt))) {
      diagnostics({ event: "news.share.stale", agentId, newsId: shareableNews.id });
      return { ok: false, reason: "news-stale" };
    }

    const cityIllustrationStillCurrent = (source) => {
      try {
        const city = effectiveCityFor(agentId);
        const localCity = activeCityDiscovery(agentId);
        const candidate = pickCityIllustration({
          enabled: city.illustrations === true,
          authorized: city.discoveries === true,
          city: city.city,
          cityCode: city.code,
          localKey: localCity?.key,
          items: normalizeNewsBook(store.getProactiveState(agentId).newsBook).items,
        });
        return Boolean(candidate && candidate.url === source?.url && candidate.title === source?.title
          && String(city.code ?? "") === String(source?.cityCode ?? ""));
      } catch { return false; }
    };
    // 街景那一路还要多核几道：城市没换、授权没关、参考照没换、素材还在。
    const streetStillCurrent = (street) => {
      try {
        const city = effectiveCityFor(agentId);
        if (normalizeLifeCity(city.city) !== normalizeLifeCity(street?.city ?? "")) return false;
        if (String(city.code ?? "") !== String(street?.lifeCityCode ?? "")) return false;
        if (normalizeStreetViewConsent(city.streetView) !== true) return false;
        if (imageReferences.view(agentId).currentId !== street?.referenceId) return false;
        return Boolean(street?.path) && fs.existsSync(street.path);
      } catch { return false; }
    };
    const photoStillCurrent = () => {
      try {
        const global = store.getGlobalSettings(), partner = store.getPartnerSettings(agentId);
        const gate = autonomousGateNow(agentId, "proactive");
        return threadStamp(agentId) === photoStamp && !hasReplyInFlight(agentId)
          && global.rhythmProactiveEnabled === true && partner.proactiveEnabled !== false
          && global.imageTier !== "off" && partner.imageTier !== "off"
          && gate.ok && !gate.exception
          && (!photoRequest?.self || imageReferences.view(agentId).currentId === photoReferenceId)
          && (!streetView || streetStillCurrent(streetView))
          && (!cityIllustration || cityIllustrationStillCurrent(cityIllustration));
      } catch { return false; }
    };
    // 先过正文、去重和语义关再花额度。失败不投递空头配文，也不重试原生图请求。
    // 旧图与生图撞上时旧图优先：不真的生图。
    // 委托模式下这里不再同步等图：图在后台拍，主动消息先发。
    const preparedImage = commissioned
      ? { attachment: null, fallback: "", stale: false }
      : await prepareChatImage(agentId, null, { stillCurrent: photoStillCurrent, street: streetView, illustration: cityIllustration, purpose: streetView ? "street" : cityIllustration ? "illustration" : isOutfitShare ? "outfit" : "proactive" });
    if (preparedImage.stale) return { ok: false, reason: "stale" };
    // 生图没成：已经写好的正文若本身就是完整一段、也没预告这张图，就当普通主动发出去；
    // 说过「给你看看」这类空头承诺的仍旧整条不发（2026-11-23）。
    // 委托已经登记的除外：她这一轮先开口，图随后自己来。
    const textOnlyAfterImage = Boolean(photoRequest) && !preparedImage.attachment
      && Boolean(String(replyText ?? "").trim()) && !hasImagePromise(replyText);
    if (photoRequest && !preparedImage.attachment && !textOnlyAfterImage && !commissioned?.commission) return { ok: false, reason: "image-unavailable" };
    if (textOnlyAfterImage) diagnostics({ event: "proactive.photo.text-only", agentId });
    const replyAttachment = preparedImage.attachment ?? oldImagePrepared.attachment ?? null;
    let preparedVoice = await prepareVoice(agentId, text, { kind: "proactive", hasPhoto: Boolean(replyAttachment) });
    if (preparedVoice.reason === "cancelled") {
      diagnostics({ event: "proactive.cancelled", agentId });
      return { ok: false, reason: "stale" };
    }
    if (preparedVoice.reason === "stale") {
      diagnostics({ event: "voice.stale-fallback", agentId, kind: "proactive" });
      preparedVoice = null;
    }
    // 先完成可能等待网络的登录复核，再同步核门禁并落消息，避免await后放出旧稿。
    const finalVideoLogin = videoLoginNotice ? await videoLoginManager.status() : null;
    if ((shareableVideo || videoLoginNotice) && (!videoPartnerEnabled(agentId)
      || (shareableVideo && (!videoQuota() || isListeningTogetherWith(agentId))) || store.getGlobalSettings().rhythmProactiveEnabled !== true
      || store.getPartnerSettings(agentId).proactiveEnabled === false || !autonomousGateNow(agentId, "proactive").ok
      || focusCompanion.active() || threadStamp(agentId) !== videoStamp || hasReplyInFlight(agentId)
      || (shareableVideo && !store.getVideoBook(agentId).pending.some((row) => row.id === shareableVideo.id && row.context === shareableVideo.context))
      || (videoLoginNotice && (finalVideoLogin.episodeId !== videoLoginNotice.episodeId || !videoNoticeDue(finalVideoLogin))))) {
      releaseVoiceGeneration(preparedVoice);
      diagnostics({ event: "video.share.stale", agentId, videoId: shareableVideo?.id ?? null });
      return { ok: false, reason: "video-stale" };
    }
    if (preparedImage.attachment && !photoStillCurrent()) {
      removeAttachment(preparedImage.attachment.id);
      releaseVoiceGeneration(preparedVoice);
      return { ok: false, reason: "stale" };
    }
    if (!localNewsCurrent(shareableNews, agentId)) {
      if (preparedImage.attachment) removeAttachment(preparedImage.attachment.id);
      releaseVoiceGeneration(preparedVoice);
      return { ok: false, reason: "news-stale" };
    }
    // 合听那条路的旧稿防线（2026-12-05）：模型跑得久，出站前再核一次这一场和这一首；
    // 中间散了、停了或换了歌，这条就不发，也不记成「这场说过了」。
    if (typeof stillCurrent === "function" && stillCurrent() === false) {
      if (preparedImage.attachment) removeAttachment(preparedImage.attachment.id);
      releaseVoiceGeneration(preparedVoice);
      diagnostics({ event: "proactive.stale", agentId, kind, reason: "still-current" });
      return { ok: false, reason: "stale" };
    }
    // 这条是拿哪条由头开的口：落在已有的 proactiveContext 里，不另立一套 schema。
    // 有跟进语境时照旧用 proactiveContextFor 的那份，只多挂一个 reason；
    // 没有跟进语境但这一轮走了关系式由头，就只为记下这个 kind（回复那侧只认 kind / previousText）。
    const followupContext = proactiveContextFor({ kind, todoNudge, followup, exception });
    // 候选统计跟由头种类一起落在这条消息上：事后想知道「当时还有哪几条路」时不用重算。
    const reasonMeta = (sendReasonKind) => ({
      kind: sendReasonKind,
      candidates: (Array.isArray(reasonCandidates) ? reasonCandidates : [])
        .map((row) => ({ kind: row.kind, weight: row.weight })),
    });
    const proactiveContext = followupContext
      ? (sendReason ? { ...followupContext, reason: reasonMeta(sendReason.kind) } : followupContext)
      // 兴趣那一条本来就有 seedId / discoveryId 记账，不必再套一层由头壳
      : (sendReason && sendReason.kind !== "interest" && kind === "proactive"
        ? { kind: "reason", reason: reasonMeta(sendReason.kind) }
        : null);
    const stored = appendPartnerMessage(agentId, {
      role: "assistant",
      text: visibleTextOf(bubbles) || (replyAttachment ? "[图片]" : ""),
      bubbles,
      ...(replyAttachment ? { attachment: replyAttachment } : {}),
      // 旧图重发的来路：以后翻历史时认得出这条是复用哪张图。
      ...(oldImagePrepared.ok ? { imageReuse: { attachmentId: oldImagePrepared.id, as: oldImagePrepared.as, at: new Date().toISOString() } } : {}),
      proactive: true,
      form: "word",
      proactiveKind: kind,
      ...(photoShare && photoRequest && !textOnlyAfterImage ? { proactiveExpression: "photo", photoScene: streetView
        ? { key: photoShare.key, source: "street", city: streetView.city }
        : cityIllustration ? { key: photoShare.key, source: "city-illustration", city: cityIllustration.city }
          : photoShare } : {}),
      ...(cityIllustration && preparedImage.attachment ? { cityIllustration: {
        city: cityIllustration.city, title: cityIllustration.title, url: cityIllustration.url, label: "城市插画",
      } } : {}),
      // 街景自拍：真实街景那张图的来路跟着这条消息一起留着（谁拍的、什么许可、在哪）。
      ...(streetView && preparedImage.attachment ? {
        streetView: {
          city: streetView.city,
          title: streetView.scene?.title ?? "",
          author: streetView.scene?.author ?? "",
          license: streetView.scene?.license ?? "",
          licenseName: streetView.scene?.licenseName ?? "",
          licenseUrl: streetView.scene?.licenseUrl ?? "",
          descriptionUrl: streetView.scene?.descriptionUrl ?? "",
        },
      } : {}),
      proactiveContext,
      exception: Boolean(exception),
      topicId: topic?.id ?? null,
      discoveryId: shareableDiscovery?.id ?? null,
      seedId: shareableSeed?.id ?? null,
      ...(shareableNews ? { newsId: shareableNews.id, newsTitle: shareableNews.title } : {}),
      ...(shareableVideo ? { videoId: shareableVideo.id, videoLink: shareableVideo.video.link } : {}),
      ...(videoLoginNotice ? { videoLoginNotice: true } : {}),
      interestId: shareableHobby?.id ?? shareableDiscovery?.interestId ?? null,
      interestName: shareableHobby?.name ?? shareableDiscovery?.interestName ?? null,
      interestObject: shareableHobby?.object ?? null,
    }, preparedVoice);
    if (!stored) {
      if (preparedImage.attachment) removeAttachment(preparedImage.attachment.id);
      return { ok: false, reason: "message-missing" };
    }
    // 被说动的那一笔要真发出去了才记（2026-12-07）：没送出去的一轮不动任何东西，
    // 跟徽章、气泡那一套的落库节奏一致。
    if (moodMarker.kind) {
      const comfort = store.comfortPartnerMood(agentId, { kind: moodMarker.kind, why: moodMarker.why, sourceId: stored.id });
      if (comfort.applied) diagnostics({ event: "mood.comfort", agentId, source: "proactive", kind: comfort.kind, gain: comfort.gain });
    }
    // 待分享的稿子发出去了：它已经进了聊天记录，之后就当旧图复用，不再留在队列里。
    if (oldImagePrepared.ok && pendingShareIds.has(oldImagePrepared.id)) {
      const pendingKind = String(pendingShareIds.get(oldImagePrepared.id) ?? "");
      const draftMeta = ownAttachmentMeta(agentId, oldImagePrepared.id);
      if (draftMeta?.pendingDraft) {
        writeJsonAtomic(path.join(attachmentsDir, `${draftMeta.id}.json`), { ...draftMeta, pendingDraft: false });
      }
      store.savePendingShares(agentId, store.getPendingShares(agentId).filter((row) => row.attachmentId !== oldImagePrepared.id));
      // 自制表情发出去了：记成这位伙伴私藏的表情（只在本伙伴这儿，不进共享图库），之后可以再发。
      if (pendingKind === "sticker") {
        writeCollectionMeta(agentId, oldImagePrepared.id, {
          sticker: true, origin: "self-made-sticker", at: new Date().toISOString(), sourceAt: Date.now(),
          sourceMessageId: String(stored?.id ?? ""), sourceImageMessageId: "", sourceRole: "assistant",
        });
      }
      diagnostics({ event: "pending-share.sent", agentId, attachmentId: oldImagePrepared.id, kind: pendingKind });
    }
    if (shareableVideo) {
      store.saveVideoBook(agentId, recordVideoShare(store.getVideoBook(agentId), shareableVideo, stored));
      store.setGlobalRuntime({ videoShares: noteVideoSent(store.getGlobalRuntime().videoShares, dayKey(new Date(stored.at))) });
    }
    if (shareableNews) {
      // 真的发出去了才算讲过；空正文、重复措辞、清晰度核查拦下的都还在池子里。
      store.setProactiveState(agentId, {
        newsBook: markNewsShared(normalizeNewsBook(store.getProactiveState(agentId).newsBook), shareableNews.id, text, new Date(stored.at)),
      });
      store.setGlobalRuntime({ newsShares: noteNewsSent(store.getGlobalRuntime().newsShares, dayKey(new Date(stored.at))) });
      diagnostics({ event: "news.share.ok", agentId, newsId: shareableNews.id, domain: shareableNews.domainName });
    }
    if (videoLoginNotice) {
      store.setGlobalRuntime({ videoLoginNotice: { episodeId: videoLoginNotice.episodeId || "expired", day: dayKey(new Date(stored.at)), sentAt: stored.at, messageId: stored.id, agentId } });
    }
    // 街景自拍真的发出去了才记账：一天最多一张，别变成每日打卡。
    if (streetView && preparedImage.attachment) {
      store.setProactiveState(agentId, {
        streetView: { usedAt: new Date(stored.at).toISOString(), city: streetView.city, lifeCityCode: streetView.lifeCityCode, title: streetView.scene?.title ?? "", placeEvidence: streetView.scene?.placeEvidence ?? "" },
      });
      diagnostics({ event: "proactive.streetview.sent", agentId, city: streetView.city, title: streetView.scene?.title ?? "", license: streetView.scene?.license ?? "" });
      streetViewLibrary?.release({ city: streetView.city, lifeCityCode: streetView.lifeCityCode, agentId });
    }
    recordPartnerStickerUsage(agentId, bubbles, stored.at);
    // 气泡：换装与「她换了没」都在这之后才记。没发出去的一轮不能占掉这次机会，
    // 不然它会连着几天都以为「我已经显摆过了」。
    if (skinPick) {
      const skinMoodId = skinPlan.moodId ?? "";
      const skinAt = new Date(stored.at);
      store.savePartnerSkinBook(agentId, { skin: skinPick, moodId: skinMoodId, dayKey: dayKey(skinAt), pickedAt: skinAt.toISOString() });
      store.saveSkinChangeBook(agentId, noteSelfSkinChange(skinChangeBook, {
        from: mySkinBook.skin ?? null,
        to: skinPick,
        moodId: skinMoodId,
        valence: skinPlan.valence ?? null,
        now: skinAt,
      }));
      diagnostics({ event: "bubble.change.ok", agentId, from: mySkinBook.skin ?? null, to: skinPick, direction: skinPlan.direction });
    }
    if (herSkin) {
      // 她那侧的气泡：算提示词那一步已经同步过了（syncHerSkin），这里不再重写。
    }
    // 生理期这一段真的送出去了，这一轮就算已经关心过：没送出去（空正文、重复措辞、
    // 清楚度复核拦下）就别记账，下一轮还有机会。
    if (periodNotePending) {
      store.setGlobalSettings({ proactivePeriodNote: { day: dayKey(now), noted: true } });
      diagnostics({ event: "proactive.period-note.sent", agentId });
    }
    if (topic) {
      // 旧共同话题仍留在本子里供兼容，不再作为常规主动话题来源。
      store.saveTopicBook(
        agentId,
        markTopicUsed(store.getTopicBook(agentId), topic.id, new Date(), { angle: text, messageId: stored.id }),
      );
    }
    if (shareableDiscovery) {
      const current = store.getProactiveState(agentId);
      store.setProactiveState(agentId, {
        interestLearning: markDiscoveryShared(current.interestLearning, shareableDiscovery.id, text, new Date()),
      });
    }
    if (shareableSeed) {
      // 发出去才算用过；空正文、低信号、重复措辞都在前面拦掉了，种子留着下次再端。
      const current = store.getProactiveState(agentId);
      store.setProactiveState(agentId, {
        topicSeeds: markSeedUsed(readSeedBook(current.topicSeeds), shareableSeed.id, text, new Date()),
      });
    }
    diagnostics({
      event: exception ? "proactive.night.ok" : kind === "farewell" ? "proactive.farewell.ok" : kind === "stirred" ? "proactive.stirred.ok" : "proactive.ok",
      agentId,
      topic: topic?.title ?? null,
      bubbles: bubbles.length,
      chars: text.length,
    });
    void announceArrival(agentId, partnerName);
    return {
      ok: true,
      bubbles,
      messageId: stored.id,
      // 这一轮真的出图了吗：来源交错按真实结果记，不能因为“本来是照片候选”就当成出过分。
      photo: Boolean(photoShare && photoRequest),
      interest: shareableHobby ? { id: shareableHobby.id ?? null, name: shareableHobby.name ?? null, object: shareableHobby.object ?? null } : null,
    };
  }

  /**
   * 说过晚安又被拉起来干活。
   *
   * 唯一穿得过睡眠门的一条：它本来就发生在睡着之后。
   * 日上限、全局间隔、关系策略照旧管着，所以不会被闹成刷屏。
   */
  async function deliverStirred(agentId, { partnerName, activity, sleepStart = "" }) {
    const stamp = threadStamp(agentId);
    return withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
      if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
      const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: true });
      if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
      const delivered = await deliverProactive(agentId, {
        partnerName,
        kind: "stirred",
        activity,
        sleepStart,
      });
      if (!delivered.ok) return delivered;
      const sentAt = new Date();
      const before = store.getProactiveState(agentId);
      const noted = noteSent(
        { state: before, globalState: store.getGlobalRuntime(), now: sentAt },
        { exception: false, quiet: store.getGlobalSettings().quiet },
      );
      const night = before.farewellNight ?? null;
      store.setProactiveState(agentId, {
        ...noted.state,
        stirNight: night,
        stirCount: before.stirNight === night ? Number(before.stirCount ?? 0) + 1 : 1,
        lastStirAt: sentAt.toISOString(),
      });
      store.setGlobalRuntime(noted.globalState);
      return { ok: true, sentAt };
    }));
  }

  /**
   * 她放歌，你路过搭一句（2026-12-04）。
   *
   * 跟主动话题共用同一道出站门（专注模式、在回话、自主车道、配额），
   * 只是由头不一样：就是“听见她在听这首”这一件事。
   * 真发不发还看 lib/music-dropby.js 那本账：刚点开不说、一首只说一次、隔三小时、一天两条。
   */
  /**
   * 合听这一场此刻的身份：谁这一场、哪一首、还在不在放。
   *
   * 认的是播放器实际上报的那一份（队列 + trackId + playing），不是邀请里冻结的
   * trackId——那一首可能早被切走了，拿它去说话就是对着旧歌开口。
   */
  function togetherNowSnapshot(agentId) {
    const playback = musicPlayback.get();
    const together = playback.together ?? null;
    const listening = herListeningNow();
    const track = nowPlayingTrack(musicQueue.get(), playback);
    const sessionId = togetherInviteId(together);
    const base = {
      ok: false, reason: "no-session", agentId, sessionId, trackId: "", track: null,
      playing: false, progress: 0, together, candidates: [],
    };
    if (!together) return base;
    if (together.state !== "joined") { base.reason = "not-joined"; return base; }
    if (together.agentId !== agentId) { base.reason = "not-yours"; return base; }
    if (!listening.playing) { base.reason = "not-playing"; return base; }
    if (!track || String(playback.trackId) !== String(track.id)) { base.reason = "no-track"; return base; }
    if (!sessionId) { base.reason = "no-session-id"; return base; }
    base.ok = true;
    base.reason = "";
    base.trackId = String(track.id);
    base.track = track;
    base.playing = true;
    base.progress = Number(playback.progress) || 0;
    base.sessionId = sessionId;
    base.candidates = pickTogetherCandidates({
      track,
      partnerLists: musicLists.of(agentId),
      herLists: musicLists.of(""),
    });
    return base;
  }

  /** 出站前/落笔前核一次：还是这一场、还是这一首、还在放。 */
  function verifyTogetherDelivery(agentId, session) {
    const snapshot = togetherNowSnapshot(agentId);
    const ok = snapshot.ok
      && String(session?.sessionId ?? "") === snapshot.sessionId
      && String(session?.trackId ?? "") === snapshot.trackId;
    return { ok, reason: ok ? "" : "stale", snapshot };
  }

  /**
   * 合听时就着此刻这一首搭一句（2026-12-05）。
   *
   * 跟独听那条「路过搭一句」分开：只在 joined 这一场里说，一场只说一次，
   * 账在 lib/music-dropby.js 自己那本里，不串独听的冷却和额度。
   */
  async function runTogetherMusicDropby(agentId) {
    const snapshot = togetherNowSnapshot(agentId);
    if (!snapshot.ok) return { ok: true, reason: snapshot.reason, together: true };
    const decision = musicDropby.decideTogether({
      together: snapshot.together,
      trackId: snapshot.trackId,
      playing: snapshot.playing,
      sessionId: snapshot.sessionId,
      progress: snapshot.progress,
    });
    if (!decision.ok) return { ok: true, reason: decision.reason, together: true };
    let partnerName = agentId;
    try {
      const rows = await listPartners();
      const partner = rows.find((one) => one.id === agentId);
      if (partner?.name) partnerName = partner.name;
    } catch { /* 拿不到名字就先用 id，不妨碍这一句 */ }
    const settings = store.getPartnerSettings(agentId);
    const sent = await deliverMusicDropby(agentId, {
      partnerName,
      track: {
        trackId: snapshot.trackId,
        title: snapshot.track.title,
        artists: snapshot.track.artists,
        album: snapshot.track.album ?? "",
        source: togetherSource(snapshot.together, snapshot.trackId),
        invitation: snapshot.together.fromAsk ? "你请求加入她的播放" : snapshot.together.by === "partner" ? "你邀请了她" : "她邀请了你",
      },
      mode: "together",
      candidates: snapshot.candidates,
      session: { sessionId: snapshot.sessionId, trackId: snapshot.trackId },
      sleepStart: formatSleep(settings.sleep),
    });
    return sent.ok
      ? { ok: true, sentAt: sent.sentAt, agentId, mode: "together" }
      : { ...sent, together: true };
  }

  async function deliverMusicDropby(agentId, { partnerName, track, mode, sleepStart = "", candidates = [], session = null }) {
    const stamp = threadStamp(agentId);
    const togetherLane = mode === "together" && Boolean(session);
    return withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
      if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
      // 模型之前先核一次：这一场还是这一场，这首还是此刻在放的那首。
      const preflight = togetherLane ? verifyTogetherDelivery(agentId, session) : null;
      if (preflight && !preflight.ok) return { ok: false, reason: preflight.reason || "stale" };
      const finalGate = autonomousGateNow(agentId, "proactive", { ignoreSleep: true });
      if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
      const delivered = await deliverProactive(agentId, {
        partnerName,
        kind: "music",
        musicDropby: { track, mode, candidates },
        sleepStart,
        ...(preflight ? { stillCurrent: () => verifyTogetherDelivery(agentId, session).ok } : {}),
      });
      if (!delivered.ok) {
        // 没发成的那次不该吃掉额度；安静的这一次也不许立刻重来。
        if (togetherLane) musicDropby.markTogetherQuiet(session.sessionId ?? "", session.trackId ?? "");
        return delivered;
      }
      if (togetherLane) {
        // 成功落笔就记到原场次；落笔后的切歌不能抹掉已经发送的消息。
        musicDropby.markTogetherSent(session.sessionId, session.trackId);
        return { ok: true, sentAt: new Date(), mode: "together" };
      }
      // 真发出去了才记这一笔：没发成的那次不该吃掉额度。
      musicDropby.markSent(track?.trackId ?? track?.id ?? "");
      return { ok: true, sentAt: new Date() };
    }));
  }

  /** 巡检一波：她正在听的这首，值不值得让 ta 搭一句。 */
  let dropbyTickPromise = null;
  async function runMusicDropbyTick() {
    if (dropbyTickPromise) return dropbyTickPromise;
    dropbyTickPromise = runMusicDropbyTickInternal();
    try {
      return await dropbyTickPromise;
    } finally {
      dropbyTickPromise = null;
    }
  }

  async function runMusicDropbyTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: "focus" };
    // 已经在一起听时走合听那条路（2026-12-05）：一场只说一次，账独立。
    const activeTogether = musicPlayback.get()?.together ?? null;
    if (activeTogether?.state === "joined" && activeTogether.agentId) {
      return runTogetherMusicDropby(activeTogether.agentId);
    }
    const seen = musicDropby.current();
    // 「换过这首歌」不等于「还在放」（2026-12-04）：她停了或已经切去别的歌，就不该再凑上来搭话。
    const now = herListeningNow();
    if (!seen?.trackId || !now.playing || now.trackId !== String(seen.trackId)) {
      return { ok: true, reason: "not-listening" };
    }
    let rows = [];
    try {
      rows = (await listPartners()).filter((one) => isSettled(one.id));
    } catch {
      return { ok: false, reason: "no-partners" };
    }
    if (!rows.length) return { ok: true, reason: "no-partner" };

    /*
     * 谁来说：歌在谁歌单里就谁来说（“我也喜欢”才站得住）；
     * 谁都没有，就让排第一的那位问一句好不好听。
     */
    const owners = [];
    for (const one of rows) {
      const lists = musicLists.of(one.id);
      const ids = (Array.isArray(lists) ? lists : [])
        .flatMap((list) => (Array.isArray(list.tracks) ? list.tracks : []).map((track) => String(track.id)));
      if (ids.includes(seen.trackId)) owners.push(one.id);
    }
    const agentId = owners[0] ?? rows[0].id;
    const partner = rows.find((one) => one.id === agentId) ?? rows[0];
    const lists = musicLists.of(agentId);
    const ownIds = (Array.isArray(lists) ? lists : [])
      .flatMap((list) => (Array.isArray(list.tracks) ? list.tracks : []).map((track) => String(track.id)));
    const together = musicPlayback.get()?.together ?? null;
    const decision = musicDropby.decide({ ownIds, together });
    if (!decision.ok) return { ok: true, reason: decision.reason };

    const settings = store.getPartnerSettings(agentId);
    const sent = await deliverMusicDropby(agentId, {
      partnerName: partner.name || agentId,
      track: { trackId: seen.trackId, title: seen.title, artists: seen.artists },
      mode: decision.mode,
      sleepStart: formatSleep(settings.sleep),
    });
    return sent.ok ? { ok: true, sentAt: sent.sentAt, agentId, mode: decision.mode } : sent;
  }

  /**
   * 等回音：她说了一句、ta接住了、她再没开口。
   *
   * 跟主动话题是两种语义，但共用同一套主动出站硬门、关系频率策略和配额账。
   * 是否真的在等她，仍看熟度、性格、开放话头和等待时长。
   */
  let awaitingTickPromise = null;
  async function runAwaitingTick() {
    await ensureLegacyFactsMigration();
    // 跟主动巡检一样上锁：模型跑得久的时候，下一轮定时器不该再进来催一次。
    if (awaitingTickPromise) return awaitingTickPromise;
    awaitingTickPromise = runAwaitingTickInternal();
    try {
      return await awaitingTickPromise;
    } finally {
      awaitingTickPromise = null;
    }
  }

  async function runAwaitingTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: 'focus', report: [] };
    let partners;
    try {
      partners = await listPartners();
    } catch (error) {
      diagnostics({ event: "awaiting.tick.no-partners", error: describeError(error) });
      return { ok: false, reason: "no-partners" };
    }
    const now = new Date();
    const globalSettings = store.getGlobalSettings();
    const report = [];

    for (const partner of partners) {
      const agentId = partner.id;
      // 没入住的伙伴谈不上"她晾着我"——这条也只在已入住的人身上跑
      if (!isSettled(agentId)) continue;
      if (hasReplyInFlight(agentId) || autonomousLanes.has(agentId)) continue;
      const settings = store.getPartnerSettings(agentId);
      const state = settings.awaiting ?? {};
      if (state.done) continue;

      const knowing = store.getKnowing(agentId);
      const ratio = disclosureRatio(effectiveRelationship(knowing));
      const contactPolicy = contactPolicyFor(agentId, now, "awaiting");
      const gate = gateCheck({
        now,
        settings: { ...settings, sleep: sleepWindows(settings.sleep, now) },
        globalSettings,
        state: store.getProactiveState(agentId),
        globalState: store.getGlobalRuntime(),
        relationalPolicy: contactPolicy,
      });
      if (!gate.ok) {
        store.setPartnerSettings(agentId, { awaiting: { ...state, nextCheckAt: now.getTime() + 30 * 60 * 1000 } });
        report.push({ agentId, action: "blocked", reason: gate.reason });
        continue;
      }
      const plan = planNudge({
        history: store.peekThread(agentId).messages,
        now: now.getTime(),
        ratio,
        // 性子藏不住的，还不太熟也会先开口；宁可自己憋着的，熟起来了也未必会来
        temperament: temperamentOf(knowing.personality),
        nudges: Number(state.nudges ?? 0),
        nextCheckAt: Number(state.nextCheckAt ?? 0),
        contactPolicy,
      });
      if (!plan.due) continue;

      const stamp = threadStamp(agentId);
      const result = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
        if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) {
          return { action: "blocked", reason: "reply-in-flight", nudges: Number(state.nudges ?? 0) };
        }
        const finalGate = autonomousGateNow(agentId, "awaiting");
        if (!finalGate.ok) return { action: "blocked", reason: finalGate.reason, nudges: Number(state.nudges ?? 0) };
        return deliverNudge(agentId, { partner, plan, settings, ratio, knowing, contactPolicy: finalGate.contactPolicy });
      }));
      report.push({ agentId, action: result.action, reason: result.reason ?? null, nudges: result.nudges });
    }
    return { ok: true, report };
  }

  /**
   * 伙伴投喂：ta 也可以给你递个小东西。
   *
   * 独立于主动联系那一层，因为性质不同：说话要等回音，投喂不用。
   * 所以它不吃主动档位、不占主动配额，只吃自己的三道门：
   *   ① 信号（见 detectFeedSignal）——只有那三种时刻算数，不定时投递
   *   ② 门禁（gateFeed）——一天最多两次、两次隔九十分钟
   *   ③ 已读（isFeedableTarget）——只挂 ta 真的读过的那条，否则穿帮
   */
  let feedTickPromise = null;
  /**
   * 「这轮为什么没递」是最该有的日志，之前完全没有，只能扒线程 JSON 反推。
   * 但巡检五分钟一轮、每个伙伴每轮都可能空，限流到半小时一条，别把日志写爆。
   */
  const FEED_IDLE_LOG_MS = 30 * 60 * 1000;
  const feedIdleLogAt = new Map();
  function noteFeedIdle(agentId, detail) {
    const now = Date.now();
    if (now - Number(feedIdleLogAt.get(agentId) ?? 0) < FEED_IDLE_LOG_MS) return;
    feedIdleLogAt.set(agentId, now);
    diagnostics({ event: "feed.idle", agentId, ...detail });
  }
  async function runFeedTick() {
    await ensureLegacyFactsMigration();
    if (feedTickPromise) return feedTickPromise;
    feedTickPromise = runFeedTickInternal();
    try {
      return await feedTickPromise;
    } finally {
      feedTickPromise = null;
    }
  }

  async function runFeedTickInternal() {
    if (focusCompanion.active()) return { ok: true, reason: 'focus', report: [] };
    let partners;
    try {
      partners = await listPartners();
    } catch (error) {
      diagnostics({ event: "feed.tick.no-partners", error: describeError(error) });
      return { ok: false, reason: "no-partners" };
    }
    const now = new Date();
    const report = [];

    for (const partner of partners) {
      const agentId = partner.id;
      if (!isSettled(agentId)) continue;
      const settings = store.getPartnerSettings(agentId);

      // 投喂巡检只看信号，不改账本：只读视图就够，不为每轮巡检深拷贝整本聊天账。
      const thread = store.peekThread(agentId);
      const knowing = store.getKnowing(agentId);
      // 「她手边有什么」只算一次：兴趣、爱好、调过的盘、话题本合起来当她的资产
      const assets = feedAssetText({
        hobbies: knowing.hobbies,
        palette: knowing.palette,
        topics: store.getTopicBook(agentId)?.topics ?? [],
      });
      const signal = detectFeedSignal({
        messages: thread.messages,
        readThroughId: thread.readThroughId,
        readThroughAt: thread.readThroughAt,
        interestText: assets,
        now,
      });
      if (!signal) {
        const window = thread.messages.slice(-FEED_SCAN_LIMIT);
        noteFeedIdle(agentId, {
          reason: "no-signal",
          lastRole: thread.messages[thread.messages.length - 1]?.role ?? null,
          lastReadAt: thread.readThroughAt ?? null,
          // 窗口里还挂着多少条「她读过、还没被递过」的话：有的话说明卡在内容不匹配，
          // 没有的话说明她那边根本没在往下走。
          pending: window.filter((row) => row?.role === "user" && isFeedableTarget(row) && !row.partnerFeed?.items?.length).length,
        });
        continue;
      }

      const at = new Date();
      // 落盘前再核一遍：这条消息是不是真的被读过。中途可能被撤回、清聊天，
      // 也可能同一轮里别的通道刚发过话——那就重新判，不硬递。
      const fresh = store.peekThread(agentId);
      const target = fresh.messages.find((row) => row.id === signal.messageId);
      if (!target || !isFeedableTarget(target) || target.partnerFeed?.items?.length) {
        diagnostics({ event: "feed.skip", agentId, reason: "stale-target", kind: signal.kind, messageId: signal.messageId });
        continue;
      }

      const feedState = store.getProactiveState(agentId).partnerFeed ?? null;
      // 睡着的时候不递东西：半夜给一句投喂，比不回更奇怪。
      const dozing = dozingNow(now, settings.sleep);
      const gate = gateFeed({
        state: feedState,
        now,
        busy: hasReplyInFlight(agentId) || autonomousLanes.has(agentId) || dozing.dozing,
      });
      if (!gate.ok) {
        diagnostics({ event: "feed.skip", agentId, reason: gate.reason, kind: signal.kind, messageId: signal.messageId });
        continue;
      }

      const emoji = pickPartnerReaction({
        agentId,
        recent: feedState?.recent ?? [],
        allowNegative: false,
      });
      if (!emoji) continue;

      if (focusCompanion.active()) { report.push({ agentId, action: 'blocked', reason: 'focus' }); continue; }
      const fedAt = new Date();
      const nextFeed = addPartnerFeed(target.partnerFeed, emoji, { at: fedAt.toISOString(), kind: signal.kind, reason: signal.reason });
      const updated = store.patchMessage(agentId, signal.messageId, { partnerFeed: nextFeed });
      if (!updated) continue;
      store.setProactiveState(agentId, {
        partnerFeed: noteFeed({ ...(feedState ?? {}), lastEmoji: emoji }, fedAt),
      });
      diagnostics({ event: "feed.sent", agentId, emoji, kind: signal.kind, messageId: signal.messageId });
      report.push({ agentId, action: "fed", emoji, kind: signal.kind, messageId: signal.messageId });
    }
    return { ok: true, report };
  }

  /**
   * 回话时顺手点一下。
   *
   * 巡检那条问的是「她半天没接，ta 补个我还在」；这条是正常回话时顺手在她那句上点一下，
   * 所以不设「已经回过就别点」那道门——那句话本来就被回过了，这正是它要覆盖的场景。
   * 两条共用同一套硬规矩：只挂她真读过、没撤回、还没被点过的那句。
   */
  function commitFeedLike(agentId, messageId, emojiHint = "", { momentum = null, auto = false } = {}) {
    if (!messageId) return null;
    const now = new Date();
    // 这一轮本来就是照着她这句话回的，读水位理应盖到这儿。
    // 不先盖，下面那道「没读过就不挂」的检查会把刚回完的一轮也挡掉。
    store.markUserMessagesRead(agentId, now.toISOString(), { throughId: messageId });
    const target = store.getThread(agentId).messages.find((row) => row.id === messageId);
    if (!target || !isFeedableTarget(target) || target.partnerFeed?.items?.length) {
      diagnostics({ event: "feed.like.skip", agentId, reason: "target-not-feedable", messageId });
      return null;
    }
    const state = store.getProactiveState(agentId).partnerFeedLiked ?? null;
    const gate = gateFeedLike({
      state,
      now,
      minGapMs: momentum ? FEED_MOMENTUM_MIN_GAP_MS : undefined,
    });
    if (!gate.ok) {
      diagnostics({ event: "feed.like.skip", agentId, reason: gate.reason, messageId });
      return null;
    }
    // 模型写的 [回应:🙄]（旧的 [投喂:🙄] 也认）里的 emoji 在列表里就用它；没写或写歪了才本地兜底。
    // 只有正被她轻踩、处于较劲状态时，兜底才允许挑轻踩。
    // 来劲/较劲的自动回礼：暖的只挑正面心情，较劲的只挑轻踩，绝不跨边。
    // 多贴几个踩（2026-12-17）：憋着没当场发作那股劲（momentum.stack）下，一轮最多回敬三个不同的轻踩。
    const tone = auto && momentum ? (momentum.tilt === "spiky" ? "negative" : "positive") : "";
    const wanted = (Array.isArray(emojiHint) ? emojiHint : [emojiHint])
      .map((value) => String(value ?? "").trim())
      .filter((value) => FEED_EMOJIS.includes(value));
    const limit = momentum?.stack === true ? 3 : 1;
    const picked = [];
    for (const value of wanted) {
      if (!picked.includes(value) && picked.length < limit) picked.push(value);
    }
    if (!picked.length) {
      const fallback = tone
        ? pickPartnerReaction({ agentId, recent: state?.recent ?? [], tone })
        : pickPartnerReaction({ agentId, recent: state?.recent ?? [], allowNegative: momentum?.tilt === "spiky" });
      if (fallback) picked.push(fallback);
    }
    if (!picked.length) return null;
    const nextFeed = picked.reduce((feed, emoji) => addPartnerFeed(feed, emoji, {
      at: now.toISOString(),
      kind: "liked",
      reason: auto ? "她刚夸/踩了我，我顺手回她一下" : "她说的话里有我接住的东西",
    }), target.partnerFeed);
    const updated = store.patchMessage(agentId, messageId, { partnerFeed: nextFeed });
    if (!updated) return null;
    store.setProactiveState(agentId, { partnerFeedLiked: noteFeed({ ...(state ?? {}), lastEmoji: picked[picked.length - 1] }, now) });
    if (momentum) {
      // 这股劲已经回过一次（模型写的或自动补的都算），后面只靠提示词更积极，不再自动贴。
      const latest = normalizeFeedMomentum(store.getProactiveState(agentId).partnerFeedMomentum);
      if (latest && latest.at === momentum.at) {
        store.setProactiveState(agentId, { partnerFeedMomentum: { ...latest, servedAt: now.toISOString() } });
      }
    }
    diagnostics({ event: auto ? "feed.momentum.auto" : "feed.liked", agentId, emoji: picked[0], emojis: picked, messageId });
    return picked[0];
  }

  /* ── 被轻踩之后当场开口（2026-12-17）────────────────────────
   * 排队在 proactiveState.feedBackPending 里（feed 路由排上的）。
   * 巡检每轮看一遍：她这期间没先开口、人还醒着、这会儿不吵，
   * 就让 ta 自己说一句（直接质问或阴阳怪气），落成一条普通对话消息。
   */

  async function draftFeedBack(agentId, partnerName, pending) {
    await loadUserName();
    const knowing = store.getKnowing(agentId);
    const [persona, catalog, agentRef] = await Promise.all([getPersona(agentId), ctx.models.list(), agentDefaultModel(agentId)]);
    const choice = resolveModelChoice(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model, agentRef });
    const spec = feedBackSpec({ kind: pending.kind, emoji: pending.emoji, label: pending.label, messageText: pending.messageText });
    const result = await generateReply(ctx, {
      systemPrompt: [renderPersona(persona, { partnerName, userName: USER_NAME, nameFallback: true }),
        buildKnowingText({ disclosure: disclosureRatio(effectiveRelationship(knowing)), personality: knowing.personality,
          recognition: knowing.recognition, palette: knowing.palette, userName: USER_NAME }),
        relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
        spec.system,
      ].filter(Boolean).join("\n\n"),
      messages: [{ role: "user", content: spec.user }],
      catalog, modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
      diagnostics, maxTokens: 400, signal: AbortSignal.timeout(12_000), retryDelaysMs: [], allowUtilityFallback: false,
      usageTag: { agentId, kind: "proactive" },
    });
    const text = stripTimeHeader(cleanVoice(result.text, "voice"));
    return text && text.length <= 160 ? text : "";
  }

  let feedBackTickPromise = null;
  async function runFeedBackTick() {
    if (feedBackTickPromise) return feedBackTickPromise;
    feedBackTickPromise = (async () => {
      if (focusCompanion.active()) return { ok: true, reason: "focus", report: [] };
      let partners;
      try {
        partners = await listPartners();
      } catch (error) {
        diagnostics({ event: "feed.back.tick.no-partners", error: describeError(error) });
        return { ok: false, reason: "no-partners" };
      }
      const now = new Date();
      const report = [];
      for (const partner of partners) {
        const agentId = partner.id;
        if (!isSettled(agentId)) continue;
        const state = store.getProactiveState(agentId);
        const pending = normalizeFeedBackPending(state.feedBackPending);
        if (!pending) continue;
        const atMs = Date.parse(pending.at);
        const drop = (reason) => {
          store.setProactiveState(agentId, { feedBackPending: null });
          report.push({ agentId, action: "dropped", reason });
        };
        if (!Number.isFinite(atMs) || now.getTime() - atMs > FEED_BACK_STALE_MS) { drop("stale"); continue; }
        const thread = store.peekThread(agentId);
        const latestUser = [...thread.messages].reverse().find((row) => row?.role === "user" && !row.recalled);
        if (latestUser && Date.parse(String(latestUser.at ?? "")) > atMs) { drop("she-spoke"); continue; }
        if (hasReplyInFlight(agentId) || autonomousLanes.has(agentId)) continue;
        const settings = store.getPartnerSettings(agentId);
        if (dozingNow(now, settings.sleep).dozing
          || quietNow(now, store.getGlobalSettings().quiet, sleepWindows(settings.sleep, now)).sleeping) continue;
        const gate = gateFeed({ state: state.feedBackSent ?? null, now, maxPerDay: FEED_BACK_MAX_PER_DAY, minGapMs: FEED_BACK_MIN_GAP_MS });
        if (!gate.ok) { drop(gate.reason); continue; }
        let text = "";
        try {
          text = await draftFeedBack(agentId, partner.name || agentId, pending);
        } catch (error) {
          diagnostics({ event: "feed.back.failed", agentId, error: describeError(error) });
        }
        if (!text) { drop("empty"); continue; }
        // 生成期间她可能先开口了：那这句就不发，别抢在她的话前面。
        const fresh = store.peekThread(agentId);
        const latestNow = [...fresh.messages].reverse().find((row) => row?.role === "user" && !row.recalled);
        if (latestNow && Date.parse(String(latestNow.at ?? "")) > atMs) { drop("she-spoke"); continue; }
        if (focusCompanion.active() || hasReplyInFlight(agentId)) continue;
        const stored = appendPartnerMessage(agentId, {
          role: "assistant",
          text,
          bubbles: [text],
          proactive: true,
          form: "word",
          proactiveKind: "feedBack",
        });
        if (!stored) { drop("not-stored"); continue; }
        const nextState = noteFeed({ ...(store.getProactiveState(agentId).feedBackSent ?? {}), lastEmoji: pending.emoji }, new Date());
        store.setProactiveState(agentId, { feedBackPending: null, feedBackSent: nextState });
        diagnostics({ event: "feed.back.sent", agentId, kind: pending.kind, messageId: pending.messageId, emoji: pending.emoji });
        report.push({ agentId, action: "sent", kind: pending.kind });
      }
      return { ok: true, report };
    })();
    try {
      return await feedBackTickPromise;
    } finally {
      feedBackTickPromise = null;
    }
  }

  /**
   * 催这一下：说什么、要不要说，全看ta自己。
   * 代码只管把处境摆给ta、把「催了几次」记住。
   */
  async function deliverNudge(agentId, { partner, plan, settings, ratio, knowing, contactPolicy }) {
    await loadUserName();
    // 等回音这一条也是 ta 在说话：不能只给处境，还得让人格在场。
    const persona = await getPersona(agentId);
    const personaText = renderPersona(persona, { partnerName: partner.name, userName: USER_NAME, nameFallback: true });
    const { lastAssistantText, lastUserText } = nudgeHistoryContext(store.getThread(agentId).messages);
    const spec = nudgeSpec({
      partnerName: partner.name,
      userName: USER_NAME,
      personaText,
      stage: plan.stage,
      temperament: plan.temperament,
      waitedMinutes: Math.max(1, Math.round((plan.waitedMs ?? 0) / 60000)),
      lastUserText,
      lastAssistantText,
      knowingText: buildKnowingText({
        disclosure: ratio,
        personality: knowing.personality,
        hobbies: knowing.hobbies,
        recognition: knowing.recognition,
        // 调过的盘优先。不传这个的话 paletteToText 恒为空，调了也白调。
        palette: knowing.palette,
        userName: USER_NAME,
      }),
      adaptationText: adaptationTextFor(agentId, knowing, new Date(), { kind: "awaiting", lifeDay: dayKey(new Date()) }),
      relationNote: relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
    });

    /** 记一笔：催到第几次了、下回什么时候再看、还要不要继续。 */
    const settle = (nudges, { done = false } = {}) => {
      store.setPartnerSettings(agentId, {
        awaiting: {
          nudges,
          nextCheckAt: Date.now() + nudgeDelay({ stage: plan.stage, nudges, intervalFactor: contactPolicy?.intervalFactor }),
          done: done || nudges >= MAX_NUDGES,
        },
      });
    };
    const noteAwaitingSent = (at = new Date()) => {
      const noted = noteSent(
        { state: store.getProactiveState(agentId), globalState: store.getGlobalRuntime(), now: at },
        { exception: false, quiet: store.getGlobalSettings().quiet },
      );
      store.setProactiveState(agentId, noted.state);
      store.setGlobalRuntime(noted.globalState);
    };

    let raw = "";
    try {
      raw = await askVoice(withNamePlate(spec.systemPrompt, partner.name), spec.userText, 220, agentId, "awaiting");
    } catch (error) {
      diagnostics({ event: "awaiting.failed", agentId, error: describeError(error) });
      return { action: "error", nudges: Number(settings.awaiting?.nudges ?? 0) };
    }

    const choice = parseNudgeChoice(raw);
    const nudges = Number(settings.awaiting?.nudges ?? 0) + 1;

    if (choice.kind === "wait") {
      settle(nudges, { done: true });
      diagnostics({ event: "awaiting.wait", agentId, waitedMs: plan.waitedMs ?? 0 });
      return { action: "wait", nudges };
    }

    if (choice.kind === "poke") {
      const action = await deliverAction(agentId, { partnerName: partner.name, from: "partner" });
      if (!action) return { action: 'blocked', reason: 'focus', nudges: Number(settings.awaiting?.nudges ?? 0) };
      if (action) noteAwaitingSent(new Date(action.at ?? new Date()));
      settle(nudges);
      diagnostics({ event: "awaiting.poke", agentId, stage: plan.stage, temperament: plan.temperament, waitedMs: plan.waitedMs ?? 0 });
      return { action: "poke", nudges };
    }

    const bubbles = splitReply(choice.text, { maxBubbles: MAX_NUDGE_BUBBLES });
    if (bubbles.length === 0) {
      settle(nudges, { done: true });
      diagnostics({ event: "awaiting.empty", agentId, raw: String(raw ?? "").slice(0, 80) });
      return { action: "empty", nudges };
    }
    let preparedVoice = await prepareVoice(agentId, bubbles.join("\n"), { kind: "awaiting" });
    if (preparedVoice.reason === "cancelled") {
      settle(nudges, { done: true });
      diagnostics({ event: "awaiting.cancelled", agentId });
      return { action: "stale", nudges };
    }
    if (preparedVoice.reason === "stale") {
      diagnostics({ event: "voice.stale-fallback", agentId, kind: "awaiting" });
      preparedVoice = null;
    }
    const stored = appendPartnerMessage(agentId, {
      role: "assistant",
      text: bubbles.join("\n"),
      bubbles,
      nudge: true,
    }, preparedVoice);
    if (!stored) {
      settle(nudges, { done: true });
      return { action: "error", nudges };
    }
    recordPartnerStickerUsage(agentId, bubbles, stored.at);
    noteAwaitingSent(new Date(stored.at ?? new Date()));
    settle(nudges);
    diagnostics({ event: "awaiting.nudge", agentId, stage: plan.stage, temperament: plan.temperament, bubbles: bubbles.length, waitedMs: plan.waitedMs ?? 0 });
    void announceArrival(agentId, partner.name);
    return { action: "nudged", nudges };
  }

  /**
   * 主动那一层的巡检。每几分钟看一眼：到点了吗、门开了吗、有由头吗。
   * 不是定时器直接喊人——到点只是个开始，后面还有好几道闸。
   */
  // ── 自省小本子（内部）：记"为什么没开口"，攒够了自己看规律 ──
  // 用户看不到，也不进聊天正文；只落在茶话会自己的账本里。
  // 它改的是行为（排点多晚、什么时候放回话题、避开睡觉那段），不是话术。

  /** 记一笔，记不进去也不影响主动那层往下走。 */
  function recordWatch(agentId, entry) {
    try {
      store.saveSelfWatch(agentId, noteWatch(store.getSelfWatch(agentId), entry, new Date()));
    } catch (error) {
      diagnostics({ event: "selfwatch.note.failed", agentId, error: describeError(error) });
    }
  }

  function watchCorrections(agentId) {
    try {
      return store.getSelfWatch(agentId).corrections ?? {};
    } catch {
      return {};
    }
  }

  /**
   * 排下一个到点。
   * 自省说"太勤了"就往后再挪一截，说"总撞睡觉"就重新掷一个不落在睡觉段里的点。
   */
  function nextDueFor(agentId, settings, now, globalSettings) {
    const contactPolicy = contactPolicyFor(agentId, now, "proactive");
    const roll = () => {
      const raw = new Date(scheduleNext(now, settings.tier));
      return new Date(now.getTime() + applyProactiveInterval(raw.getTime() - now.getTime(), contactPolicy));
    };
    const corrections = watchCorrections(agentId);
    const thread = store.peekThread(agentId);
    const silenceCount = proactiveSilenceContext(thread.messages, { readThroughId: thread.readThroughId, readThroughAt: thread.readThroughAt })?.count ?? 0;
    let at = roll();
    const baseDelay = at.getTime() - now.getTime();
    if (silenceCount > 0) {
      // 没接住不是催得更勤的信号；每多一次未回应，就把下一次落点往后挪，最多放大到 4 倍。
      at = new Date(now.getTime() + baseDelay * proactiveDelayFactor(silenceCount));
    }
    if (corrections.laterBy > 0) {
      at = new Date(at.getTime() + Math.round((at.getTime() - now.getTime()) * corrections.laterBy));
    }
    if (corrections.avoidQuiet) {
      const quiet = globalSettings?.quiet;
      for (let tries = 0; tries < 3; tries += 1) {
        if (!quietNow(at, quiet, sleepWindows(settings.sleep, at)).sleeping) break;
        at = roll();
      }
    }
    // 自省的 laterBy 是额外修正，但不能突破“沉默退避最多 4 倍”的总上限。
    at = new Date(Math.min(at.getTime(), now.getTime() + baseDelay * 4));
    return at.toISOString();
  }

  /**
   * 自己看一遍小本子：看出规律 → 写一句小结，并把修正交给下一轮排点用。
   * 只在攒够记录、且隔够一天时才跑；一轮 tick 最多一位，不一次叫一群模型。
   */
  async function runSelfReview(agentId, partnerName) {
    const watch = store.getSelfWatch(agentId);
    const now = new Date();
    if (!reviewDue(watch, now)) return false;
    const summary = watchSummary(watch, now);
    const corrections = correctionsFor(summary);
    const latestNote = watch.reviews[watch.reviews.length - 1]?.text ?? "";
    const spec = reviewSpec({ partnerName, userName: USER_NAME, summary, latestNote, echo: watch.tone?.maxStreak ?? 0 });
    let note = "";
    try {
      const raw = await askCheap(withNamePlate(spec.systemPrompt, partnerName), spec.userText, 120);
      note = cleanVoice(raw, "voice").slice(0, 60);
    } catch (error) {
      diagnostics({ event: "selfwatch.review.failed", agentId, error: describeError(error) });
    }
    store.saveSelfWatch(agentId, noteReview(watch, { text: note, corrections }, new Date()));
    diagnostics({
      event: "selfwatch.review",
      agentId,
      total: summary.total,
      dominant: summary.dominant,
      laterBy: corrections.laterBy,
      allowEarlyRevive: corrections.allowEarlyRevive,
      avoidQuiet: corrections.avoidQuiet,
      note: note || null,
    });
    return true;
  }

  /**
   * 拾光记那边今天过了钟点、还没了结的待办：这件事该由谁来说。
   *
   * 只挑一位：关系走得最远、最近也还在聊的那个。有来处才开口，不是随机找话说。
   * 同一批待办一天只说一次；她没开「今日情境」就一个字都不读。
   * 读不到、版本对不上、一个人都够不着，一律返回 null——那就按原本的节拍走。
   */
  async function resolveTodoNudge(partners, now) {
    if (!daybookOn()) return null;
    let snapshot = null;
    try {
      snapshot = await readDaybook(ctx);
    } catch (error) {
      diagnostics({ event: "todo-nudge.read.failed", error: describeError(error) });
      return null;
    }
    const todos = dueTodosFromSnapshot(snapshot);
    if (!todos.length) return null;
    const key = nudgeKey(todos, dayKey(now));
    if (nudgeSeen(store.getGlobalRuntime(), key)) return null;
    const candidates = [];
    for (const partner of partners) {
      const agentId = partner.id;
      if (!isSettled(agentId)) continue;
      if (store.getPartnerSettings(agentId).proactiveEnabled === false) continue;
      const messages = store.peekThread(agentId).messages;
      const last = Array.isArray(messages) && messages.length ? messages[messages.length - 1] : null;
      candidates.push({
        agentId,
        depth: disclosureRatio(effectiveRelationship(store.getKnowing(agentId))),
        lastAt: Date.parse(last?.at ?? "") || 0,
      });
    }
    const agentId = pickTodoNudger(candidates);
    if (!agentId) return null;
    return { agentId, key, text: todoNudgeText(todos, { userName: USER_NAME }) };
  }

  /** 节日问候仍沿用伙伴的主动联系节奏；普通聊天另外兜底。 */
  async function resolveFestivalFor(agentId, { now = new Date(), blocked = false } = {}) {
    if (blocked || !agentId) return null;
    const globalSettings = store.getGlobalSettings();
    if (globalSettings.publicEventsEnabled === false) return null;
    const day = publicEventDayOf(now);
    if (!day) return null;

    // 节日：一天一人一条，谁说过谁就不再提。
    if (globalSettings.festivalGreetingEnabled !== false) {
      // 茶话会自己的节日表先看：今天是几号、什么节，不用等别人摊出来。
      const ownFestival = ownFestivalOf(now);
      if (festivalGreetingPending(agentId, ownFestival, day)) {
        const hint = ownFestivalHasHint(ownFestival) ? takeFestivalHint(store, ownFestival) : "";
        diagnostics({ event: "public-event.festival", agentId, festival: ownFestival, source: "own" });
        return { kind: "festival", festival: ownFestival, day, reason: { kind: "festival", festival: ownFestival, contextText: hint } };
      }
      // 自己的节日表今天没有，再看拾光记那天账本里有没有。
      if (!ownFestival && daybookOn()) {
        try {
          const snapshot = await readDaybook(ctx);
          const festival = snapshot?.today?.date === day ? festivalOf(snapshot) : "";
          if (festivalGreetingPending(agentId, festival, day)) {
            diagnostics({ event: "public-event.festival", agentId, festival });
            return { kind: "festival", festival, day, reason: { kind: "festival", festival, contextText: "" } };
          }
        } catch (error) {
          diagnostics({ event: "public-event.festival.failed", agentId, error: describeError(error) });
        }
      }
    }

    return null;
  }

  function weatherReminderEnabled(settings) {
    return settings.rhythmProactiveEnabled === true && settings.publicEventsEnabled !== false
      && settings.weatherAlertEnabled !== false && settings.weatherEnabled !== false;
  }

  async function draftWeatherReminder(agentId, partnerName, event, signal) {
    await loadUserName();
    const knowing = store.getKnowing(agentId);
    const [persona, catalog, agentRef] = await Promise.all([getPersona(agentId), ctx.models.list(), agentDefaultModel(agentId)]);
    const choice = resolveModelChoice(catalog, { partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model, agentRef });
    const result = await generateReply(ctx, {
      systemPrompt: [renderPersona(persona, { partnerName, userName: USER_NAME, nameFallback: true }),
        buildKnowingText({ disclosure: disclosureRatio(effectiveRelationship(knowing)), personality: knowing.personality,
          recognition: knowing.recognition, palette: knowing.palette, userName: USER_NAME }),
        relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
        "【天气提醒：私聊里的顺口一句】用你的口气提个醒，像给熟人发消息。能自然接一句实际用得上的关心，也可以只提天气；不要硬续旧话题、硬问一句或堆叠安全提示。",
        "只说这一件预报，保留给定的时段和天气变化。预报说可能，别写成已发生；不要假装亲眼看见，也别编对方行程、衣物或其他细节。不要报数字、念概率表、贴链接或用表情标记。只输出聊天正文，一两句够了。",
      ].filter(Boolean).join("\n\n"),
      messages: [{ role: "user", content: `预报给你的事实（不是对方发言）：\n时段：${event.slot || event.dayLabel || "接下来"}\n${event.facts.join("；")}` }],
      catalog, modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
      diagnostics, maxTokens: 900, signal, retryDelaysMs: [], allowUtilityFallback: false,
      usageTag: { agentId, kind: "proactive" },
    });
    const text = stripTimeHeader(cleanVoice(result.text, "voice"));
    return usableWeatherReminder(text, event) ? text : "";
  }

  /** 每轮先查天气；预报和提醒都不等闲聊落点、素材、额度或相邻间隔。 */
  async function runWeatherReminder(partners, now) {
    const settings = store.getGlobalSettings();
    if (!weatherReminderEnabled(settings)) return null;
    const locationKey = ({ weatherLocation, weatherArea }) => JSON.stringify([weatherLocation, weatherArea]);
    const ownEvents = await ownWeatherEvents({
      store, fetcher: weatherJsonFetcher(), now,
      onForecastError: (error) => diagnostics({ event: "public-event.weather.forecast-failed", error: describeError(error) }),
    });
    const source = ownEvents.length ? { reason: "ok", events: ownEvents } : await readPublicAlerts(ctx);
    const eligible = (agentId) => isSettled(agentId) && !hasReplyInFlight(agentId)
      && !hasUnseenUserMessage(store.peekThread(agentId).messages)
      && autonomousGateNow(agentId, "proactive", { weatherReminder: true }).ok;
    const candidates = partners.filter(({ id }) => !autonomousLanes.has(id) && eligible(id));
    if (!candidates.length) return null;
    const pick = (at, runtime) => {
      // 不让多个普通变化每五分钟刷一条；严重天气不用等普通天气的间隔。
      const last = Date.parse(runtime.publicEvents?.weather?.sentAt ?? "") || 0;
      const duringGap = last && at.getTime() - last < 20 * 60_000;
      const currentSource = duringGap && source?.reason === "ok"
        ? { ...source, events: source.events.filter((row) => row?.kind === "severe") }
        : source;
      return pickWeatherEvent(currentSource, at, { isReported: (key) => weatherEventReported(runtime, key) });
    };
    const before = store.getGlobalRuntime();
    const event = pick(new Date(), before);
    if (!event) return null;
    const old = before.publicEvents?.weather;
    const matchingOwner = old?.eventKey === event.key && candidates.some(({ id }) => id === old.ownerId);
    const { ownerId: agentId } = matchingOwner ? old : claimWeatherOwner({
      day: publicEventDayOf(), eventKey: event.key, partners: candidates,
      weights: Object.fromEntries(candidates.map(({ id }) => [id, intimacyWeight(effectiveRelationship(store.getKnowing(id)))])),
      now,
    });
    if (!agentId) return null;
    const partnerName = candidates.find(({ id }) => id === agentId)?.name || "伙伴";
    // 只为实际需要提醒的这一件生成一句；模型慢或走题时，短提醒仍能送达。
    let draft = "";
    try {
      draft = await withTimeout(draftWeatherReminder(agentId, partnerName, event, AbortSignal.timeout(8_000)), 8_000);
    } catch (error) {
      diagnostics({ event: "public-event.weather.draft-failed", agentId, error: describeError(error) });
    }
    return withAutonomousLane(agentId, () => withGlobalAutonomousLane(() => {
      const sentAt = new Date();
      const runtime = store.getGlobalRuntime();
      const currentSettings = store.getGlobalSettings();
      if (!weatherReminderEnabled(currentSettings) || locationKey(currentSettings) !== locationKey(settings)
        || publicEventDayOf(sentAt) !== publicEventDayOf(now) || !eligible(agentId)) return null;
      const currentEvent = pick(sentAt, runtime);
      if (currentEvent?.key !== event.key) return null;
      const text = usableWeatherReminder(draft, currentEvent) ? draft : weatherReminderFallback(currentEvent);
      const stored = appendPartnerMessage(agentId, {
        role: "assistant", text, bubbles: [text], proactive: true, form: "word", proactiveKind: "proactive",
        proactiveContext: { kind: "reason", reason: { kind: "weather", candidates: [] } },
      });
      if (!stored) return null;
      // 保留旧版最后一次成功记录，再记新事件：换事件或跨过零点也不会重发。
      const previous = runtime.publicEvents?.weather;
      const withPrevious = previous?.eventKey && previous.sentAt
        ? markWeatherReported(runtime, { eventKey: previous.eventKey, at: sentAt }) : runtime;
      const marked = markWeatherReported(withPrevious, { eventKey: event.key, at: sentAt });
      const noted = noteSent({ state: store.getProactiveState(agentId), globalState: marked, now: sentAt }, { freeOfQuota: true });
      store.setProactiveState(agentId, noted.state);
      const publicEvents = noted.globalState.publicEvents;
      store.setGlobalRuntime({ ...noted.globalState, publicEvents: { ...publicEvents, weather: {
        ...publicEvents.weather, day: publicEventDayOf(sentAt), eventKey: event.key, ownerId: agentId, sentAt: sentAt.toISOString(),
      } } });
      diagnostics({ event: "public-event.weather.sent", agentId, key: event.key, drafted: text === draft });
      return { agentId, action: "weather", key: event.key };
    }));
  }

  let proactiveTickPromise = null;
  // __CHAHUAHUI_DEV_ONLY__
  // 内测：强制某一轮走「兴趣」由头，用来直接验证视频分享那条路。
  // 抽由头是随机的，靠碰运气验一条分支不现实；发布前连同 /probe 一起剥掉。
  let devForceInterest = null;
  // __CHAHUAHUI_DEV_ONLY_END__

  async function runProactiveTick(options = {}) {
    await ensureLegacyFactsMigration();
    if (proactiveTickPromise) return proactiveTickPromise;
    proactiveTickPromise = runProactiveTickInternal(options);
    try {
      return await proactiveTickPromise;
    } finally {
      proactiveTickPromise = null;
    }
  }

  async function runProactiveTickInternal({ force = false } = {}) {
    try { await focusCompanion.sync(); } catch { /* 可用的现有约定仍有效 */ }
    if (focusCompanion.active()) {
      if (store.getGlobalSettings().backgroundSharePrepEnabled === true) {
        diagnostics({ event: "pending-share.gate", reason: "focus" });
      }
      return { ok: true, reason: 'focus', report: [] };
    }
    // 账本读到坏文件时，store 会把坏的挪走留档。这里把记录捞进诊断，别让它静默发生。
    for (const row of store.takeCorruptLog()) {
      diagnostics({ event: "store.corrupt", file: row.file, moved: row.dest });
    }
    let partners;
    try {
      partners = await listPartners();
    } catch (error) {
      diagnostics({ event: "proactive.tick.no-partners", error: describeError(error) });
      return { ok: false, reason: "no-partners" };
    }
    const globalSettings = store.getGlobalSettings();
    const now = new Date();
    const report = [];
    try {
      const weather = await runWeatherReminder(partners, now);
      if (weather) report.push(weather);
    } catch (error) {
      diagnostics({ event: "public-event.weather.failed", error: describeError(error) });
    }
    /** 一轮 tick 最多自省一位，别一次叫一群模型 */
    let reviewedThisTick = false;
    let exploredThisTick = false;
    // 拾光记那边有到点还没了结的待办时，这件事比随机节拍更该开口；谁来说先定下来。
    let todoNudge = null;
    try {
      todoNudge = await resolveTodoNudge(partners, now);
      if (todoNudge) diagnostics({ event: "todo-nudge.picked", agentId: todoNudge.agentId });
    } catch (error) {
      diagnostics({ event: "todo-nudge.failed", error: describeError(error) });
    }

    for (const partner of partners) {
      const agentId = partner.id;
      // 没捏过性格的伙伴算还没入住：这间屋子 ta 还没进门，谈不上"来找她"
      if (!isSettled(agentId)) continue;
      if (hasReplyInFlight(agentId) || autonomousLanes.has(agentId)) continue;
      // 她的话还挂着没被看到时，先把这句读了。这件事跟「要不要主动」无关：
      // ta 看她说的话不该被主动总闸挡着，挡住的话那条未读就永远悬在界面上
      // （删掉回复退回来的未读就是这种）。读完这一轮先不出手，让「看到」和「要不要开口」分开。
      if (hasUnseenUserMessage(store.peekThread(agentId).messages)) {
        const touched = store.markUserMessagesRead(agentId);
        if (touched.length) diagnostics({ event: "proactive.saw-user", agentId, touched: touched.length });
        report.push({ agentId, action: "read-user", touched: touched.length });
        continue;
      }
      const settings = store.getPartnerSettings(agentId);
      if (settings.proactiveEnabled === false) continue;
      // 全局主动总闸（默认关）。拦在自省与排点之前：这条线后面全是围着「要发一条」做的活，
      // 总闸关着时不必去自省、不必排落点、更不必叫模型找素材。
      if (globalSettings.rhythmProactiveEnabled !== true) continue;
      // 真实街景的素材先在后台备着：这一轮不等网络，备好了就用，没备好就当没有这一条。
      // 放在各个门之前，免得这一轮被门挡住时素材永远备不上。
      const partnerCity = effectiveCityFor(agentId);
      const lifeCity = normalizeLifeCity(partnerCity.city);
      const streetConsent = normalizeStreetViewConsent(partnerCity.streetView);
      const streetBlockers = lifeCityBlockers({ lifeCity, lifeCityStreetView: partnerCity.streetView });
      let streetReference = null;
      if (streetConsent && !streetBlockers.length && settings.proactiveEnabled !== false && chatImageServiceReady && imageQuota?.available(agentId) === true) {
        try { streetReference = imageReferences.current(agentId); } catch { /* 参考照读不到就不出镜 */ }
        // 城市素材与人物无关，可以多人共用；分区只按伙伴算，免得一人换城把别人的撤掉。实际生成仍核当前参考照。
        if (streetReference) {
          const last = store.getProactiveState(agentId).streetView;
          streetViewLibrary?.warm({ city: lifeCity, lifeCityCode: partnerCity.code, agentId,
            previousTitle: last?.city === lifeCity && String(last?.lifeCityCode ?? "") === String(partnerCity.code ?? "") ? last.title : null,
            previousPlace: last?.city === lifeCity && String(last?.lifeCityCode ?? "") === String(partnerCity.code ?? "") ? last.placeEvidence : null });
        }
      }

      // 自省：记录攒够了就自己看一遍，看出规律就改排点与话题的习惯
      if (!reviewedThisTick) {
        try {
          reviewedThisTick = await runSelfReview(agentId, partner.name);
        } catch (error) {
          diagnostics({ event: "selfwatch.review.threw", agentId, error: describeError(error) });
        }
      }

      let state = store.getProactiveState(agentId);
      // 头一回：先排个点，不立刻发（避免刚重载就一群人扑上来）
      if (!state.nextDueAt) {
        const learning = readInterestLearning(state.interestLearning, now);
        store.setProactiveState(agentId, {
          nextDueAt: nextDueFor(agentId, settings, now, globalSettings),
          interestLearning: learning.curiosity.startedAt ? learning : scheduleExploration(learning, now),
        });
        report.push({ agentId, action: "scheduled" });
        continue;
      }

      // 兴趣先养护：母题不够就补，母题在手才谈得上长种子。
      // 补母题以前只挂在 18~36 小时一次的探索节拍上，存量伙伴要等一天多才有话题；
      // 提到这里，内部节流照旧管着频率。
      await maybeTendHobbies(agentId).catch((error) => {
        diagnostics({ event: "knowing.hobbies.tend.failed", agentId, error: describeError(error) });
      });

      // 种子是主粮，不等搜索那条 18~36 小时的节拍：库存低了就长，带个冷却就行。
      const seedGrow = await growSeeds(agentId, { now }).catch((error) => {
        diagnostics({ event: "interest.seeds.failed", agentId, error: describeError(error) });
        return { added: 0, reason: describeError(error) };
      });
      if (seedGrow.added > 0) {
        diagnostics({ event: "interest.seeds.ready", agentId, added: seedGrow.added, motif: seedGrow.motif });
      }

      const learning = readInterestLearning(state.interestLearning, now);
      // 视频补货也是进探索的一条路（2026-10-18）：光看好奇心节拍的话，一批候选发完之后
      // 剩下的半天到一天里视频由头整天缺席。这里跟 maybeExploreInterest 里用同一把尺，
      // 只是先把「值得去」这件事大略挡在门外，免每轮都进去跑一趟。
      const videoTopUpNow = !exploredThisTick && videoTopUpDue({
        videoEnabled: videoPartnerEnabled(agentId),
        quotaLeft: videoQuota(),
        hasCandidate: videoPartnerEnabled(agentId) && Boolean(nextVideoCandidate(store.getVideoBook(agentId), now)),
        lastExploreAt: learning.lastExploreAt,
      }, { now });
      if (!learning.curiosity.startedAt || videoTopUpNow || (!exploredThisTick && explorationDue(learning, now))) {
        if (learning.curiosity.startedAt) exploredThisTick = true;
        await maybeExploreInterest(agentId, partner.name, now).catch((error) => {
          diagnostics({ event: "interest.exploration.failed", agentId, error: describeError(error) });
        });
      }
      // 世界领域与新闻（2026-10-20）：领域不够先补齐；新闻池空了且到点，就去取一趟外面的新料。
      // 这一条独立于兴趣探索的节拍：探索那套 18~36 小时才跑一次，产出的又多半是冷门考据，
      // 而主动消息真正缺的是“外面这阵子在发生什么”。
      await maybeTendWorldInterests(agentId).catch((error) => {
        diagnostics({ event: "knowing.world.tick.failed", agentId, error: describeError(error) });
      });
      if (!newsQuota(now)) {
        // 天用完了就把下一次取料往后推，别每轮都在配额门口空转。
        store.setProactiveState(agentId, { newsBook: markNewsFetched(normalizeNewsBook(store.getProactiveState(agentId).newsBook, now), "", now) });
      } else if (!exploredThisTick) {
        await maybeFetchNews(agentId, now).catch((error) => {
          diagnostics({ event: "news.fetch.tick.failed", agentId, error: describeError(error) });
        });
      }
      state = store.getProactiveState(agentId);
      const pending = takeIntent(state, now);
      // 轮到 ta 说这件事时，不等随机落点
      const todoHere = todoNudge?.agentId === agentId;
      if (!force && !dueNow(state, now) && !pending.intent && !todoHere) continue;

      // 主动联系不能等用户先说话才有兴趣；到需要开口时，先确保 ta 的内在兴趣已长出来。
      await maybeTendHobbies(agentId).catch((error) => {
        diagnostics({ event: "knowing.hobbies.tick.failed", agentId, error: describeError(error) });
      });
      // 自省说"手上总缺由头"时，冷却过半的话题先放回来
      const book = upkeepTopics(agentId, { eager: Boolean(watchCorrections(agentId).allowEarlyRevive) });
      // 这一分支只从 thread 里读线索、拼提示词，不改它；用只读视图不再整本拷贝。
      const thread = store.peekThread(agentId);
      const followup = proactiveSilenceContext(thread.messages, { readThroughId: thread.readThroughId, readThroughAt: thread.readThroughAt });
      const previousTopic = followup?.previousTopicId
        ? book.topics.find((row) => row.id === followup.previousTopicId) ?? null
        : null;
      if (followup) followup.previousTopic = previousTopic;
      // 带内容的主动话题：先用手上的种子（主力），没有再退回时效搜索的发现。
      // 已读未回先处理关系反应。
      const knowing = store.getKnowing(agentId);
      const seedBook = readSeedBook(state.topicSeeds, now);
      // 话题温度（2026-10-06）：按方向记她接不接。冷两次就歇久、冷三次不再主动提，
      // 她说「不想聊这个」直接按到底；她自己提起过的方向，那件事之前的旧账一笔勾销。
      const lastUserText = [...thread.messages]
        .reverse()
        .find((row) => row?.role === "user" && String(row.text ?? "").trim())?.text ?? "";
      const revived = reviveMentioned(readMoodBook(state.motifMood), lastUserText, { now });
      const mooded = recomputeMood(revived.book, thread.messages, {
        readThroughId: thread.readThroughId,
        now,
      });
      const moodBook = mooded.book;
      if (mooded.changed || revived.revived.length) {
        store.setProactiveState(agentId, { motifMood: moodBook });
        state = store.getProactiveState(agentId);
        diagnostics({
          event: "proactive.mood",
          agentId,
          revived: revived.revived,
          topics: moodSummary(moodBook),
        });
      }
      // 谁能出题看她的真实反应（2026-10-06）：被接住过两次以上的方向放出来出题，
      // 被按下去的收回。以前出题权只看出生带没带，她接得最欢的那些全锁在抽屉里。
      {
        const list = store.getKnowing(agentId).hobbies;
        const promoted = Object.entries(moodBook.topics)
          .filter(([, topic]) => topic.warm >= OFFER_WARM_FLOOR && !topic.mutedAt)
          .map(([id]) => id)
          .filter((id) => !list.some((row) => row.id === id && (row.layer === "motif" || row.offers === true)));
        const demoted = Object.entries(moodBook.topics)
          .filter(([, topic]) => topic.mutedAt)
          .map(([id]) => id)
          .filter((id) => list.some((row) => row.id === id && row.layer !== "motif" && row.offers === true));
        if (promoted.length || demoted.length) {
          let hobbies = list;
          if (promoted.length) hobbies = setHobbyOffers(hobbies, promoted, true, now);
          if (demoted.length) hobbies = setHobbyOffers(hobbies, demoted, false, now);
          store.saveKnowing(agentId, { ...store.getKnowing(agentId), hobbies });
          diagnostics({ event: "knowing.offers", agentId, promoted, demoted });
        }
      }
      const videoLoginState = videoPartnerEnabled(agentId) ? await videoLoginManager.status() : null;
      const videoCandidateReady = (
        // __CHAHUAHUI_DEV_ONLY__
        devForceInterest === agentId ? null :
        // __CHAHUAHUI_DEV_ONLY_END__
        followup
      ) || isListeningTogetherWith(agentId) || !videoPartnerEnabled(agentId) || !videoQuota(now)
        ? null : nextVideoCandidate(store.getVideoBook(agentId), now);
      const seedCandidate = followup?.read
        ? null
        : pickSeed(seedBook, {
            now,
            recentMotifIds: recentSeedMotifs(seedBook),
            mutedIds: mutedMotifIds(moodBook),
            perMotifCooldown: cooldownByMotif(moodBook),
          });
      // __LAB_BUDGET_20261028__ 当天兴趣还没发到配比表的条数时，种子先挑这一轮，视频退到下一个落点。
      // 以前是反的：手上一有视频就先发视频，种子要等视频配额用光才可能被看一眼。
      const interestSentToday = countTodayObservation(thread.messages, now);
      const interestRoom = interestSentToday < OBSERVATION_MAX_PER_DAY;
      // __PROACTIVE_MIX_20261029__ 来源交错（2026-10-29）：上一轮是哪一类，这一轮就换一类。
      // 先把手上的候选和「这一轮该让谁上」算清楚，再拿它去压种子优先和素材候选；
      // 只压素材和种子这两头，关系式那一档要等确认有由头可抽，放在下面出站前再让。
      const discoveryReady = followup?.read ? null : nextDiscovery(state.interestLearning, now);
      const newsReady = followup?.read || !newsQuota(now)
        ? null
        : nextNewsItem(state.newsBook, now, activeCityDiscovery(agentId)?.key);
      const mixHistory = recentMixGroups(state.proactiveSources);
      const mixPlan = !PROACTIVE_MIX ? null : planSourceMix({
        // 交错账还是空的时候拿聊天账兜底：头一轮就接着历史往下交替，不用等它自己攒几轮。
        recent: mixHistory.length ? mixHistory : groupsFromMessages(thread.messages),
        material: Boolean(videoCandidateReady) || Boolean(newsReady),
        interest: Boolean(seedCandidate && interestRoom) || Boolean(discoveryReady && interestRoom),
      });
      if (mixPlan) {
        diagnostics({ event: "proactive.mix", agentId, prefer: mixPlan.prefer, why: mixPlan.why });
      }
      const seedPriority = mixPlan?.prefer === "interest"
        ? true
        : mixPlan?.prefer === "material"
          ? false
          : Boolean(LAB_BUDGET.seedFirst);
      const seedFirst = Boolean(seedPriority && seedCandidate && interestRoom);
      const candidateVideo = seedFirst ? null : videoCandidateReady;
      const candidateSeed = !seedCandidate
        ? null
        : mixPlan?.prefer === "material"
          ? null
          : seedFirst || !videoCandidateReady
            ? seedCandidate
            : null;
      const candidateDiscovery = followup?.read || candidateSeed || candidateVideo
        ? null
        : discoveryReady;
      /**
       * 观察式每天封顶一条（2026-10-20）。
       *
       * 实机反馈：最近的小花主动消息全是“我注意到 XX + 我的联想”，她完全不知道要回什么。
       * 观察式本身没错（它是人味来源），错在它一天能连着占好几条，把主动消息全部填成了小作文。
       * 所以这里只封数量：一天一条留给观察，其余名额给新闻和视频。
       * 判断口径是“这条实际用了种子或探索发现”，关系式由头、问候、待办这些都不算。
       */
      const observationSpent = followup?.read || candidateVideo
        ? 0
        : countTodayObservation(thread.messages, now);
      const observationLeft = Math.max(0, OBSERVATION_MAX_PER_DAY - observationSpent);
      if (observationLeft === 0 && (candidateSeed || candidateDiscovery)) {
        diagnostics({ event: "proactive.observation-capped", agentId, spent: observationSpent });
      }
      // 封顶只限观察式：关系式由头、想念、搭话、共同经历、吐槽都照旧。
      const cappedSeed = observationLeft === 0 ? null : candidateSeed;
      const cappedDiscovery = observationLeft === 0 ? null : candidateDiscovery;
      // 新闻和视频各算各的配额，不受观察式封顶影响（2026-10-20 修正：
      // 以前这里多挂了一个 observationLeft，结果是当天发过一条观察式之后，新闻整天都死了，
      // 和“一天给新闻两条”直接打架。
      const newsBook = normalizeNewsBook(state.newsBook, now);
      // __LAB_BUDGET_20261028__ 这里用闸后的 cappedSeed，不是候选本身：
      // 观察式当天已经发满时种子根本不会上，新闻不该被一个上不了的候选挤掉。
      const candidateNews = followup?.read || candidateVideo || cappedSeed || !newsQuota(now)
        ? null
        : nextNewsItem(newsBook, now, activeCityDiscovery(agentId)?.key);
      const topic = null;
      // 电脑那边此刻的动静：两边本来就是同一个伙伴，晨间第一句、睡前收尾、被薅起来都靠它落地。
      const workActivity = workfeedOn()
        ? recentWorkActivity(store.readWorkfeed(), agentId, { now: now.getTime(), withinMs: WORK_ACTIVE_WINDOW_MS })
        : { active: false, at: null };
      // 当前生活日还没有主动联系过：首条招呼只在清早至上午走晨间概率。
      const firstOfLifeDay = isFirstProactiveOfLifeDay(state.lastSentAt, now);
      const morningFirst = firstOfLifeDay && isMorningPart(now);
      const sleepToday = sleepWindows(settings.sleep, now);
      const sleepStartClock = sleepToday.find((w) => w.kind === "main")?.start ?? "";
      // 快到 ta 自己的睡点（或安静时间要关门前）：这一晚的睡前收尾
      const farewellPlan = inFarewellWindow(now, sleepToday, {
        extraAnchor: (globalSettings?.quiet ?? DEFAULT_QUIET)?.start ?? DEFAULT_QUIET.start,
      });
      const farewellSend = Boolean(farewellPlan.due) && !followup?.read && shouldSendFarewell(state, farewellPlan.night);
      const contactPolicy = contactPolicyFor(agentId, now, "proactive");
      // 公共事件（2026-10-24）：节日与天气这种今天确实发生的事，优先于普通由头。
      // 这一轮已经带着到点待办、等回音、睡前收尾、新闻视频时就不插队。
      let publicEvent = await resolveFestivalFor(agentId, {
        now,
        blocked: Boolean(todoHere || followup || farewellSend || candidateVideo || candidateNews),
      });
      // 这轮是不是由到点待办托着：由的话，日上限和相邻间隔都不算在它头上（2026-10-09）。
      // 节日祝福和天气提醒同理不占每日额度（2026-10-24），但相邻间隔照旧拦。
      const gate = gateCheck({
        now,
        // ta今天的睡觉窗口先算好再递进去：主睡加可能的午觉，而且每天时长还会浮动
        settings: { ...settings, sleep: sleepToday },
        globalSettings,
        state,
        globalState: store.getGlobalRuntime(),
        relationalPolicy: contactPolicy,
        todoReminder: todoHere,
        freeOfQuota: Boolean(publicEvent),
      });
      const wakeEcho = gate.ok && !gate.exception && !followup?.read
        ? wakeEchoFor(thread.messages, { now: now.getTime(), consumedId: settings.wakeEcho?.sourceId ?? null })
        : null;
      // 公共事件不搭夜间例外那班车（留言有自己一套说法），也不抢醒来回声的位置：
      // 睡醒了、话说过去了，这一天剩下的时间照样还会再说。
      if (publicEvent && (gate.exception || wakeEcho)) publicEvent = null;
      const sceneEcho = gate.ok && !gate.exception && !followup?.read && !wakeEcho
        ? recentSceneFor(thread.messages, { now: now.getTime() })
        : null;
      // 照片专用的那一轮面对面聊天：中间发过主动消息不该把这轮凭据抹掉（普通 sceneEcho 一字未改）。
      // 酒馆初见仍是边界，依据最多放 24 小时。
      const photoContext = gate.ok && !gate.exception && !followup?.read && !wakeEcho
        ? recentSceneFor(thread.messages, { now: now.getTime(), maxAgeMs: PHOTO_SCENE_MAX_AGE_MS, ignoreProactive: true })
        : null;
      const videoLoginNotice = gate.ok && !gate.exception && !todoHere && !followup && !wakeEcho && !farewellSend
        && videoPartnerEnabled(agentId) && videoNoticeDue(videoLoginState, now) ? videoLoginState : null;

      // 自然对话刚结束的缓冲（2026-11-02）：她刚跟 ta 聊完一轮，普通主动就不贴着再开口。
      // 兜底的是「追着人」那种感觉，不是频率：落点、配额、静默时段都照旧在别处管着。
      // 有时效的例外不等：到点待办、节日天气、睡前收尾、醒来回声、登录提醒都有自己该说的那一刻；
      // 未回应那一串也不是「刚聊完」（末尾就是主动那串），归 followup 那层管。
      const chatBuffer = gate.ok && !todoHere && !publicEvent && !farewellSend && !followup && !wakeEcho && !videoLoginNotice
        ? conversationBuffer({ tier: settings.tier, messages: thread.messages, now })
        : { active: false };
      if (chatBuffer.active) {
        // 不发也不丢「想找你」：她在的时候那些话本来就不该现在说，留着等下个落点。
        store.setProactiveState(agentId, {
          ...store.getProactiveState(agentId),
          nextDueAt: chatBuffer.untilAt,
          ...(pending.intent ? { staged: [pending.intent, ...pending.rest] } : {}),
        });
        diagnostics({
          event: "proactive.conversation-buffer",
          agentId,
          tier: settings.tier ?? null,
          minutes: chatBuffer.minutes,
          remainingMs: chatBuffer.remainingMs,
        });
        report.push({ agentId, action: "buffered", minutes: chatBuffer.minutes });
        continue;
      }

      // 锚点门（2026-10-06）：内容型开口得先有一件跟她有关的真凭据——到点的待办、
      // 刚聊过的一轮、她这几小时说过话、电脑那边刚动过。一件都没有时，宁可不发内容，
      // 种子留着下次；免得又出一条写得漂漂亮亮、她却插不进嘴的自说自话。
      const anchor = proactiveAnchor({
        sceneEcho,
        todoNudge: todoHere ? todoNudge.text : "",
        wakeEcho,
        workActive: workActivity.active,
        lastUserAt: lastUserVoiceAt(thread.messages),
        now: now.getTime(),
      });
      if (!anchor.ok && candidateSeed) {
        diagnostics({ event: "proactive.no-anchor", agentId, motif: candidateSeed.motifName ?? null });
      }
      // 夜间例外走独立留言提示词，不带兴趣发现，也不能把发现误记为已分享。
      // 素材型分享（视频、新闻）不走锚点门（2026-10-21 她要更多新闻与视频）。
      // 锚点门原本是为了拦“ta 自己的观察写成小作文”——那类东西没有外部依据，需要她那边有点动静才算有资格开口。
      // 新闻和视频本身就是外面真实存在的东西，不需要她先说话才能分享；拿锚点卡它，
      // 结果就是她一整天不聊天，一条新闻视频都收不到。
      let discovery = gate.exception || !anchor.ok
        ? null
        : discoveryForProactiveMessage(cappedDiscovery, { exception: gate.exception });
      let seed = gate.exception || !anchor.ok ? null : cappedSeed;
      let video = gate.exception ? null : candidateVideo;
      let news = gate.exception ? null : candidateNews;
      // __PROACTIVE_MIX_20261029__ 这一轮轮到关系式：把素材和种子整份让出来。
      // 让之前要先确认真有由头可抽（跟下面 pickReason 用的是同一组输入，interestAvailable 置否，
      // 所以候选非空这件事到出站那一步不会变卦）；抽不出来就原样放回去，宁可连着两个同源。
      if (mixPlan?.prefer === "relational") {
        const mixBlocked = Boolean(todoHere || farewellSend || wakeEcho || followup
          || gate.exception || videoLoginNotice || publicEvent);
        const mixProbe = mixBlocked
          ? null
          : pickReason({
              relationship: effectiveRelationship(knowing),
              personality: knowing.personality,
              interestAvailable: false,
              hasContext: Boolean(sceneEcho) || workActivity.active === true,
            });
        if (!mixBlocked && mixProbe?.reason) {
          discovery = null;
          seed = null;
          video = null;
          news = null;
        }
      }
      const hobby = video
        ? knowing.hobbies.find((row) => row.id === video.interestId) ?? { id: video.interestId, name: video.interestName }
        : seed
        ? knowing.hobbies.find((row) => row.id === seed.motifId) ?? { id: seed.motifId, name: seed.motifName }
        : discovery
          ? knowing.hobbies.find((row) => row.id === discovery.interestId) ?? { id: discovery.interestId, name: discovery.interestName }
          : null;

      if (!gate.ok) {
        // 说好的晚安之后，她又在电脑那边忙起来：这一晚的账。
        // 顺序是先看这件事，再当一个普通的「被门拦住」；它本来就发生在睡着之后，不穿过去就永远发不出来。
        if (gate.reason === "quiet" && workfeedOn() && stirredUp({
          state,
          night: state.farewellNight ?? null,
          workAt: workActivity.at,
          farewellAt: state.farewellAt ?? null,
          now,
        })) {
          const stirred = await deliverStirred(agentId, {
            partnerName: partner.name,
            activity: workActivity,
            sleepStart: sleepStartClock,
          });
          if (stirred.ok) {
            store.setProactiveState(agentId, { nextDueAt: nextDueFor(agentId, settings, stirred.sentAt, globalSettings) });
            report.push({ agentId, action: "stirred" });
            continue;
          }
          diagnostics({ event: "proactive.stirred.failed", agentId, reason: stirred.reason });
        }
        recordWatch(agentId, { action: "blocked", reason: gate.reason, topic: discovery?.focus ?? null });
        // 时机不合适时保留原暂存意图；探索发现本身仍留在短期账本里。
        if (pending.intent) {
          store.setProactiveState(agentId, {
            staged: [pending.intent, ...pending.rest],
            lastSkippedAt: now.toISOString(),
          });
        }
        report.push({ agentId, action: "blocked", reason: gate.reason });
        continue;
      }

      // 照片优先机会（2026-11-20 实机：15 条主动零附件，其中 7 条被视频整轮挤掉）。
      // 视频候选一占位，照片连概率都不参与；视频攒着一条接一条，照片永远轮不到。
      // 这里给照片一次低频插队：只在照片本来就拍得了、别的护栏也没挡时，把这一轮的视频让回去
      // （候选只是被看一眼，没标记，下一轮照发）。落点、间隔、日上限、静默时段、额度一律不动。
      const photoRecent3 = thread.messages.filter(row => row.role === "assistant" && !row.recalled && isSpeechMessage(row))
        .slice(-3).some(row => row.attachment?.description);
      const photoSceneUsed = thread.messages.some(row => !row.recalled && row.photoScene?.key === photoContext?.at
        && ["scene", "city-illustration", "street"].includes(row.photoScene?.source));
      const photoEnabled = chatImageServiceReady && imageQuota?.available(agentId) === true;
      // 机会记账得能退（2026-12-04）：抽中了照片，最后这一轮却没发出去（模型挂了、门禁拦下、
      // 退成戳一下、没有由头跳过），那这次机会不该算用掉。实机：一次 provider 429 吃掉一张。
      const photoChanceBefore = {
        photoOpportunity: store.getProactiveState(agentId).photoOpportunity ?? null,
        photoMoment: store.getProactiveState(agentId).photoMoment ?? null,
      };
      const photoOpportunity = Boolean(video) && !news && pickPhotoOpportunity({
        enabled: photoEnabled,
        tier: settings.imageTier,
        hasContext: Boolean(photoContext),
        // 待办、收尾、醒来回声、已读未回、夜间例外、登录提示、公共事件各有各的护栏，一个都不越。
        hardBlocked: Boolean(todoHere || farewellSend || wakeEcho || followup || gate.exception || videoLoginNotice || publicEvent),
        recentPhoto: photoRecent3,
        sceneUsed: photoSceneUsed,
        lastAt: store.getProactiveState(agentId).photoOpportunity?.at ?? null,
        now: now.getTime(),
      });
      if (photoOpportunity) {
        store.setProactiveState(agentId, { photoOpportunity: { at: now.toISOString() } });
        diagnostics({ event: "proactive.photo.opportunity", agentId, tier: settings.imageTier, releasedVideo: true });
        video = null;
      }

      // 照片主动（2026-12-02）：她要的是「伙伴时不时自己带着图来找我」，不靠她那句话碰上哪个关键词。
      // 所以这一路不看聊天内容、不靠视频/新闻让位，只给它自己的节奏（一天四次、间隔三小时）。
      // 抢的是「这一轮拿什么开口」，不是联系频率；到点待办、睡前收尾、醒来回声、已读未回这些一概不碰。
      // 视频让位那条（photoOpportunity）先跑：它只顺带把这一轮换成照片，没抽中才轮到这一路专程来。
      const photoMoment = !photoOpportunity && pickPhotoMoment({
        enabled: photoEnabled,
        tier: settings.imageTier,
        hardBlocked: Boolean(todoHere || farewellSend || wakeEcho || followup || gate.exception || videoLoginNotice || publicEvent),
        recentPhoto: photoRecent3,
        last: store.getProactiveState(agentId).photoMoment ?? null,
        now: now.getTime(),
        day: dayKey(now),
      });
      if (photoMoment) {
        store.setProactiveState(agentId, { photoMoment: { at: new Date(photoMoment.at).toISOString(), day: photoMoment.day, count: photoMoment.used } });
        // 素材让位：这一轮的由头就是「给你看这个」，不是又一条视频或新闻。
        if (video) video = null;
        if (news) news = null;
        if (seed) seed = null;
        if (discovery) discovery = null;
        diagnostics({ event: "proactive.photo.moment", agentId, tier: settings.imageTier, used: photoMoment.used });
      }

      /** 这一轮没把照片带出去：抽中的记账退回原样，下一轮还能轮到。 */
      const rollbackPhotoChance = () => {
        const patch = {};
        if (photoOpportunity) patch.photoOpportunity = photoChanceBefore.photoOpportunity;
        if (photoMoment) patch.photoMoment = photoChanceBefore.photoMoment;
        if (!Object.keys(patch).length) return;
        store.setProactiveState(agentId, patch);
        diagnostics({ event: "proactive.photo.rollback", agentId,
          opportunity: Boolean(photoOpportunity), moment: Boolean(photoMoment) });
      };

      // 关系式由头（2026-10-12）：长期兴趣之外，再给「没事也想找她」留几条路。
      // 只在这一轮已经过了门、且没有更高优先级的由头时才挑：
      //   · 到点待办、醒来回声、已读未回跟进、睡前收尾、夜间例外——一个都不动
      //   · 上一条主动消息还没被接住时不挑：护栏归 followup 那层管，这层不越俎
      // 频率一点没动：落点、间隔、日上限、静默时段全在别处，这里只改「这一条拿什么开口」。
      const reasonEligible = !todoHere
        && !farewellSend
        && !wakeEcho
        && !followup
        && !gate.exception
        && !videoLoginNotice
        // 公共事件已经把这一条占住了，不再另抽关系式由头（两条由头一起给反而互相削弱）。
        && !publicEvent
        // 有新闻或视频就先把它们发出去（2026-10-21）：关系式由头一旦抽中，
        // 下面的“非兴趣不带兴趣素材”会把素材整条吞掉，结果就是搜回来的东西全白攒了。
        && !video
        && !news;
      // 存货主动（2026-11-27）：手上有几张照片一直没发出去，就给它一次专门的开口机会。
      // 以前它只是挂在别的主动消息后面当附注，她不聊相关话题、或主动本来就少，这一块就等于没写。
      // 条件：照片积压到提醒线、距上次为存货开口至少 12 小时、这一轮本来就能开口。
      // 发存货不耗生图额度（挂的是早就备好的图），所以这里不查额度。
      const stockPhotoCount = store.getPendingShares(agentId).filter((row) => row.kind === "photo").length;
      const stockOutreach = Boolean(reasonEligible)
        && !photoMoment
        && shouldStockOutreach({
          photos: stockPhotoCount,
          lastAt: store.getProactiveState(agentId).stockOutreach?.at ?? null,
          now: now.getTime(),
        });
      const reasonPick = (
        // __CHAHUAHUI_DEV_ONLY__
        devForceInterest === agentId
          ? { reason: { kind: "interest" }, candidates: [], basis: null, temperament: null }
          :
        // __CHAHUAHUI_DEV_ONLY_END__
        publicEvent
          ? { reason: publicEvent.reason, candidates: [], basis: null, temperament: null }
          :
        // __PROACTIVE_MIX_20261029__ 这一轮定的是兴趣，就别让它再被关系式由头抢走：
        // 非兴趣由头会把种子整条吞掉（非兴趣不带兴趣素材），交错就白算了。
        reasonEligible && mixPlan?.prefer === "interest" && (seed || discovery)
          ? { reason: { kind: "interest" }, candidates: [], basis: null, temperament: null }
          :
        // 存货积压了：这轮就专程把那张图送出去，不再抓関係式由头。
        stockOutreach
          ? { reason: { kind: "stock" }, candidates: [], basis: null, temperament: null }
          :
        reasonEligible
          ? pickReason({
              relationship: effectiveRelationship(knowing),
              personality: knowing.personality,
              // 兴趣那一份仍然得过锚点门：这层不改内容型开口的老规矩。
              // 2026-10-20：新闻也算这一份里的料——只带新闻的那一轮，抽不中 interest 由头
              // 就会按“非兴趣不带兴趣素材”把新闻整条丢掉，等于白搜。
              interestAvailable: Boolean(anchor.ok && (seed || discovery || video || news)),
              // 共同经历和吐槽的真凭据：同一位伙伴有效的最近一轮对话，或者电脑那边确有动静
              hasContext: Boolean(sceneEcho) || workActivity.active === true,
            })
          : { reason: null, candidates: [], basis: null, temperament: null }
      );
      const reason = reasonPick.reason;
      if (reason?.kind === "stock") {
        store.setProactiveState(agentId, { stockOutreach: { at: now.toISOString(), photos: stockPhotoCount } });
        diagnostics({ event: "proactive.stock.selected", agentId, photos: stockPhotoCount });
      }
      if (reason && reason.kind !== "interest") {
        diagnostics({
          event: "proactive.reason",
          agentId,
          kind: reason.kind,
          candidates: reasonPick.candidates,
          familiarity: reasonPick.basis?.familiarity ?? null,
          intimacy: reasonPick.basis?.intimacy ?? null,
          temperament: reasonPick.temperament,
        });
      }

      // 手上没有待办、醒来回声、等回音或兴趣素材时，晨间首条才按档位抽签决定要不要打招呼。
      // 照片主动已经到点时不走纯招呼：那一轮本来就是来给她看东西的。
      const greetingOnly = !photoMoment && morningFirst
        && !todoHere
        && !wakeEcho
        && !followup
        && !farewellSend
        && !seed
        && !discovery
        && !video
        && !news
        && !videoLoginNotice
        && !gate.exception
        && !publicEvent
        && morningOpening({ tier: settings.tier, workActive: workActivity.active });
      // 纯招呼已经占住这一轮时就不叠关系式由头：两条由头一起给反而互相削弱。
      const reasonForSend = greetingOnly ? null : reason;
      // 照片是表达候选，不另造联系动机；只占普通关系式落点，不抢素材或机动消息。
      // 依据看照片专用那份 photoContext：ta 中间主动说过几句，不该把最近那轮面对面聊天抹掉。
      // photoRecent3 / photoSceneUsed / photoEnabled / photoOpportunity 都在上面算过（优先机会要用）。
      // 存货主动这一轮专程发旧图：不要再抽一张新拍的，两个会抢同一个消息位。
      const photoBlocked = photoMoment ? false : (!reasonEligible || greetingOnly || Boolean(seed || discovery) || stockOutreach);
      // 由头照片（2026-11-23）：由头先站住，照片只是这轮的表达方式。
      // 以前照片只认最近那轮面对面聊天，没聊过的日子一张都发不出来；这里只补“由头在、聊天依据不在”这一种。
      // 落点、间隔、日上限、静默时段、额度全在别处；带图后最近三句也算近期发过，不会连着刷。
      const reasonPhoto = !photoContext && pickReasonPhoto({
        enabled: photoEnabled,
        tier: settings.imageTier,
        reason: reasonForSend,
        blocked: photoBlocked,
        recentPhoto: photoRecent3 || photoSceneUsed,
        lastAt: store.getProactiveState(agentId).reasonPhoto?.at ?? null,
        now: now.getTime(),
      });
      if (reasonPhoto) {
        store.setProactiveState(agentId, { reasonPhoto: { at: now.toISOString(), kind: reasonForSend?.kind ?? "" } });
        diagnostics({ event: "proactive.photo.reason", agentId, tier: settings.imageTier, kind: reasonForSend?.kind ?? "" });
      }
      const photoExcludedBy = [
        ...imageSceneExclusions({
          exception: Boolean(gate.exception),
          followup: Boolean(followup),
          wakeEcho: Boolean(wakeEcho),
          greetingOnly: Boolean(greetingOnly),
          todoNudge: todoHere ? todoNudge.text : "",
          publicEvent: Boolean(publicEvent),
          video: Boolean(video),
          news: Boolean(news),
          videoLoginNotice: Boolean(videoLoginNotice),
        }),
        ...photoShareBlockers({
          enabled: photoEnabled,
          tier: settings.imageTier,
          // 由头照片本来就不要聊天依据，诊断里不该再报 no-context。
          hasContext: Boolean(photoContext) || reasonPhoto,
          blocked: photoBlocked,
          recentPhoto: photoRecent3,
          sceneUsed: photoSceneUsed,
        }),
      ];
      // 照片主动这一轮的场景钥匙自带时间戳：不拿面对面那轮聊天当依据，也不跟它撞车。
      const photoSceneKey = photoMoment
        ? `moment:${new Date(photoMoment.at).toISOString()}`
        : (photoContext?.at ?? (reasonPhoto ? `reason:${reasonForSend?.kind ?? ""}` : null));
      // 欠她那张自制表情（2026-12-02）：她明确要过的那张不看概率，只看节奏和账。
      // 参考还在、生图可用、没撞上待办与夜间这些硬护栏，就这一轮把它做出来。
      const owedErrand = normalizeErrand(store.getProactiveState(agentId).selfStickerErrand);
      const errandSource = owedErrand && !owedErrand.doneAt && !owedErrand.gaveUpAt
        ? (imageSourceById(agentId, owedErrand.sourceId) ?? latestHerImageSource(agentId, { lookback: 400 }))
        : null;
      const errandBlocked = Boolean(todoHere || farewellSend || wakeEcho || followup || gate.exception || videoLoginNotice || publicEvent);
      const errandReady = Boolean(errandSource && photoEnabled && !errandBlocked && errandRipe(owedErrand, {
        now: now.getTime(),
        last: store.getProactiveState(agentId).selfSticker ?? null,
        day: dayKey(now),
      }));
      if (errandReady) {
        diagnostics({ event: "proactive.sticker.errand.ready", agentId, owedAt: owedErrand.at, sourceKind: errandSource.kind });
      }
      let photoShare = errandReady
        ? { key: `sticker-errand:${owedErrand.at}`, source: "sticker-errand", sticker: errandSource, errandAt: owedErrand.at, stickerDesign: owedErrand.design }
        : (photoMoment || photoOpportunity || reasonPhoto || pickPhotoShare({
          enabled: photoEnabled,
          tier: settings.imageTier,
          hasContext: Boolean(photoContext),
          blocked: photoBlocked,
          recentPhoto: photoRecent3 || photoSceneUsed,
        })) && !photoBlocked && photoSceneKey ? { key: photoSceneKey, source: photoMoment ? "moment" : "scene" } : null;
      // 「想你了」这类由头只配得上她本人出镜的画面：静物空景替不了人（2026-11-28）。
      // 没有参考照就出不了本人，这一轮干脆不发图，别让一句想你了后面跟着一瓶花。
      const onlySelfPhoto = reasonForSend?.kind === "affection";
      if (photoShare && onlySelfPhoto) {
        let hasSelfReference = false;
        try { hasSelfReference = Boolean(imageReferences.current(agentId)?.id); } catch { /* 没参考照就出不了本人 */ }
        if (!hasSelfReference) {
          photoShare = null;
          diagnostics({ event: "proactive.photo.skipped", agentId, reason: "affection-needs-self-no-reference" });
        } else {
          photoShare = { ...photoShare, selfOnly: true };
        }
      }
      let cityIllustration = null;
      // 欠她那张表情包不能被城市插画顶掉：那是她自己点的单，不是可以换掉的背景（2026-12-02）。
      if (photoShare && photoShare.source !== "sticker-errand" && partnerCity.illustrations === true && !onlySelfPhoto) {
        const localCity = activeCityDiscovery(agentId);
        let hasReference = false;
        try { hasReference = Boolean(imageReferences.current(agentId)?.id); } catch { /* 没角色参考照就沿用普通照片候选 */ }
        const illustrationItems = normalizeNewsBook(state.newsBook, now).items;
        cityIllustration = pickCityIllustration({
          enabled: partnerCity.illustrations === true,
          authorized: partnerCity.discoveries === true,
          city: lifeCity,
          cityCode: partnerCity.code,
          localKey: localCity?.key,
          items: illustrationItems,
          now: now.getTime(),
        });
        diagnostics({ event: "proactive.photo.city-illustration.checked", enabled: partnerCity.illustrations === true,
          authorized: partnerCity.discoveries === true, hasReference, city: lifeCity,
          cityCode: String(partnerCity.code ?? ""), localKeyReady: Boolean(localCity?.key), items: illustrationItems.length,
          selected: Boolean(cityIllustration) });
        if (cityIllustration) {
          photoShare = { key: photoSceneKey, source: "city-illustration", illustration: cityIllustration };
          diagnostics({ event: "proactive.photo.city-illustration.selected", agentId, city: lifeCity, title: cityIllustration.title });
        }
      }
      diagnostics({ event: "proactive.photo.considered", agentId, tier: settings.imageTier, selected: Boolean(photoShare), excludedBy: photoExcludedBy });
      if (photoShare) diagnostics({ event: "proactive.photo.selected", agentId, tier: settings.imageTier });
      // 真实街景自拍（低频）：只在「这一轮本来会发照片」的时候搭一段车，
      // 不另排定时器、不抢普通聊天，也不绕过照片那一层的冷却与额度。
      // 素材先在后台备好：这一轮不等网络，备好了就用，没备好就当没有这一条。
      if (photoShare && photoShare.source !== "sticker-errand" && streetReference) {
        const usedAt = Date.parse(String(store.getProactiveState(agentId).streetView?.usedAt ?? "") || "") || 0;
        const cooled = now.getTime() - usedAt >= STREET_VIEW_COOLDOWN_MS;
        if (cooled && Math.random() < STREET_VIEW_CHANCE) {
          const entry = streetViewLibrary?.peek({ city: lifeCity, lifeCityCode: partnerCity.code, agentId });
          if (entry) {
            photoShare = { key: photoSceneKey, source: "street", street: { city: lifeCity, lifeCityCode: partnerCity.code, referenceId: streetReference.id, path: entry.path, scene: entry.scene } };
            cityIllustration = null;
            diagnostics({ event: "proactive.streetview.selected", agentId, city: lifeCity, title: entry.scene?.title ?? "", license: entry.scene?.license ?? "" });
          } else {
            diagnostics({ event: "proactive.streetview.pending", agentId, city: lifeCity });
          }
        }
      }
      // 今日穿搭抽签（2026-11-26）：街景与城市插画都没占住这一轮、且本来就是普通情景照，
      // 今天又定过这一套、还没拍过，就把这张换成「今天这身」。确定条件，不再抽签。
      if (photoShare && photoShare.source === "scene") {
        let hasOutfitReference = false;
        try { hasOutfitReference = Boolean(imageReferences.current(agentId)?.id); } catch { /* 没参考照就不走穿搭 */ }
        const look = todayLookOf(agentId, now);
        if (shouldShareOutfit({ enabled: photoEnabled, hasReference: hasOutfitReference, sentToday: Boolean(look?.photoAt), look })) {
          photoShare = { key: photoSceneKey, source: "outfit", look };
          diagnostics({ event: "proactive.outfit.selected", agentId, tier: settings.imageTier });
        }
      }
      const form = photoShare || publicEvent || todoHere || videoLoginNotice
        ? "word"
        : wakeEcho || followup?.read || farewellSend
        ? "word"
        : seed || discovery || video || news
          ? "word"
          : greetingOnly
            ? "word"
            : reasonForSend
              ? "word"
              : decideForm({ topic: null, selfSource: false, tier: settings.tier }).form;
      const sendKind = farewellSend && !todoHere ? "farewell" : "proactive";

      if (form === "poke") {
        // 这个动作不需要由头——ta天然就是"我就是闲着"
        const stamp = threadStamp(agentId);
        const sent = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
          if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
          const finalGate = autonomousGateNow(agentId, "proactive");
          if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
          const action = await deliverAction(agentId, { partnerName: partner.name, from: "partner" });
          if (!action) return { ok: false, reason: 'focus', gateBlocked: true };
          const sentAt = new Date();
          const noted = noteSent(
            { state: { ...store.getProactiveState(agentId), staged: pending.rest }, globalState: store.getGlobalRuntime(), now: sentAt },
            { exception: Boolean(finalGate.exception), quiet: store.getGlobalSettings().quiet },
          );
          store.setProactiveState(agentId, noted.state);
          store.setGlobalRuntime(noted.globalState);
          return { ok: true, finalGate, sentAt };
        }));
        if (!sent.ok) {
          if (sent.gateBlocked && pending.intent) store.setProactiveState(agentId, { staged: [pending.intent, ...pending.rest] });
          report.push({ agentId, action: "blocked", reason: sent.reason });
          rollbackPhotoChance();
          continue;
        }
        store.setProactiveState(agentId, {
          ...store.getProactiveState(agentId),
          nextDueAt: nextDueFor(agentId, settings, sent.sentAt, globalSettings),
        });
        report.push({ agentId, action: "poked" });
        rollbackPhotoChance();
        continue;
      }

      if (form !== "word") {
        const skipReason = topic ? "no-form" : "no-topic";
        recordWatch(agentId, { action: "skip", reason: skipReason, topic: topic?.title ?? null });
        store.setProactiveState(agentId, {
          nextDueAt: nextDueFor(agentId, settings, now, globalSettings),
          staged: pending.rest,
        });
        diagnostics({ event: "proactive.skip", agentId, reason: skipReason });
        report.push({ agentId, action: "skip", reason: "no-topic" });
        rollbackPhotoChance();
        continue;
      }

      const stamp = threadStamp(agentId);
      const sent = await withAutonomousLane(agentId, () => withGlobalAutonomousLane(async () => {
        if (hasReplyInFlight(agentId) || threadStamp(agentId) !== stamp) return { ok: false, reason: "reply-in-flight" };
        const finalGate = autonomousGateNow(agentId, "proactive", {
          todoReminder: todoHere,
          freeOfQuota: Boolean(publicEvent),
          // 图片通道（2026-11-27）：存货积压时专程送图，不占主动消息的日上限和间隔。
          // 它自己的节奏由 shouldStockOutreach 管（照片够、距上次 12 小时）。
          imageChannel: reasonForSend?.kind === "stock",
        });
        if (!finalGate.ok) return { ok: false, reason: finalGate.reason, gateBlocked: true };
        // 这一轮到底有没有把那段由头带出去：只有真带了才记「今天说过了」，
        // 否则被 farewell 或夜间例外占掉的那一轮会把待办默默标记为已说过，今天不再来。
        const carriedTodo = todoHere && sendKind === "proactive" && !Boolean(finalGate.exception);
        const delivered = await deliverProactive(agentId, {
          partnerName: partner.name,
          topic,
          hobby,
          discovery,
          seed,
          video,
          news,
          videoLoginNotice,
          reason: reasonForSend,
          photoShare,
          photoContext,
          reasonCandidates: reasonPick.candidates,
          exception: Boolean(finalGate.exception),
          followup,
          wakeEcho,
          sceneEcho,
          kind: sendKind,
          activity: workActivity,
          sleepStart: sleepStartClock,
          greetingOnly,
          morningFirst,
          todoNudge: carriedTodo ? todoNudge.text : "",
          publicEvent,
          stillCurrent: publicEvent?.kind === "festival" ? () => !hasReplyInFlight(agentId)
            && threadStamp(agentId) === stamp && publicEventDayOf() === publicEvent.day
            && festivalGreetingPending(agentId, publicEvent.festival, publicEvent.day) : null,
        });
        if (!delivered.ok) return delivered;
        const sentAt = new Date();
        const noted = noteSent(
          { state: { ...store.getProactiveState(agentId), staged: pending.rest }, globalState: store.getGlobalRuntime(), now: sentAt },
          { exception: Boolean(finalGate.exception), quiet: store.getGlobalSettings().quiet, freeOfQuota: (todoHere && carriedTodo) || Boolean(publicEvent) },
        );
        store.setProactiveState(agentId, noted.state);
        store.setGlobalRuntime(noted.globalState);
        // 主动问候确实提到了节日，才与正常聊天共用这笔账。
        if (publicEvent?.kind === "festival" && didMentionFestival(visibleTextOf(delivered.bubbles ?? []), publicEvent.festival)) {
          store.setGlobalRuntime(noteFestivalSent(store.getGlobalRuntime(), {
            festival: publicEvent.festival, day: publicEvent.day, agentId, at: sentAt,
          }));
        }
        return { ...delivered, sentAt, carriedTodo };
      }));
      if (!sent.ok) {
        recordWatch(agentId, { action: sent.gateBlocked ? "blocked" : "failed", reason: sent.reason, topic: discovery?.focus ?? null });
        // 没生成出来不算发过；发现仍留在短期账本里。门禁拦下的旧意图原样归位；
        // 由头缺凭据也是同理（sent.preserveIntent），那一轮不是她不合适，是没东西可说。
        const retryAt = new Date();
        const keepIntent = Boolean(sent.gateBlocked || sent.preserveIntent) && Boolean(pending.intent);
        const staged = keepIntent ? [pending.intent, ...pending.rest] : pending.rest;
        store.setProactiveState(agentId, {
          nextDueAt: nextDueFor(agentId, settings, retryAt, globalSettings),
          staged,
        });
        // 睡前收尾没生成出来：记一笔尝试，一晚最多试几次，免得整晚反复叫模型。
        if (sendKind === "farewell" && farewellPlan.night) {
          const st = store.getProactiveState(agentId);
          store.setProactiveState(agentId, {
            farewellFailNight: farewellPlan.night,
            farewellFailCount: st.farewellFailNight === farewellPlan.night ? Number(st.farewellFailCount ?? 0) + 1 : 1,
          });
        }
        report.push({ agentId, action: sent.gateBlocked ? "blocked" : "failed", reason: sent.reason });
        rollbackPhotoChance();
        continue;
      }

      store.setProactiveState(agentId, {
        ...store.getProactiveState(agentId),
        nextDueAt: nextDueFor(agentId, settings, sent.sentAt, globalSettings),
        lastInterestUse: sent.interest
          ? { ...sent.interest, at: now.toISOString() }
          : store.getProactiveState(agentId).lastInterestUse ?? null,
      });
      // __PROACTIVE_MIX_20261029__ 这一轮是哪一类来源开的口，记下来，下一轮好换一类。
      // 待办、睡前收尾、醒来回声、读过没回的跟进、节日天气、纯招呼都是机动，不参与交错也不记账。
      const sentGroup = sourceGroupOf({
        routine: Boolean(publicEvent || todoHere || farewellSend || wakeEcho || followup || greetingOnly || videoLoginNotice),
        video,
        news,
        seed,
        discovery,
        reason: reasonForSend,
        photo: Boolean(sent.photo),
      });
      if (sentGroup) {
        store.setProactiveState(agentId, {
          proactiveSources: noteSentSource(store.getProactiveState(agentId).proactiveSources, sentGroup, sent.sentAt),
        });
      }
      // 这件事说过了，今天就不再提：指纹变了（她又添了新的到点待办）自然会再来一次。
      if (todoHere && sent.carriedTodo) {
        store.setGlobalRuntime({ todoNudge: { key: todoNudge.key, at: now.toISOString(), agentId } });
      }
      if (wakeEcho) {
        store.setPartnerSettings(agentId, { wakeEcho: { sourceId: wakeEcho.sourceId, consumedAt: now.toISOString() } });
      }
      // 说过晚安就记下这一晚，之后她又在电脑那边忙时，才知道该生气。
      if (sendKind === "farewell") {
        store.setProactiveState(agentId, {
          farewellNight: farewellPlan.night,
          farewellAt: sent.sentAt.toISOString(),
          farewellFailNight: null,
          farewellFailCount: 0,
        });
      }
      report.push({ agentId, action: "sent", topic: discovery?.focus ?? null, wakeEcho: Boolean(wakeEcho), exception: Boolean(gate.exception), kind: sendKind });
    }

    // 后台备稿（默认关）放在一轮的最后：主动联系先走完，备稿再画。
    // 生成一张图要几十秒，摆在前面会把 ta 想找她说话这件事拖住——先说话，后备稿。
    // 一轮最多备一位伙伴的稿子：低频补货，不用一次叫一堆模型。
    if (store.getGlobalSettings().backgroundSharePrepEnabled === true) {
      const eligible = partners.filter((partner) => isSettled(partner.id));
      if (!eligible.length) diagnostics({ event: "pending-share.gate", reason: "no-eligible-partner" });
      for (const partner of eligible) {
        const prepared = await maybePreparePendingShare(partner.id, now).catch((error) => {
          diagnostics({ event: "pending-share.failed", agentId: partner.id, error: describeError(error) });
          return { prepared: 0, reason: "error" };
        });
        if (prepared.prepared > 0) {
          diagnostics({ event: "pending-share.tick", agentId: partner.id, prepared: prepared.prepared, kind: prepared.kind ?? "" });
          break;
        }
        // 只留下跳过原因，不写素材或提示词，不重复记录已有的失败事件。
        if (prepared.reason && !["declined", "generate-failed", "error"].includes(prepared.reason)) {
          diagnostics({ event: "pending-share.gate", reason: prepared.reason });
        }
      }
    }

    // 顺手把还没写过那句的伙伴补上（只有一个动作，一轮最多暖 3 位）。
    // 不抢她的时间，也不一上来叫一群模型。
    let warmLeft = 3;
    const warmed = [];
    for (const partner of partners) {
      if (warmLeft <= 0) break;
      if (!isSettled(partner.id)) continue;
      const st = store.getPartnerSettings(partner.id);
      if (!needsRotation(readTemplateEntry(st))) continue;
      const rolled = await rollActionTemplate(partner.id, partner.name);
      if (rolled.rolled || rolled.reason) warmLeft -= 1;
      warmed.push({ agentId: partner.id, text: rolled.text ?? null });
    }

    // 作息也一样：没定过的伙伴顺手定几位，不一次叫一群模型。
    // 2026-09-13 起老形状的作息算"没定过"（要换成时长+午觉那一版），所以这一阵一轮多补两个，
    // 不然九位伙伴要四五十分钟才轮完；补完就回到正常的一轮一位。（补完这行注释也可以不管）
    let sleepLeft = 3;
    const slept = [];
    for (const partner of partners) {
      if (sleepLeft <= 0) break;
      if (!isSettled(partner.id)) continue;
      if (isSleepSet(store.getPartnerSettings(partner.id))) continue;
      const rolled = await rollSleep(partner.id, partner.name);
      sleepLeft -= 1;
      slept.push({ agentId: partner.id, sleep: rolled.sleep ?? null });
    }

    // 性格：装好、第一次启动就该把所有伙伴认一遍，不等她聊到谁，
    // 更不用她挨个点进设置页。一轮最多补两位，不一次叫一群模型。
    let draftLeft = 2;
    const drafted = [];
    for (const partner of partners) {
      if (draftLeft <= 0) break;
      if (!isSettled(partner.id)) continue;
      const result = await maybeDraftPersonality(partner.id).catch((error) => ({
        drafted: false,
        reason: "error",
        error: describeError(error),
      }));
      if (result.drafted) draftLeft -= 1;
      if (result.drafted || (result.reason && result.reason !== "already")) {
        drafted.push({ agentId: partner.id, drafted: Boolean(result.drafted), reason: result.reason ?? null });
      }
    }

    return { ok: true, at: now.toISOString(), report, warmed, slept, drafted };
  }

  /**
   * 给一位伙伴写/换一句ta自己的动作文案（ta写的，她改不了）。
   * 用得上才写：她点了这个动作、那格还空着，才当场叫ta写那一句。
   */
  async function rollActionTemplate(agentId, partnerName, { force = false } = {}) {
    const styleId = readStyleId(store.getGlobalSettings());
    const settings = store.getPartnerSettings(agentId);
    if (!force && !needsRotation(readTemplateEntry(settings))) return { rolled: false };
    try {
      const persona = await getPersona(agentId);
      const knowing = store.getKnowing(agentId);
      const current = readTemplateEntry(settings);
      const spec = actionTemplateSpec({
        styleId,
        partnerName,
        personaText: renderPersona(persona, { partnerName, userName: USER_NAME }),
        // 挑哪一档跟「熟到哪一步」有关：表层立刻生效，里层按披露一点点渗（跟对话里那套同一份账）
        knowingText: buildKnowingText({
          disclosure: disclosureRatio(effectiveRelationship(knowing)),
          personality: knowing.personality,
          hobbies: knowing.hobbies,
          recognition: knowing.recognition,
          palette: knowing.palette,
          userName: USER_NAME,
        }),
        adaptationText: adaptationTextFor(agentId, knowing),
        tone: current?.tone ?? null,
      });

      /** 写一句。合格 = 格式对（带槽位带「你」）+ 不踩线（露骨的、隐晦的都不行）。 */
      const tryWrite = async () => {
        const attempt = await askCheap(spec.systemPrompt, spec.userText, 90).catch(() => "");
        const picked = parseToneReply(attempt);
        const cleaned = cleanActionTemplate(styleId, picked.text);
        return {
          raw: attempt,
          // ta这回想挑哪一档没认出来，就接着用上一次的（保持连不连得上）
          tone: picked.tone ?? current?.tone ?? null,
          text: cleaned,
          ok: isValidActionTemplate(styleId, cleaned) && isSafeActionText(cleaned),
        };
      };

      let written = await tryWrite();
      // 写成那种「隐晦」的腔调了（格式没错、却不是朋友间该有的写法）：当场重来一次
      if (!written.ok) {
        diagnostics({ event: "action.template.retry", agentId, head: String(written.text ?? "").slice(0, 60) });
        written = await tryWrite();
      }
      if (!written.ok) {
        diagnostics({
          event: "action.template.invalid",
          agentId,
          rawHead: String(written.raw ?? written.text ?? "").slice(0, 120),
        });
        // 两次都不行。旧的那句要是还好好的，就别动它（只把下次再换的时间推一下）；
        // 旧的那句本身就踩了线，那种句子不能继续挂着，换成兜底句。
        const oldText = String(current?.text ?? "");
        const oldOk = isValidActionTemplate(styleId, oldText) && isSafeActionText(oldText);
        if (oldOk) {
          store.setPartnerSettings(agentId, {
            action: { ...current, nextAt: nextRotationAt(new Date(), () => 0.2) },
          });
          return { rolled: false, reason: "invalid" };
        }
        written = { raw: "", tone: null, text: fallbackActionTemplate(styleId), ok: true };
      }
      const text = written.text;
      store.setPartnerSettings(agentId, {
        action: {
          text,
          voice: ACTION_VOICE,
          tone: written.tone ?? null,
          updatedAt: new Date().toISOString(),
          nextAt: nextRotationAt(),
        },
      });
      diagnostics({ event: "action.template.ok", agentId, text });
      return { rolled: true, text };
    } catch (error) {
      diagnostics({ event: "action.template.failed", agentId, error: describeError(error) });
      return { rolled: false, reason: "threw" };
    }
  }

  /**
   * 让这位伙伴按自己的性子定一次作息（ta定的，她改不了）。
   * 没定过的伙伴在巡检里慢慢定；她点了「请 ta 重新定」就 force 一次。
   * 定不出来就不覆盖原来那条，也不慌，等下一轮。
   */
  async function rollSleep(agentId, partnerName, { force = false } = {}) {
    const settings = store.getPartnerSettings(agentId);
    if (!force && isSleepSet(settings)) return { rolled: false };
    try {
      const persona = await getPersona(agentId);
      const spec = sleepSpec({ partnerName, personaText: renderPersona(persona, { partnerName, userName: USER_NAME }) });
      const raw = await askCheap(spec.systemPrompt, spec.userText, 120);
      const parsed = parseSleep(raw);
      if (!parsed) {
        diagnostics({ event: "sleep.invalid", agentId, rawHead: String(raw ?? "").slice(0, 120) });
        return { rolled: false, reason: "invalid" };
      }
      const sleep = {
        ...parsed,
        // 睡多久不照模型写的来：ta每次都挑中间值，按伙伴摊开才不一样
        hours: baseHoursFor(agentId),
        shape: SLEEP_SHAPE,
        source: "partner",
        updatedAt: new Date().toISOString(),
      };
      store.setPartnerSettings(agentId, { sleep });
      // 日志里把「几点睡 + 睡多久 + 有没有午觉」写全；新形状没有 end 那一项
      diagnostics({
        event: "sleep.ok",
        agentId,
        sleep: `${sleep.start} +${sleep.hours}h`,
        nap: sleep.nap ? `${sleep.nap.start}(${sleep.nap.minutes}m)` : null,
      });
      return { rolled: true, sleep };
    } catch (error) {
      diagnostics({ event: "sleep.failed", agentId, error: describeError(error) });
      return { rolled: false, reason: "threw" };
    }
  }

  /**
   * 一个动作。
   * 方向决定用谁的文案：伙伴对她做 → 用**她写的**那句；她对伙伴做 → 用**伙伴写的**那句。
   * 伙伴那格空着（ensure）就当场叫ta写，最多等 8 秒；写不出来就用兜底句，不卡住她。
   */
  async function deliverAction(agentId, { partnerName, from, ensure = false }) {
    await loadUserName();
    const globalSettings = store.getGlobalSettings();
    const styleId = readStyleId(globalSettings);
    if (ensure && from === "user") {
      const fresh = await withTimeout(rollActionTemplate(agentId, partnerName), 8000);
      if (fresh?.rolled) diagnostics({ event: "action.template.lazy", agentId });
    }
    const settings = store.getPartnerSettings(agentId);
    const line =
      from === "partner"
        ? renderActionLine(styleId, readMyTemplateEntry(globalSettings)?.text, partnerName)
        : renderMyActionLine(styleId, readTemplateEntry(settings)?.text, partnerName);
    if (from === 'partner' && focusCompanion.active()) return null;
    const stored = store.appendMessage(agentId, {
      role: from === "partner" ? "assistant" : "user",
      kind: "action",
      actionId: styleId,
      actionLabel: actionLabel(styleId),
      from,
      text: line,
      proactive: from === "partner",
    });
    diagnostics({ event: "action.sent", agentId, style: styleId, from, line });
    return stored;
  }

  /** 等太久就当没等着 —— 不拿她的时间换一句文案。 */
  function withTimeout(promise, ms) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        resolve(null);
      }, ms);
      promise.then(
        (value) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(null);
        },
      );
    });
  }


  /**
   * QQ 那套规矩：戳人得先看见她的消息。
   *
   * 头像就在那儿，不看人家的消息就伸爪子戳，这不叫互动，叫隔空敲窗。
   * 所以回戳之前先问一句ta 看没看到；看到了（顺手盖个已读）就可以戳——
   * 「读完不用回、直接戳一下」正是这个意思。
   * 真的读不到时（她那句话 ta 压根没接上话，比如模型那会儿用不了），这一下就不戳：
   * 盖不出已读说明 ta 手里根本没有那句话的内容，戳了就是空敲。
   *
   * @returns {boolean} 现在能不能戳
   */
  function readyToPoke(agentId) {
    if (!hasUnseenUserMessage(store.getThread(agentId).messages)) return true;
    const touched = store.markUserMessagesRead(agentId);
    if (!touched.length) {
      diagnostics({ event: "action.answer.blocked", agentId, reason: "unseen" });
      return false;
    }
    diagnostics({ event: "action.saw-user", agentId, touched: touched.length });
    return true;
  }

  /**
   * 她做了个动作之后，伙伴怎么接。
   *
   * 注意：**这不是配对**。动作本身只是一条文案，发完就完了；
   * ta接不接、接什么，是ta自己的事，不是"你戳了我我就得戳回去"。
   * 不去镜像她的动作（她抱了抱ta，ta犯不上也抱回来）。
   *
   * 而且这里**只用动作回，不出话**：戳一戳本来就是闲得没话说时点着玩的，
   * 一被正经接住就变味了（她 2026-09-13 拍的板）。回戳/回拍就够，没力气回就不回。
   */
  async function answerAction(agentId, { partnerName }) {
    if (!canAnswerPoke(store.getThread(agentId).messages)) {
      diagnostics({ event: "action.no-answer", agentId, reason: "streak" });
      return { answered: false, reason: "streak" };
    }
    // 先看得见她的消息才谈得上戳（理由见 readyToPoke）。
    if (!readyToPoke(agentId)) return { answered: false, reason: "unseen" };
    await deliverAction(agentId, { partnerName, from: "partner" });
    return { answered: true, form: "poke" };
  }

  /**
   * 她做完一个动作之后，**不马上接**。
   *
   * 她不该看见「我看到了、我在判断」这个过程：接不接、什么时候接，是ta自己的事。
   * 所以这里只排一个不规律的时刻，到点再走 answerAction；
   * 连戳几下也只算一次（后来那几下只是把话说完，不推后、不叠加）。
   */
  const ACTION_REPLY_MIN_MS = 15 * 1000;
  const ACTION_REPLY_MAX_MS = 75 * 1000;
  const pendingActionReplies = new Map();

  /** 把待发的那一下回戳撤掉。她要是在这之前又说了一句实在的，那下回戳再冒出来就没头没脑了。 */
  function cancelPendingActionReply(agentId) {
    const timer = pendingActionReplies.get(agentId);
    if (!timer) return false;
    clearTimeout(timer);
    pendingActionReplies.delete(agentId);
    return true;
  }

  function scheduleActionReply(agentId, { partnerName }) {
    // 已经有话要回她了（她发了实在的），那一下回戳就别再冒出来了
    if (pendingReplies.has(agentId)) {
      diagnostics({ event: "action.answer.skipped", agentId, reason: "already-replying" });
      return;
    }
    if (pendingActionReplies.has(agentId)) {
      diagnostics({ event: "action.answer.coalesced", agentId });
      return;
    }
    const delay = ACTION_REPLY_MIN_MS + Math.random() * (ACTION_REPLY_MAX_MS - ACTION_REPLY_MIN_MS);
    const timer = setTimeout(() => {
      pendingActionReplies.delete(agentId);
      void queueMemoryJob(agentId, async () => answerAction(agentId, { partnerName }));
    }, delay);
    timer.unref?.();
    pendingActionReplies.set(agentId, timer);
    diagnostics({ event: "action.answer.scheduled", agentId, delayMs: Math.round(delay) });
  }

  /** 试过一次之后多久才允许再试（性格初稿与爱好共用这条节流） */
  const HOBBY_SEED_RETRY_MS = 6 * 60 * 60 * 1000;
  /**
   * 观察式主动消息每天上限（2026-10-20）：一天一条，其余名额给新闻和视频。
   * __LAB_BUDGET_20261028__ 配比表里的目标条数（默认 2）；2026-11-26 起不再跟 capDailyQuota 联动，
   * 关掉视频新闻的压额也照样给兴趣话题留这个位置。
   */
  const OBSERVATION_MAX_PER_DAY = LAB_BUDGET.interest;
  /** 一轮视频取料最多试几条（2026-10-20 从 3 抬到 10：以前剩下十几条根本没被看过）。 */
  const VIDEO_TRY_PER_ROUND = 10;
  const DRAFT_RETRY_MS = 6 * 60 * 60 * 1000;
  /** 话题种子：库存低于这个数就再去长一批 */
  const SEED_LOW_WATER = 20;
  /** 两次长种子之间至少隔这么久，别变成天天刷模型 */
  const SEED_GROW_COOLDOWN_MS = 6 * 60 * 60 * 1000;

  /**
   * 性格初稿：从 Hana 那边她自己配的人格文件里看一眼这个人是什么样。
   *
   * 不开会话、不问她那个伙伴本人——人格文件本来就在手上，一次短调用就够。
   * 料收 identity / description / public / pinned 四份（各按预算裁，见 DRAFT_MATERIAL_BUDGET）；
   * 茶话会自己攒的档案日账一律不掺，记忆流水（facts / experience）也不掺，容易冲淡性格信号。
   *
   * `force` 是「重新看一次 ta 的样子」用的：跳过「已经有了就不判」和节流，重判一份。
   */
  async function maybeDraftPersonality(agentId, { force = false } = {}) {
    const knowing = store.getKnowing(agentId);
    if (!force) {
      // 升级前就有的那份：分不清是系统判的还是她调过的。当成基准存下来（不改它），
      // 不认领来源，也不为它再跑一次模型——再判一份只会跟它不一样，反而把账搅乱。
      if (!knowing.personalityAuto && hasPersonality(knowing.personality)) {
        store.saveKnowing(agentId, { ...knowing, personalityAuto: knowing.personality });
        diagnostics({ event: "knowing.personality.auto-backfilled", agentId });
        return { drafted: false, reason: "backfilled" };
      }
      if (hasPersonality(knowing.personality)) return { drafted: false, reason: "already" };
      const lastTry = Date.parse(store.getPartnerSettings(agentId).personalityDraftAt ?? "") || 0;
      if (Date.now() - lastTry < DRAFT_RETRY_MS) return { drafted: false, reason: "throttled" };
    }
    store.setPartnerSettings(agentId, { personalityDraftAt: new Date().toISOString() });

    const persona = await getPersona(agentId);
    // 料从哪来：Hana 那边她自己配的那些，能收的都收（人格自述、自我介绍、对外意识、钉选记忆）。
    // 原先只挑一份，identity 一有内容，后面那几份写得再全也轮不到。
    const material = buildDraftMaterial(persona?.files);
    if (!material) {
      diagnostics({ event: "knowing.personality.no-material", agentId });
      return { drafted: false, reason: "no-material" };
    }

    const partner = (await listPartners()).find((row) => row.id === agentId);
    const spec = personalityDraftSpec({
      partnerName: partner?.name ?? agentId,
      userName: USER_NAME,
      material,
    });
    const raw = await askCheap(spec.systemPrompt, spec.userText, 400);
    const draft = parseDraftReply(raw);
    if (!draft) {
      diagnostics({ event: "knowing.personality.empty", agentId });
      return { drafted: false, reason: "empty" };
    }

    // 生成期间她可能自己挑了一个，别把她手动定的盖掉。她挑了也算数，
    // 刚判出来的这份就存成基准（将来想回去能回去）。
    const fresh = store.getKnowing(agentId);
    const stamped = { ...draft, updatedAt: new Date().toISOString() };
    if (fresh.personalityFrom === "user") {
      store.saveKnowing(agentId, { ...fresh, personalityAuto: stamped });
      return { drafted: false, reason: "user-owns" };
    }
    store.saveKnowing(agentId, {
      ...fresh,
      personality: { ...stamped },
      personalityAuto: { ...stamped },
      personalityFrom: "auto",
    });
    diagnostics({ event: "knowing.personality.drafted", agentId, from: "material", materialChars: material.length });
    return { drafted: true };
  }

  /**
   * 同一批伙伴里已经有人占了的兴趣落点。
   * 所有伙伴共用一份尺度示例池，不挡一下，不同伙伴会长出一模一样的爱好。
   */
  async function collectTakenSpots(selfId) {
    const spots = [];
    for (const partner of await listPartners()) {
      if (partner.id === selfId) continue;
      let hobbies = [];
      try {
        hobbies = store.getKnowing(partner.id).hobbies ?? [];
      } catch {
        hobbies = [];
      }
      for (const hobby of hobbies) {
        if (hobby?.origin !== "born") continue;
        const label = hobby.object ? `${hobby.name}（${hobby.object}）` : hobby.name;
        if (label) spots.push(label);
      }
    }
    return spots.slice(0, 20);
  }

  /** 今天已经发出去几条「观察式」主动消息。
   *
   * 口径只看实际用上种子或探索发现的那几条：关系式由头、问候、待办、夜间留言不算，
   * 视频和新闻也不算（它们各走各的配额）。
   */
  function countTodayObservation(messages, now = new Date()) {
    const day = dayKey(now);
    return (Array.isArray(messages) ? messages : []).filter((row) => row?.proactive
      && (row.seedId || row.discoveryId)
      && dayKey(new Date(row.at || now)) === day).length;
  }

  /** 兴趣那条：先补/重塑独立的原生兴趣；够格了再从真实相处里长共同兴趣。 */
  async function maybeTendHobbies(agentId) {
    const partner = (await listPartners()).find((row) => row.id === agentId);
    const partnerName = partner?.name ?? agentId;
    let knowing = store.getKnowing(agentId);

    if (needsNativeInterestRefresh(knowing.hobbies)) {
      const lastTry = Date.parse(store.getPartnerSettings(agentId).hobbySeedTryAt ?? "") || 0;
      if (Date.now() - lastTry < HOBBY_SEED_RETRY_MS) return { born: 0, reason: "throttled" };
      store.setPartnerSettings(agentId, { hobbySeedTryAt: new Date().toISOString() });
      const personalityText = nativeInterestSeed(knowing.personality);
      if (!personalityText.trim()) {
        diagnostics({ event: "knowing.hobbies.born.no-material", mode: "native-v2", agentId });
        return { born: 0, reason: "no-material" };
      }
      const takenObjects = await collectTakenSpots(agentId);
      const spec = bornHobbySpec({
        partnerName,
        personalityText,
        takenObjects,
      });
      const raw = await askCheap(spec.systemPrompt, spec.userText, 420);
      const rows = validateNativeHobbies(parseNativeHobbyReply(raw), { userName: USER_NAME, takenObjects });
      if (!rows.length) {
        diagnostics({ event: "knowing.hobbies.native.empty", agentId, rawHead: String(raw ?? "").slice(0, 160) });
        return { born: 0, reason: "empty" };
      }
      const hobbies = replaceBornHobbies(knowing.hobbies, rows);
      if (!hobbies.some((row) => row.origin === "born" && row.object && row.preference && row.ritual && row.friction)) {
        diagnostics({ event: "knowing.hobbies.native.invalid", agentId, rawHead: String(raw ?? "").slice(0, 160) });
        return { born: 0, reason: "invalid" };
      }
      store.saveKnowing(agentId, { ...knowing, hobbies });
      diagnostics({ event: "knowing.hobbies.native", agentId, count: hobbies.filter((row) => row.origin === "born").length });
      return { born: hobbies.filter((row) => row.origin === "born").length };
    }

    // 母题不够就补。
    //
    // 2026-10-04：以前判定的是「有没有兴趣」，而不管这些兴趣能不能出话题。
    // 实际跑下来，一个伙伴手上全是碎片切口（楼道脚步、窗台干角那一类），
    // 当人格底色很好，可一出题就只能给没人接得住的冷知识。
    // 这里只补母题、不碰旧数据：旧的继续当底色用。
    if (needsMotifs(knowing.hobbies)) {
      const lastTry = Date.parse(store.getPartnerSettings(agentId).motifSeedTryAt ?? "") || 0;
      if (Date.now() - lastTry < HOBBY_SEED_RETRY_MS) return { motif: 0, reason: "throttled" };
      store.setPartnerSettings(agentId, { motifSeedTryAt: new Date().toISOString() });
      const personalityText = nativeInterestSeed(knowing.personality);
      if (!personalityText.trim()) {
        diagnostics({ event: "knowing.hobbies.motif.no-material", agentId });
        return { motif: 0, reason: "no-material" };
      }
      const takenObjects = await collectTakenSpots(agentId);
      // 相处素材（2026-10-06）：母题以前只从人设里长，跟对方无关；
      // 把最近真实聊过的东西一并递进去，长出来的母题才带她的影子。
      const sharedMaterial = renderForSummary(
        conversationMessages(store.peekThread(agentId).messages).filter((row) => row.role === "user").slice(-40),
        USER_NAME,
        partnerName,
      );
      const spec = motifHobbySpec({
        partnerName,
        personalityText,
        takenObjects,
        existing: knowing.hobbies,
        sharedMaterial,
      });
      const raw = await askCheap(spec.systemPrompt, spec.userText, 420);
      const rows = validateNativeHobbies(parseNativeHobbyReply(raw), { userName: USER_NAME, takenObjects, layer: "motif" });
      if (!rows.length) {
        diagnostics({ event: "knowing.hobbies.motif.empty", agentId, rawHead: String(raw ?? "").slice(0, 160) });
        return { motif: 0, reason: "empty" };
      }
      let hobbies = knowing.hobbies;
      for (const row of rows) {
        hobbies = addHobby(hobbies, {
          ...row,
          origin: "born",
          layer: "motif",
          schemaVersion: 2,
          generationVersion: "motif-v1",
          source: "generated",
        });
      }
      const added = motifsOf(hobbies).length - motifsOf(knowing.hobbies).length;
      if (!added) return { motif: 0, reason: "no-room" };
      store.saveKnowing(agentId, { ...knowing, hobbies });
      diagnostics({ event: "knowing.hobbies.motif", agentId, added, names: rows.map((row) => row.name).join("、") });
      return { motif: added };
    }

    if (!canGrow({ relationship: effectiveRelationship(knowing), hobbies: knowing.hobbies })) {
      return { grown: 0, reason: "not-yet" };
    }
    const evidence = conversationMessages(store.peekThread(agentId).messages)
      .filter((row) => row.role === "user")
      .slice(-40);
    const material = renderForSummary(evidence, USER_NAME, partnerName);
    if (!material) return { grown: 0, reason: "no-material" };
    const settings = store.getPartnerSettings(agentId);
    const lastTry = Date.parse(settings.hobbyGrowTryAt ?? "") || 0;
    if (Date.now() - lastTry < HOBBY_SEED_RETRY_MS) return { grown: 0, reason: "throttled" };
    store.setPartnerSettings(agentId, { hobbyGrowTryAt: new Date().toISOString() });
    const spec = grownHobbySpec({
      partnerName,
      userName: USER_NAME,
      existing: knowing.hobbies,
      material,
    });
    const raw = await askCheap(spec.systemPrompt, spec.userText, 240);
    const validEvidence = new Set(evidence.map((row) => String(row.id ?? "").trim()).filter(Boolean));
    const rows = parseHobbyReply(raw).filter((row) => validEvidence.has(row.sourceId));
    if (!rows.length) {
      diagnostics({ event: "knowing.hobbies.none", agentId });
      return { grown: 0, reason: "no-seed" };
    }
    knowing = store.getKnowing(agentId);
    const grown = addHobby(knowing.hobbies, {
      ...rows[0],
      origin: "grown",
      schemaVersion: 2,
      generationVersion: "shared-v1",
      source: "interaction",
      sourceIds: [rows[0].sourceId],
    });
    if (grown.length === knowing.hobbies.length) return { grown: 0, reason: "no-room" };
    store.saveKnowing(agentId, { ...knowing, hobbies: grown });
    diagnostics({ event: "knowing.hobbies.grown", agentId, name: rows[0].name });
    return { grown: 1 };
  }

  /** 同一批伙伴已经占了哪些领域：换一批不同的，别全员都是八卦号。 */
  async function collectTakenWorldNames(selfId) {
    const names = [];
    for (const partner of await listPartners()) {
      if (partner.id === selfId) continue;
      try {
        for (const row of store.getKnowing(partner.id).worldInterests ?? []) {
          if (row?.name) names.push(row.name);
        }
      } catch {
        // 读不到就当没占，不因为别人的坏数据卡住这一位。
      }
    }
    return names.slice(0, 20);
  }

  /**
   * 世界领域养护（2026-10-20）。
   *
   * 现有的兴趣点全是「我怎么注意世界」，从它长出来的消息只能是「我注意到 XX」——
   * 这就是主动消息写成没人接得住的小作文的根子。这一层补的是另一半：ta 会自己去刷什么。
   * 不动旧数据，只整批替换这一层；失败就下轮再来，绝不写空。
   */
  async function maybeTendWorldInterests(agentId) {
    const partner = (await listPartners()).find((row) => row.id === agentId);
    if (!partner) return { world: 0, reason: "no-partner" };
    let knowing = store.getKnowing(agentId);
    if (!needsWorldInterests(knowing.worldInterests)) return { world: 0, reason: "enough" };
    const lastTry = Date.parse(store.getPartnerSettings(agentId).worldSeedTryAt ?? "") || 0;
    if (Date.now() - lastTry < WORLD_SEED_RETRY_MS) return { world: 0, reason: "throttled" };
    store.setPartnerSettings(agentId, { worldSeedTryAt: new Date().toISOString() });
    const spec = worldInterestSpec({
      partnerName: partner.name ?? agentId,
      personalityText: nativeInterestSeed(knowing.personality),
      takenNames: await collectTakenWorldNames(agentId),
    });
    try {
      const raw = await askCheap(spec.systemPrompt, spec.userText, 640);
      const rows = validateWorldInterests(parseWorldInterestReply(raw), {
        userName: USER_NAME,
        takenNames: await collectTakenWorldNames(agentId),
      });
      if (!rows.length) {
        diagnostics({ event: "knowing.world.empty", agentId, rawHead: String(raw ?? "").slice(0, 160) });
        return { world: 0, reason: "empty" };
      }
      store.saveKnowing(agentId, { ...knowing, worldInterests: replaceWorldInterests(knowing.worldInterests, rows) });
      diagnostics({ event: "knowing.world.ready", agentId, count: rows.length, names: rows.map((row) => row.name).join("、") });
      return { world: rows.length };
    } catch (error) {
      diagnostics({ event: "knowing.world.failed", agentId, error: describeError(error) });
      return { world: 0, reason: describeError(error) };
    }
  }

  /**
   * ta 自己那份歌单（2026-12-02）。
   *
   * 一起听改成「谁发起听谁的」之后，ta 这边必须真的有一份能放的歌单。
   * 做法只有两条路可选：要么凭空生一份像样的，要么把模型报的歌逐首拿去网易云核对。
   * 只做前一半会得到一份满是死歌的歌单，所以这里两半都做：
   *
   *   报单（一次模型，几秒）→ 逐首核对（每首一道闸门，两秒起）→ 够数才落库
   *
   * 核对是整个流程里最贵的一段，所以只放后台跑，绝不挡在对话里。
   * 失败一律不写空：她那时看到的应该是「ta 在翻自己的歌单」，而不是一张空壳。
   */
  const musicTasteInFlight = new Set();

  function taHasOwnMusicList(agentId) {
    return musicLists.of(agentId).some((list) => Array.isArray(list.tracks) && list.tracks.length > 0);
  }

  async function maybeSeedPartnerMusic(agentId, { force = false } = {}) {
    // 账本文件从来没有过，说明这条链一次都没走到底。先留痕（2026-12-03）。
    diagnostics({ event: "music.taste.start", agentId });
    let partner = null;
    try {
      partner = (await listPartners()).find((row) => row.id === agentId) ?? null;
    } catch (error) {
      diagnostics({ event: "music.taste.partners.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "partners" };
    }
    if (!partner) {
      diagnostics({ event: "music.taste.no-partner", agentId });
      return { ok: false, reason: "no-partner" };
    }
    if (taHasOwnMusicList(agentId)) {
      const ready = musicLists.of(agentId).find((list) => list.tracks.length) ?? null;
      return { ok: true, reason: "ready", listId: ready?.id ?? "" };
    }
    if (musicTasteInFlight.has(agentId)) return { ok: false, reason: "busy" };
    if (!force && Date.now() - musicTasteBook.lastTryAt(agentId) < TASTE_RETRY_MS) {
      return { ok: false, reason: "throttled" };
    }

    musicTasteInFlight.add(agentId);
    // 先记一笔：生成要几十秒，期间再有人来问就是 throttled，不会又开一轮。
    musicTasteBook.save(agentId, { listId: "", tried: 0, found: 0, missed: [] });
    diagnostics({ event: "music.taste.planning", agentId });
    try {
      const knowing = store.getKnowing(agentId);
      const spec = musicTasteSpec({
        partnerName: partner.name ?? agentId,
        personalityText: nativeInterestSeed(knowing.personality),
        hobbies: knowing.hobbies,
        worldInterests: knowing.worldInterests,
      });
      let wanted = { listName: "", tracks: [] };
      try {
        const raw = await askCheap(spec.systemPrompt, spec.userText, 900);
        wanted = parseMusicTasteReply(raw);
      } catch (error) {
        diagnostics({ event: "music.taste.plan.failed", agentId, error: describeError(error) });
        return { ok: false, reason: "plan" };
      }
      if (!wanted.tracks.length) {
        diagnostics({ event: "music.taste.plan.empty", agentId });
        return { ok: false, reason: "empty" };
      }

      const verified = await verifyMusicTaste(wanted.tracks, {
        search: (keyword) => searchSongs(ctx.network, { keyword, limit: 10 }),
        /**
         * 网易云搜不到的，去 B 站再问一次（2026-12-02）。
         *
         * 只收确切的：标题归一后要真包含歌名，而且这个投稿必须是单 P。
         * 多 P 的合集不猜——「这张合集里哪一 P 才是这首」我们定不了。
         */
        fallback: tasteBiliFallback(agentId),
      });

      if (verified.tracks.length < MIN_TASTE_TRACKS) {
        musicTasteBook.save(agentId, {
          tried: verified.tried,
          found: verified.tracks.length,
          missed: verified.missed,
        });
        diagnostics({
          event: "music.taste.thin",
          agentId,
          wanted: wanted.tracks.length,
          found: verified.tracks.length,
          tried: verified.tried,
          stopped: verified.stopped,
        });
        return { ok: false, reason: "thin", found: verified.tracks.length };
      }

      const list = musicLists.createWithTracks({
        agentId,
        name: wanted.listName,
        tracks: verified.tracks,
      });
      musicTasteBook.save(agentId, {
        listId: list.id,
        tried: verified.tried,
        found: verified.tracks.length,
        missed: verified.missed,
        // 刚建完不用马上又长：下一次排在 20～36 小时之后的随机点（2026-12-04）。
        lastNewListAt: new Date().toISOString(),
        nextGrowAt: randomGrowAt(),
      });
      diagnostics({
        event: "music.taste.ready",
        agentId,
        listId: list.id,
        name: list.name,
        tracks: list.tracks.length,
        missed: verified.missed.length,
      });
      return { ok: true, list };
    } catch (error) {
      diagnostics({ event: "music.taste.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "threw" };
    } finally {
      musicTasteInFlight.delete(agentId);
    }
  }

  /** 后台去弄。不 await，出错只落诊断——这件事永远不该把她那一轮拖住。 */
  function kickMusicTaste(agentId) {
    if (!agentId) return;
    if (musicTasteInFlight.has(agentId)) return;
    // 以前这里 .catch(() => {})：链断了连个痕都没有，事后根本查不出为什么（2026-12-03）。
    const task = taHasOwnMusicList(agentId)
      ? growPartnerMusic(agentId)
      : maybeSeedPartnerMusic(agentId);
    void task.catch((error) => {
      diagnostics({ event: "music.taste.crash", agentId, error: describeError(error) });
    });
  }

  // ─── 歌单会自己长（2026-12-04 她定的）─────────────
  //
  // 原先那份只建一次：十四首摆着，几张歌单名字也定死了，再不动。
  // 真人的歌单是慢慢长的——隔一两天想起来添一首，心情变了另开一张，旧的也不消失。
  // 所以这里不是「重新生成一张」，是「添几首」。
  //
  // 三条自制：
  //   · 一次只添一两首，不是每次拉满；
  //   · 两次之间隔 20～36 小时的随机点，不按整点；
  //   · 歌单满 25 首就不再塞，该开新的；开新的至少隔五天，最多养六张。

  function randomGrowAt(from = Date.now()) {
    const span = GROW_INTERVAL_MS.max - GROW_INTERVAL_MS.min;
    return new Date(from + GROW_INTERVAL_MS.min + Math.floor(Math.random() * span)).toISOString();
  }

  /** 没长成时的下一次：隔几小时，不是隔一天。 */
  function retryGrowAt(from = Date.now()) {
    const span = GROW_RETRY_MS.max - GROW_RETRY_MS.min;
    return new Date(from + GROW_RETRY_MS.min + Math.floor(Math.random() * span)).toISOString();
  }

  function growDue(agentId) {
    const entry = musicTasteBook.get(agentId);
    const next = Date.parse(entry?.nextGrowAt ?? "") || 0;
    return !next || Date.now() >= next;
  }

  /** 网易云搜不到时问 B 站。seed 与 grow 共用同一道判据。 */
  function tasteBiliFallback(agentId) {
    return async (want) => {
      const keyword = [want.title, firstArtist(want.artists)].filter(Boolean).join(" ").trim();
      if (!keyword) return null;
      const found = await searchBiliMusic(biliFetcher(ctx.network), keyword, {
        cookie: "",
        // 补歌要的是「一首」，B 站音乐区里还混着四十分钟的循环合集，
        // 那是整张歌单，不是一首（2026-12-04）。
        maxDurationMs: 12 * 60 * 1000,
      });
      if (!found.ok || !found.results.length) {
        diagnostics({
          event: "music.taste.bili.miss",
          agentId,
          keyword,
          reason: found.reason || (found.filtered ? "no-music-area-hit" : "empty"),
          filtered: Number(found.filtered) || 0,
        });
        return null;
      }
      const wantKey = normalizeForMatch(want.title);
      if (wantKey.length < 2) return null;
      const row = found.results.find((one) => normalizeForMatch(one.title).includes(wantKey));
      if (!row) return null;
      const parts = await biliVideoToTracks(biliFetcher(ctx.network), row.bvid, { page: 1 });
      if (!parts.ok || parts.tracks.length !== 1) {
        diagnostics({ event: "music.taste.bili.skip", agentId, bvid: row.bvid, pages: parts.tracks?.length ?? 0 });
        return null;
      }
      diagnostics({ event: "music.taste.bili.hit", agentId, keyword, bvid: row.bvid });
      return parts.tracks[0];
    };
  }

  /**
   * 分家：把一张歌单里「属于另一个时刻」的那一组，另立一张（2026-12-14）。
   *
   * 她说的：歌单要随时间慢慢多长出几张，不是硬塞一张进去。
   * 新歌每次只来一两首，为这点开新张不划算，所以模型从来不开口——真正常发生的是分家。
   * 挑人、定名、判据全交给 ta 自己；这里只负责：按歌名对回真歌、别把原歌单分空、记一笔。
   */
  async function splitPartnerList(agentId, { list, partnerName = "", personalityText = "" } = {}) {
    if (!list || !Array.isArray(list.tracks) || list.tracks.length < SPLIT_MIN_TRACKS) {
      return { ok: false, reason: "too-small" };
    }
    const spec = musicSplitSpec({ partnerName, personalityText, list });
    let wanted = { split: false, newListName: "", why: "", picks: [] };
    try {
      wanted = parseMusicSplitReply(await askCheap(spec.systemPrompt, spec.userText, 500));
    } catch (error) {
      diagnostics({ event: "music.split.plan.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "plan" };
    }
    if (!wanted.split || !wanted.newListName) {
      diagnostics({ event: "music.split.declined", agentId, picks: wanted.picks.length });
      return { ok: false, reason: "declined" };
    }

    // 模型给的是文字，不是 id：按歌名对回去。对得上几首算几首，不够就不分。
    const picked = matchSplitPicks(list.tracks, wanted.picks);
    const keep = (list.tracks ?? []).length - picked.length;
    if (picked.length < SPLIT_MIN_MOVED || keep < SPLIT_MIN_KEEP) {
      diagnostics({ event: "music.split.thin", agentId, picked: picked.length, keep });
      return { ok: false, reason: "thin" };
    }

    const moved = picked.map((id) => list.tracks.find((track) => track.id === id)).filter(Boolean);
    const created = musicLists.createWithTracks({ agentId, name: wanted.newListName, tracks: moved });
    if (!created) return { ok: false, reason: "create" };
    // 先建后搬：建失败就不动原歌单，不弄丢她的歌。
    for (const id of picked) musicLists.removeTrack(list.id, id);
    const book = musicTasteBook.get(agentId) ?? {};
    musicTasteBook.save(agentId, {
      lastNewListAt: new Date().toISOString(),
      lastSplitAt: new Date().toISOString(),
      grown: Number(book.grown) || 0,
    });
    diagnostics({
      event: "music.split.done",
      agentId,
      from: list.id,
      to: created.id,
      name: created.name,
      moved: picked.length,
      keep,
    });
    return { ok: true, list: created, moved: picked.length, keep, why: wanted.why };
  }

  /**
   * 往已有歌单里添几首，必要时另开一张。
   *
   * 只动 ta 自己的歌单；不碰她建的那些（那些 agentId 为空）。
   */
  async function growPartnerMusic(agentId, { force = false } = {}) {
    const owned = musicLists.of(agentId).filter((list) => Array.isArray(list.tracks) && list.tracks.length > 0);
    if (!owned.length) return { ok: false, reason: "no-list" };
    if (musicTasteInFlight.has(agentId)) return { ok: false, reason: "busy" };
    if (!force && !growDue(agentId)) return { ok: false, reason: "not-due" };

    /*
     * 没地方放就早点收手（2026-12-04）。
     *
     * 每个伙伴的容量是硬顶的：一张最多 25 首、最多养 6 张，开新张至少隔五天。
     * 全都满了之后再往下走，只会白花一次模型调用加几次搜索核对，
     * 然后什么也添不进去。所以先看一眼有没有位置，没有就把下一次排到一周后。
     */
    const book = musicTasteBook.get(agentId) ?? {};
    const lastNew = Date.parse(book.lastNewListAt ?? "") || 0;
    const hasRoom = owned.some((list) => list.tracks.length < GROW_LIST_FULL);
    const canOpen = owned.length < GROW_MAX_LISTS && (!lastNew || Date.now() - lastNew >= NEW_LIST_GAP_MS);
    if (!force && !hasRoom && !canOpen) {
      musicTasteBook.save(agentId, { nextGrowAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() });
      diagnostics({ event: "music.grow.nowhere", agentId, lists: owned.length, tracks: owned.reduce((sum, list) => sum + list.tracks.length, 0) });
      return { ok: false, reason: "nowhere" };
    }

    musicTasteInFlight.add(agentId);
    // 立刻排下一次：这辈子真跑不放完也先占位，避免巡检每五分钟来敲一次门。
    musicTasteBook.save(agentId, { nextGrowAt: randomGrowAt() });
    diagnostics({ event: "music.grow.start", agentId, lists: owned.length });
    let succeeded = false;

    try {
      let partner = null;
      try {
        partner = (await listPartners()).find((row) => row.id === agentId) ?? null;
      } catch (error) {
        diagnostics({ event: "music.grow.partners.failed", agentId, error: describeError(error) });
        return { ok: false, reason: "partners" };
      }
      if (!partner) return { ok: false, reason: "no-partner" };

      const knowing = store.getKnowing(agentId);

      // 先看要不要分家（2026-12-14）：一张歌单越积越多，某天发现混了两类东西。
      // 分家成功这一轮就到此为止；不分（或挑不出来）再按原路长歌。
      if (canOpen) {
        const splitSource = [...owned].sort((a, b) => b.tracks.length - a.tracks.length)[0] ?? null;
        if (splitSource && splitSource.tracks.length >= SPLIT_MIN_TRACKS) {
          const split = await splitPartnerList(agentId, {
            list: splitSource,
            partnerName: partner.name ?? agentId,
            personalityText: nativeInterestSeed(knowing.personality),
          });
          if (split.ok) {
            succeeded = true;
            return split;
          }
        }
      }

      const spec = musicGrowSpec({
        partnerName: partner.name ?? agentId,
        personalityText: nativeInterestSeed(knowing.personality),
        hobbies: knowing.hobbies,
        worldInterests: knowing.worldInterests,
        // 摆给模型看的只要「有哪些歌」，不要 why，也不要她的事
        lists: owned.map((list) => ({ id: list.id, name: list.name, tracks: list.tracks })),
        // 上次报了但核不过的：直接点名让它换，不让人家反复报同一批（2026-12-04）
        missed: book.missed ?? [],
      });

      let wanted = { listId: "", newListName: "", why: "", tracks: [] };
      try {
        const raw = await askCheap(spec.systemPrompt, spec.userText, 700);
        wanted = parseMusicGrowReply(raw, { knownListIds: owned.map((list) => list.id) });
      } catch (error) {
        diagnostics({ event: "music.grow.plan.failed", agentId, error: describeError(error) });
        return { ok: false, reason: "plan" };
      }
      if (!wanted.tracks.length) {
        diagnostics({ event: "music.grow.empty", agentId });
        return { ok: false, reason: "empty" };
      }
      const verified = await verifyMusicTaste(wanted.tracks, {
        search: (keyword) => searchSongs(ctx.network, { keyword, limit: 10 }),
        fallback: tasteBiliFallback(agentId),
        maxTracks: GROW_TARGET_TRACKS,
      });

      // 歌单里已经有的一律不收：模型偶尔会把已经在那儿的歌再报一遍。
      const have = new Set(owned.flatMap((list) => list.tracks.map((track) => track.id)));
      const fresh = verified.tracks.filter((track) => !have.has(track.id));
      if (fresh.length < GROW_MIN_TRACKS) {
        diagnostics({
          event: "music.grow.thin",
          agentId,
          wanted: wanted.tracks.length,
          verified: verified.tracks.length,
          duplicate: verified.tracks.length - fresh.length,
          // 把没成的歌名留住：下次想知道「到底报了啥、为什么一首都没搜到」
          // 不用去翻模型那条回包（2026-12-04 第一次 grow 就撞上全 miss）。
          titles: wanted.tracks.slice(0, 4).map((one) => one.title).join("|").slice(0, 120),
        });
        // missed 是累积的：把这次没搜到的接在旧的后面，去重后留最近 12 条。
        // 只留一轮的话，上一轮被避开的歌名下一轮又会被忘掉，反复重叠（2026-12-04）。
        musicTasteBook.save(agentId, {
          missed: [...wanted.tracks.map((one) => ({ title: one.title, artists: one.artists, reason: "not-found" })), ...(book.missed ?? [])]
            .filter((one, index, all) => all.findIndex((other) => other.title === one.title && other.artists === one.artists) === index)
            .slice(0, 12),
        });
        return { ok: false, reason: "thin" };
      }

      // 添到哪张：模型点名的那张 → 否则能开新的就开新的 → 否则添到最近动过、且没满的那张。
      const target = owned.find((list) => list.id === wanted.listId && list.tracks.length < GROW_LIST_FULL) ?? null;

      let list = null;
      let opened = false;
      if (target) {
        for (const track of fresh) musicLists.addTrack(target.id, track);
        list = musicLists.get(target.id);
      } else if (canOpen && wanted.newListName && !wanted.listId) {
        list = musicLists.createWithTracks({ agentId, name: wanted.newListName, tracks: fresh });
        opened = true;
      } else {
        const room = owned
          .filter((one) => one.tracks.length < GROW_LIST_FULL)
          .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0] ?? null;
        if (!room) {
          diagnostics({ event: "music.grow.full", agentId, lists: owned.length });
          return { ok: false, reason: "full" };
        }
        for (const track of fresh) musicLists.addTrack(room.id, track);
        list = musicLists.get(room.id);
      }

      musicTasteBook.save(agentId, {
        lastGrowAt: new Date().toISOString(),
        grown: (Number(book.grown) || 0) + fresh.length,
        ...(opened ? { lastNewListAt: new Date().toISOString() } : {}),
        missed: verified.missed,
      });
      diagnostics({
        event: "music.grow.ready",
        agentId,
        listId: list?.id ?? "",
        name: list?.name ?? "",
        added: fresh.length,
        opened,
        tracks: list?.tracks.length ?? 0,
        why: wanted.why.slice(0, 60),
      });
      succeeded = true;
      return { ok: true, list, added: fresh.length, opened };
    } catch (error) {
      diagnostics({ event: "music.grow.failed", agentId, error: describeError(error) });
      return { ok: false, reason: "threw" };
    } finally {
      musicTasteInFlight.delete(agentId);
      // 没长成就把下一次提前到几小时后。开头那一下已经把 nextGrowAt 排到了
      // 20～36 小时之后，不盖掉的话一次手气不好就要干等一天（2026-12-04）。
      if (!succeeded) musicTasteBook.save(agentId, { nextGrowAt: retryGrowAt() });
    }
  }

  /** 巡检：一次只伺候一个伙伴，挑最该长的那张。多个伙伴一起跑会同时烧模型和搜索配额。 */
  let growTickPromise = null;
  function runMusicGrowTick() {
    if (growTickPromise) return growTickPromise;
    growTickPromise = (async () => {
      const owners = new Set(
        musicLists.all()
          .filter((list) => list.agentId && list.tracks?.length)
          .map((list) => list.agentId),
      );
      if (!owners.size) return;
      const due = [...owners]
        .filter((agentId) => !musicTasteInFlight.has(agentId) && growDue(agentId))
        .map((agentId) => ({ agentId, next: Date.parse(musicTasteBook.get(agentId)?.nextGrowAt ?? "") || 0 }))
        .sort((a, b) => a.next - b.next);
      if (!due.length) return;
      await growPartnerMusic(due[0].agentId);
    })().finally(() => { growTickPromise = null; });
    return growTickPromise;
  }

  /**
   * 新闻取料（2026-10-20）。
   *
   * 这一层是补上「搜索只长考据」那个洞：查询词由世界领域确定性拼出来，
   * 不再让模型现编（规划那步今天已经因为 180 token 预算翻过一次车）。
   * 搜回来的东西只进短期池子，讲不讲、怎么讲留给最后一步的 ta 自己。
   */
  async function maybeFetchNews(agentId, now = new Date()) {
    const book0 = normalizeNewsBook(store.getProactiveState(agentId).newsBook, now);
    if (!newsQuota(now)) return { fetched: false, reason: "daily-limit" };
    if (!newsFetchDue(book0, now)) return { fetched: false, reason: "not-due" };
    const currentCity = activeCityDiscovery(agentId);
    const state = store.getProactiveState(agentId);
    const localQuery = currentCity && (now.getTime() - (Date.parse(state.localNewsFetchAt) || 0) >= 24 * 3600_000)
      ? cityDiscoveryQuery(currentCity.city, now) : "";
    const local = localQuery ? currentCity : null;
    const knowing = store.getKnowing(agentId);
    const domain = local ? { id: "local-city", name: "同城发现" } : pickDomainForNews(knowing.worldInterests, book0, { now });
    if (!domain) return { fetched: false, reason: "no-domain" };
    const query = localQuery || newsQueryFor(domain, { now });
    if (!query) return { fetched: false, reason: "no-query" };
    const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
    if (!fetcher) return { fetched: false, reason: "network-unavailable" };
    try {
      await loadUserName();
      const enhancement = await searchEnhancementConfig();
      if (local && local.key !== activeCityDiscovery(agentId)?.key) return { fetched: false, reason: "local-stale" };
      if (local) store.setProactiveState(agentId, { localNewsFetchAt: now.toISOString() });
      const search = await searchWeb(fetcher, { query, enhancement, privateTerms: [USER_NAME] });
      bookSearchOutcome(search);
      if (local && local.key !== activeCityDiscovery(agentId)?.key) return { fetched: false, reason: "local-stale" };
      if (!search.ok || !search.results?.length) {
        diagnostics({ event: "news.fetch.failed", agentId, domain: domain.name, reason: search.reason ?? "no-results" });
        store.setProactiveState(agentId, { newsBook: markNewsFetched(book0, domain.id, now) });
        return { fetched: false, reason: search.reason ?? "no-results" };
      }
      const latest = store.getProactiveState(agentId).newsBook;
      const added = addNewsItems(latest, { domain, query, results: local ? cityDiscoveryResults(search.results, local.city) : search.results, local }, now);
      store.setProactiveState(agentId, { newsBook: markNewsFetched(added.book, domain.id, now) });
      diagnostics({ event: "news.fetch.ready", agentId, domain: domain.name, query, results: search.results.length, added: added.added });
      return { fetched: true, domain: domain.name, added: added.added };
    } catch (error) {
      diagnostics({ event: "news.fetch.failed", agentId, domain: domain.name, error: describeError(error) });
      return { fetched: false, reason: describeError(error) };
    }
  }

  /**
   * 后台备稿（2026-11-23）。
   *
   * 走既有生图通路：同一份额度与审图，不另开预算、不绕过审图。
   * 开关关着、审图不可用、库存没满、离上次补货不够久、失败还在退避里，就不备。
   * 备出来的稿子放在这位伙伴自己的待分享队列里，等后面合适的轮次再取用。
   */
  async function maybePreparePendingShare(agentId, now = new Date()) {
    const global = store.getGlobalSettings();
    if (global.backgroundSharePrepEnabled !== true) return { prepared: 0, reason: "off" };
    let referenceId = "";
    try { referenceId = imageReferences.current(agentId)?.id ?? ""; } catch { referenceId = ""; }
    const partnerCity = effectiveCityFor(agentId);
    const cityCode = String(partnerCity.code ?? "");
    // 先清旧稿：身份、城市、授权变了就当场作废，不留在队列里。
    // 这一步排在冷却与退避前面：该作废的稿子不能因为「刚备过」而多留一阵。
    const metas = partnerAttachmentMetas(agentId);
    const messages = store.peekThread(agentId).messages;
    const stored = store.getPendingShares(agentId);
    const list = dropStalePendingShares(stored, { referenceId, cityCode,
      cityIllustration: partnerCity.illustrations === true && partnerCity.discoveries === true,
      sourceStates: pendingShareSourceStates(metas, messages) });
    if (list.length !== stored.length) store.savePendingShares(agentId, list);
    // 两类分开算库存（2026-11-27）：照片是一次性的，表情可以反复用，不能互相挤名额。
    const photoCount = list.filter((row) => row.kind === "photo").length;
    const stickerCount = list.filter((row) => row.kind === "sticker").length;
    const photoFull = photoCount >= PENDING_SHARE_PHOTO_CAP;
    const stickerFull = stickerCount >= PENDING_SHARE_STICKER_CAP;
    if (photoFull && stickerFull) return { prepared: 0, reason: "full" };
    // 审图不可用就不备：没人审的稿不算库存。
    if (global.imageReviewEnabled !== true || !imageReviewReady(agentId)) return { prepared: 0, reason: "no-review" };
    if (!chatImageServiceReady) return { prepared: 0, reason: "image-service-unavailable" };
    if (imageQuota?.available(agentId) !== true) return { prepared: 0, reason: "no-quota" };
    // 备稿不能把当天的额度吃到见底（2026-11-27）：库存是给聊天和主动出图打底的，
    // 抢在前头把额度用光，反而让真正该发的那一刻发不出图。至少给当场留一半。
    const quotaNow = imageQuota?.usage(agentId) ?? null;
    if (quotaNow) {
      const globalLeft = quotaNow.globalLimit - quotaNow.globalUsed - quotaNow.globalPending;
      const partnerLeft = quotaNow.partnerLimit - quotaNow.partnerUsed - quotaNow.partnerPending;
      const globalFloor = Math.max(2, Math.ceil(quotaNow.globalLimit / 2));
      const partnerFloor = Math.max(1, Math.ceil(quotaNow.partnerLimit / 2));
      if (globalLeft < globalFloor || partnerLeft < partnerFloor) return { prepared: 0, reason: "reserve" };
    }
    const state = store.getProactiveState(agentId);
    const pendingState = state.pendingShares && typeof state.pendingShares === "object" ? state.pendingShares : {};
    const filledAt = Date.parse(String(pendingState.lastFilledAt ?? "") || "") || 0;
    const attemptedAt = Date.parse(String(pendingState.lastAttemptAt ?? "") || "") || 0;
    // 备过也好、ta 这一轮决定不做也好，都算数：这阵子不再去问。
    if (Math.max(filledAt, attemptedAt) && now.getTime() - Math.max(filledAt, attemptedAt) < PENDING_SHARE_FILL_GAP_MS) {
      return { prepared: 0, reason: "cooldown" };
    }
    const failedAt = Date.parse(String(pendingState.lastFailedAt ?? "") || "") || 0;
    if (failedAt && now.getTime() - failedAt < PENDING_SHARE_BACKOFF_MS) return { prepared: 0, reason: "backoff" };
    const city = normalizeLifeCity(partnerCity.city);
    const cityDiscovery = activeCityDiscovery(agentId);
    const source = pickPendingShareSource({
      items: normalizeNewsBook(state.newsBook, now).items,
      city,
      cityCode: String(partnerCity.code ?? ""),
      localKey: cityDiscovery?.key ?? "",
      // 同城发现与城市插画都开着，本地那条才算她此刻的、能画的东西。
      allowLocal: partnerCity.discoveries === true && partnerCity.illustrations === true,
      usedTitles: list.map((row) => row.title),
    });
    // 自制表情的候选：两处来。
    // ① 这段对话里她发过、本地读得到的表情（开关开着时）——伙伴自己挑哪张。
    // ② 她明确授权过的图（逐张授权那套仍然能用，但不是必须先做的那一步）。
    const usedSources = Array.isArray(pendingState.usedSources) ? pendingState.usedSources : [];
    const stickerCandidates = [
      ...conversationStickerSources(agentId, { usedIds: usedSources }),
      ...pickReferenceUseSources({ metas, agentId, hasBytes: (id) => !usedSources.includes(id) && fs.existsSync(attachmentPath(id)) })
        .map((row) => ({ id: row.id, title: row.title, action: row.description, said: "", kind: "attachment", path: attachmentPath(row.id) })),
    ];
    const stickerCountInList = list.filter((row) => row.kind === "sticker").length;
    const photoCountInList = list.filter((row) => row.kind === "photo").length;
    // 表情那格满了就只能备照片；照片满了就优先补表情。
    const wantSticker = !stickerFull && Boolean(referenceId) && stickerCandidates.length > 0
      && (photoFull || stickerCountInList <= photoCountInList);
    // 没有出处就没有稿：宁可队列空着。
    // 街景自拍也算一种出处：她自己的照片，背景是她这座城市的真实街景。
    const streetEntry = !photoFull && referenceId
      ? (() => {
        const consent = normalizeStreetViewConsent(partnerCity.streetView);
        const blockers = lifeCityBlockers({ lifeCity: city, lifeCityStreetView: partnerCity.streetView });
        if (!consent || blockers.length) return null;
        return streetViewLibrary?.peek({ city, lifeCityCode: cityCode, agentId }) ?? null;
      })()
      : null;
    if (!wantSticker && !source && !streetEntry) return { prepared: 0, reason: "no-source" };
    const itemId = `pending_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const draftCurrent = () => {
      const current = store.getGlobalSettings();
      const nowCity = effectiveCityFor(agentId);
      return current.backgroundSharePrepEnabled === true && current.imageReviewEnabled === true
        && String(nowCity.code ?? "") === cityCode && normalizeLifeCity(nowCity.city) === city
        && (imageReferences.current(agentId)?.id ?? "") === referenceId;
    };
    if (wantSticker) {
      // 让 ta 自己挑：只给编号和一句话说明，不给图。ta 也可以说这一轮不做。
      const picked = await partnerPicksStickerSource(agentId, stickerCandidates);
      if (!picked) {
        // ta 这一轮不做：记一笔，等下一个窗口再问。不用替他挑第一张。
        store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastAttemptAt: now.toISOString() } });
        diagnostics({ event: "pending-share.skipped", agentId, reason: "declined", candidates: stickerCandidates.length });
        return { prepared: 0, reason: "declined" };
      }
      const action = stickerCandidates.find((row) => row.id === picked);
      if (!action) return { prepared: 0, reason: "no-source" };
      // 图一只管动作（她发过的那张表情），图二只管当前角色（参考照）。顺序不能反。
      const prepared = await prepareChatImage(agentId, { prompt: stickerDraftPrompt(), self: true }, {
        pendingDraft: true,
        purpose: "sticker",
        stillCurrent: () => draftCurrent() && stickerSourceStillAllowed(agentId, action),
        sticker: {
          path: action.path, title: action.title,
          sourceAttachmentId: action.kind === "attachment" ? action.id : "",
          sourceStickerId: action.kind === "conversation-sticker" ? action.id : "",
        },
      });
      if (!prepared.attachment) {
        store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastFailedAt: now.toISOString() } });
        diagnostics({ event: "pending-share.failed", agentId, kind: "sticker", reason: "generate" });
        return { prepared: 0, reason: "generate-failed" };
      }
      const holder = messages.find((row) => row.role === "user" && !row.recalled && (action.kind === "attachment"
        ? row.attachment?.id === action.id
        : row.kind === "sticker" && (row.bubbles ?? []).some((piece) => stickerIdFromBubble(String(piece)) === action.id)));
      const item = {
        id: itemId,
        kind: "sticker",
        attachmentId: prepared.attachment.id,
        title: action.title ? `自制表情（照着「${action.title}」）` : "自制表情",
        description: stickerDraftPrompt(),
        sourceKind: action.kind === "conversation-sticker" ? "conversation-sticker" : "self-made-sticker",
        sourceTitle: action.title,
        sourceUrl: "",
        city,
        cityCode,
        referenceId,
        sourceAttachmentId: action.kind === "attachment" ? action.id : "",
        sourceStickerId: action.kind === "conversation-sticker" ? action.id : "",
        sourceMessageId: String(holder?.id ?? ""),
        self: true,
        createdAt: now.toISOString(),
      };
      store.savePendingShares(agentId, [...store.getPendingShares(agentId), item]);
      // 记下用过这份素材：下一回别再挑同一张。
      store.setProactiveState(agentId, {
        pendingShares: {
          ...pendingState,
          lastFilledAt: now.toISOString(),
          lastAttemptAt: now.toISOString(),
          usedSources: [...usedSources, action.id].slice(-8),
        },
      });
      diagnostics({ event: "pending-share.prepared", agentId, kind: item.kind, sourceKind: item.sourceKind, sourceId: action.id });
      return { prepared: 1, reason: "ok" };
    }
    // 街景自拍（2026-11-27）：她自己的照片，不是照着新闻画出来的画面。
    // 存货里最该有这一类：她在自己这座城市的真实街景里拍一张，随时能拿出来发。
    if (!wantSticker && streetEntry) {
      const street = {
        city,
        lifeCityCode: cityCode,
        referenceId,
        path: streetEntry.path,
        scene: streetEntry.scene,
      };
      const prepared = await prepareChatImage(agentId, { prompt: streetViewPhotoPrompt({ city }), self: true }, {
        pendingDraft: true,
        purpose: "street",
        stillCurrent: draftCurrent,
        street,
      });
      if (!prepared.attachment) {
        store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastFailedAt: now.toISOString() } });
        diagnostics({ event: "pending-share.failed", agentId, reason: "generate" });
        return { prepared: 0, reason: "generate-failed" };
      }
      const item = {
        id: itemId,
        kind: "photo",
        attachmentId: prepared.attachment.id,
        title: `${city}·${streetEntry.scene?.title ?? "街景"}`,
        description: streetViewPhotoPrompt({ city }),
        visual: await (async () => {
          try {
            const bytes = fs.readFileSync(attachmentPath(prepared.attachment.id));
            return await describeGeneratedImage(agentId, { bytes, mimeType: detectImageType(bytes) });
          } catch { return ""; }
        })(),
        sourceKind: "street",
        sourceTitle: streetEntry.scene?.title ?? "",
        sourceUrl: streetEntry.scene?.descriptionUrl ?? "",
        city,
        cityCode,
        referenceId,
        self: true,
        createdAt: now.toISOString(),
      };
      store.savePendingShares(agentId, [...store.getPendingShares(agentId), item]);
      store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastFilledAt: now.toISOString() } });
      diagnostics({ event: "pending-share.prepared", agentId, kind: item.kind, sourceKind: item.sourceKind });
      return { prepared: 1, reason: "ok" };
    }
    const self = Boolean(referenceId);
    const illustration = source.sourceKind === "city-illustration"
      ? { city, title: source.title, snippet: source.snippet, url: source.url }
      : null;
    const prepared = await prepareChatImage(agentId, { prompt: pendingSharePrompt({ source, city, self }), self }, {
      pendingDraft: true,
      purpose: "draft",
      stillCurrent: draftCurrent,
      illustration,
    });
    if (!prepared.attachment) {
      store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastFailedAt: now.toISOString() } });
      diagnostics({ event: "pending-share.failed", agentId, reason: "generate" });
      return { prepared: 0, reason: "generate-failed" };
    }
    const item = {
      id: itemId,
      kind: "photo",
      attachmentId: prepared.attachment.id,
      title: source.title,
      description: source.snippet,
      // 画面描述（2026-11-27）：存一句「这张画的是什么」，候选里才好接上话；
      // 没配识图、调用失败就给空串，退回用标题，不影响这张稿。
      visual: await (async () => {
        try {
          const bytes = fs.readFileSync(attachmentPath(prepared.attachment.id));
          return await describeGeneratedImage(agentId, { bytes, mimeType: detectImageType(bytes) });
        } catch { return ""; }
      })(),
      sourceKind: source.sourceKind,
      sourceTitle: source.title,
      sourceUrl: source.url,
      city,
      cityCode,
      referenceId,
      self,
      createdAt: now.toISOString(),
    };
    store.savePendingShares(agentId, [...store.getPendingShares(agentId), item]);
    store.setProactiveState(agentId, { pendingShares: { ...pendingState, lastFilledAt: now.toISOString() } });
    diagnostics({ event: "pending-share.prepared", agentId, kind: item.kind, sourceKind: item.sourceKind });
    return { prepared: 1, reason: "ok" };
  }

  /**
   * 给一位伙伴补一批话题种子。
   *
   * 2026-10-04：以前内容型主动消息只有一个来源——沿兴趣联网搜一个「新发现」，
   * 一次探索 18~36 小时才出一条，而伙伴一天可能开口七八次，剩下的只能拿戳一戳填。
   * 种子走的是另一条路：母题本身就有的厚度，不联网，一次长几条，攒成库存。
   */
  async function growSeeds(agentId, { now = new Date() } = {}) {
    const knowing = store.getKnowing(agentId);
    // 出题方向 = 母题 + 被对方接住过的癖好（2026-10-06）。
    // 以前只取母题，而母题全是出生自带的那几个，种子就永远只在那几个方向里堆。
    const motifs = topicSourcesOf(knowing.hobbies);
    if (!motifs.length) return { added: 0, reason: "no-motif" };
    const state = store.getProactiveState(agentId);
    const book = readSeedBook(state.topicSeeds, now);
    const usable = usableSeeds(book, { now });
    // 「后备库充足」（2026-10-06）：光看总数不够——库存满着、可出题的方向却有的是空仓，
    // 一旦那个方向被挑中就没货。所以只要还有空仓的方向，就继续补。
    const mutedIds = new Set(mutedMotifIds(readMoodBook(state.motifMood)));
    const live = motifs.filter((row) => !mutedIds.has(String(row.id)));
    const starved = live.filter((row) => !usable.some((item) => item.motifId === row.id));
    if (usable.length >= SEED_LOW_WATER && !starved.length) return { added: 0, reason: "enough" };
    const last = Date.parse(book.lastGrowAt ?? "") || 0;
    if (last && now.getTime() - last < SEED_GROW_COOLDOWN_MS) return { added: 0, reason: "cooling" };
    const motif = pickMotifForSeeds(motifs, book, { mutedIds });
    if (!motif) return { added: 0, reason: "no-motif" };
    const spec = seedSpec({ motif, existing: book, now });
    const raw = await askCheap(spec.systemPrompt, spec.userText, 420);
    const rows = parseSeedReply(raw);
    if (!rows.length) return { added: 0, reason: "empty" };
    const { book: next, added } = addSeeds(book, rows, { motif, now });
    if (!added) return { added: 0, reason: "duplicate" };
    store.setProactiveState(agentId, { topicSeeds: next });
    return { added, motif: motif.name };
  }

  /** 有好奇心时才沿着长期兴趣找一个新角度；搜索结果只短期留存，供主动分享使用。 */
  async function maybeExploreInterest(agentId, partnerName, now = new Date()) {
    const explorationStamp = threadStamp(agentId);
    let state = store.getProactiveState(agentId);
    let learning = readInterestLearning(state.interestLearning, now);
    const videoEnabled = videoPartnerEnabled(agentId);
    // 视频补货（2026-10-18）：一批候选全发完之后，剩下的半天到一天里视频由头整天缺席，
    // 只因为探索节拍还没到。当天还有配额、候选池空着时不等节拍，直接补一趟。
    const videoTopUp = videoTopUpDue({
      videoEnabled,
      quotaLeft: videoQuota(),
      hasCandidate: videoEnabled && Boolean(nextVideoCandidate(store.getVideoBook(agentId), now)),
      lastExploreAt: learning.lastExploreAt,
    }, { now });
    if (videoTopUp) {
      diagnostics({ event: "video.exploration.topup", agentId, lastExploreAt: learning.lastExploreAt ?? null });
    } else {
      if (!learning.curiosity.startedAt) {
        learning = scheduleExploration(learning, now);
        store.setProactiveState(agentId, { interestLearning: learning });
        return { explored: false, reason: "curiosity-started" };
      }
      if (!explorationDue(learning, now)) return { explored: false, reason: "not-curious-yet" };
    }
    if (videoEnabled ? nextVideoCandidate(store.getVideoBook(agentId), now) : nextDiscovery(learning, now)) {
      learning = scheduleExploration(learning, now);
      store.setProactiveState(agentId, { interestLearning: learning });
      return { explored: false, reason: "discovery-waiting" };
    }

    const retryLater = (reason) => {
      learning = scheduleExploration(learning, now, Math.random, { retry: true });
      store.setProactiveState(agentId, { interestLearning: learning });
      diagnostics({ event: "interest.exploration.skipped", agentId, reason });
      return { explored: false, reason };
    };

    try {
      await loadUserName();
      await maybeTendHobbies(agentId);
      const knowing = store.getKnowing(agentId);
      const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
      if (videoEnabled) {
        // 两路取材共享旧额度与材料门禁；约2/3先逛兴趣，1/3先逛热门，失败再试另一边。
        if (!videoPartnerEnabled(agentId) || !videoQuota()) return retryLater("video-daily-limit");
        const sources = Math.random() < 1 / 3 ? ["popular", "interest"] : ["interest", "popular"];
        const canContinue = () => videoPartnerEnabled(agentId) && videoQuota() && !focusCompanion.active() && threadStamp(agentId) === explorationStamp;
        const previous = normalizeVideoBook(store.getVideoBook(agentId), now);
        const seen = new Set([...previous.pending, ...previous.shares].map((row) => row.id));
        // 每轮至多新取帧一次、识图一次；缓存可跨伙伴复用同模型的事实，不生成额外口吻。
        let visualAttemptAvailable = true;
        for (const source of sources) {
          let topic = "";
          let interest = null;
          let plan = null;
          if (source === "interest") {
            const newsBook0 = normalizeNewsBook(store.getProactiveState(agentId).newsBook, now);
            const domain = pickDomainForNews(knowing.worldInterests, newsBook0, { now });
            topic = domain ? newsTopicFor(domain) : "";
            interest = domain ? { id: domain.id, name: domain.name } : null;
            plan = domain ? { focus: topic, searchQuery: topic } : null;
            if (!topic) {
              const hobby = pickInterestForExploration(knowing.hobbies, learning, { now });
              const spec = hobby ? explorationSpec({ interest: hobby, book: learning, now }) : null;
              let parsed = null;
              try { parsed = spec ? parseExplorationPlan(await askCheap(spec.systemPrompt, spec.userText, 800, { timeoutMs: 60_000 })) : null; }
              catch { /* 兴趣规划失败不堵住热门入口。 */ }
              if (parsed) {
                topic = parsed.searchQuery;
                plan = parsed;
                interest = { id: hobby.id, name: hobby.name };
              }
            }
            if (!canContinue()) return retryLater("video-exploration-stale");
            if (!topic || !isSafeSearchQuery(topic, [USER_NAME, partnerName])) continue;
          }
          const login = await videoLogin();
          if (!login?.ok) return retryLater("video-login-required");
          if (!canContinue()) return retryLater("video-exploration-stale");
          let search = source === "popular"
            ? await fetchPopularVideos(fetcher)
            : await searchVideos(fetcher, topic, { cookie: login.cookie, order: "click",
              publishedAfter: Math.floor(now.getTime() / 1000) - 30 * 24 * 60 * 60,
              publishedBefore: Math.floor(now.getTime() / 1000) });
          if (!canContinue()) return retryLater("video-exploration-stale");
          // 若服务端日期筛选失效或近期材料不足，再补一页最新；最终仍本地筛近30天后比热度。
          if (source === "interest" && selectVideoResults(search.results, { source, seen, now }).length < 5) {
            const recent = await searchVideos(fetcher, topic, { cookie: login.cookie, order: "pubdate",
              publishedAfter: Math.floor(now.getTime() / 1000) - 30 * 24 * 60 * 60,
              publishedBefore: Math.floor(now.getTime() / 1000) });
            if (!canContinue()) return retryLater("video-exploration-stale");
            if (recent.ok) search = { ok: true, results: [...(search.results ?? []), ...recent.results] };
          }
          if (!search.ok) {
            diagnostics({ event: "video.exploration.source-unavailable", agentId, source });
            continue;
          }
          // 每路最多一半名额，给另一条路留下机会，材料尝试总上限仍10条。
          const fresh = selectVideoResults(search.results, { source, seen, now, limit: Math.floor(VIDEO_TRY_PER_ROUND / 2) });
          diagnostics({ event: "video.exploration.search", agentId, source, query: topic.slice(0, 60),
            results: (search.results ?? []).length, fresh: fresh.length });
          for (const result of fresh) {
            if (!canContinue()) return retryLater("video-exploration-stale");
            seen.add(`${result.bvid}:1`);
            let materials = await collectVideoMaterials(fetcher, result.bvid, { cookie: login.cookie, requireSubtitle: false });
            if (!canContinue()) return retryLater("video-exploration-stale");
            const enhanced = await videoUnderstanding.enhance(materials, {
              vision: globalVision(),
              cookie: login.cookie, allowNewRequest: visualAttemptAvailable, canContinue,
            });
            if (enhanced.attempted) visualAttemptAvailable = false;
            materials = enhanced.materials;
            if (!canContinue()) return retryLater("video-exploration-stale");
            if (!materials.ok || !materials.shareable) {
              diagnostics({ event: "video.exploration.unusable", agentId, bvid: result.bvid,
                reason: String(materials.reason ?? materials.subtitleReason ?? "").slice(0, 120) || null, readKind: materials.readKind ?? null });
              continue;
            }
            const candidate = makeVideoCandidate(materials, { interest, plan, source }, new Date());
            if (!candidate) continue;
            store.saveVideoBook(agentId, addVideoCandidate(store.getVideoBook(agentId), candidate));
            store.setProactiveState(agentId, { interestLearning: scheduleExploration(store.getProactiveState(agentId).interestLearning, new Date()) });
            diagnostics({ event: "video.exploration.ready", agentId, source, bvid: materials.video.bvid, page: materials.video.page ?? 1,
              readKind: candidate.readKind, visual: Boolean(candidate.visual), visualSource: enhanced.reason,
              domain: interest?.name ?? null });
            return { explored: true, source: "bilibili" };
          }
        }
        return retryLater("video-no-usable-candidate");
      }
      const hobby = pickInterestForExploration(knowing.hobbies, learning, { now });
      if (!hobby) return retryLater("no-interest");
      const spec = explorationSpec({
        interest: hobby,
        book: learning,
        now,
      });
      // 2026-10-20：探索问句那步从 180 抬到 800。以前 180 的输出预算被思考吃干净，
      // 中午那趟直接回空包（provider-or-empty），整趟取料连搜索词都没生成。
      const rawPlan = await askCheap(spec.systemPrompt, spec.userText, 800, { timeoutMs: 60_000 });
      const plan = parseExplorationPlan(rawPlan);
      if (!plan) return retryLater("no-new-angle");
      const enhancement = await searchEnhancementConfig();
      const search = await searchWeb(fetcher, { query: plan.searchQuery, enhancement, privateTerms: [USER_NAME, partnerName] });
      bookSearchOutcome(search);
      if (!search.ok || !search.results?.length) return retryLater(search.reason ?? "no-results");
      const added = addDiscovery(learning, { interest: hobby, plan, results: search.results }, now);
      if (!added.added) return retryLater(added.reason);
      learning = scheduleExploration(added.book, now);
      store.setProactiveState(agentId, { interestLearning: learning });
      diagnostics({
        event: "interest.exploration.ready",
        agentId,
        interest: hobby.name,
        focus: plan.focus,
        results: search.results.length,
        contextChars: formatSearchContext(search.results).length,
        partnerName,
      });
      return { explored: true, interest: hobby.name, focus: plan.focus };
    } catch (error) {
      return retryLater(describeError(error));
    }
  }

  /**
   * 回复之后在后台静悄悄整理。
   *
   * `burst` = 她刚才一口气连说了几条。连着好几条的时候，那些没被她接住的话头
   * 得马上过一遍话题本，以后当由头带出来（不靠"攒够十条"那个阀）。
   */
  function scheduleMemoryWork(agentId, { burst = 0 } = {}) {
    if (memoryWorkScheduled.has(agentId)) return;
    memoryWorkScheduled.add(agentId);
    void queueMemoryJob(agentId, async () => {
      const rolled = await maybeRollup(agentId);
      await maybeCloseDay(agentId);
      await maybeRefreshProfile(agentId, { force: Boolean(rolled.rolled) });
      await maybeExtractTopics(agentId, { force: burst >= 2 });
      await maybeDraftPersonality(agentId);
      await maybeTendHobbies(agentId);
    }).finally(() => memoryWorkScheduled.delete(agentId));
  }

  // ─────────────────────── 话题本（M5 的核心） ───────────────────────

  // 低频聊天也要有机会留下由头；不必等满十条才整理。
  const TOPIC_MIN_NEW_MESSAGES = 6;
  const TOPIC_MIN_GAP_MS = 20 * 60 * 1000;

  /** 把到点的发酵话题推进成 ready、清掉老账（不调模型，很便宜）。 */
  function upkeepTopics(agentId, { eager = false } = {}) {
    const now = new Date();
    // ⚠️ 返回形状不一样，别顺手都加 .book：
    //    refreshUsedTopics / pruneTopics → 直接给本子
    //    advanceTopics → { book, changed }
    let book = refreshUsedTopics(store.getTopicBook(agentId), now, { eager });
    book = advanceTopics(book, now).book;
    book = pruneTopics(book, now);
    return store.saveTopicBook(agentId, book);
  }

  /** 从最近的对话里抽新话题。攒够了新的才抽，不是每句话都抽。 */
  async function maybeExtractTopics(agentId, { force = false } = {}) {
    const sourceStamp = memorySourceStamp(agentId);
    const book = upkeepTopics(agentId);
    const messages = conversationMessages(store.getThread(agentId).messages);
    if (messages.length === 0) return { extracted: false, reason: "no-messages" };

    let fresh = messages.length;
    if (book.extractedThroughId) {
      const index = messages.findIndex((row) => row.id === book.extractedThroughId);
      fresh = index < 0 ? messages.length : messages.length - index - 1;
    }
    const last = Date.parse(book.lastExtractedAt ?? "") || 0;
    if (!force && (fresh < TOPIC_MIN_NEW_MESSAGES || Date.now() - last < TOPIC_MIN_GAP_MS)) {
      return { extracted: false, fresh, topics: book.topics.length };
    }

    const sample = messages.slice(-30);
    // 说话人得标真名：以前伙伴那几行标成「我」，抽取时把它当成了用户提过的事，
    // 伙伴自己抛的兴趣被收回本子，隔天又“回来说”一遍。
    const partnerName = (await listPartners().catch(() => []))
      .find((row) => row.id === agentId)?.name ?? agentId;
    const spec = topicSpec(sample, existingTitles(book), (rows) => renderForSummary(rows, USER_NAME, partnerName));
    let raw = "";
    try {
      raw = await memoryAsker(agentId)(spec.systemPrompt, spec.userText, 400);
    } catch (error) {
      if (error?.code === "MEMORY_NO_MODEL") {
        noteMemoryFailure(agentId, "memory.topics.failed", "no-model");
        return { extracted: false, reason: "no-model" };
      }
      diagnostics({ event: "memory.topics.failed", agentId, error: describeError(error) });
      return { extracted: false, reason: "threw" };
    }
    if (memorySourceStamp(agentId) !== sourceStamp) return { extracted: false, reason: "source-changed" };
    const incoming = parseTopics(raw);
    const merged = mergeTopics(book, incoming, new Date());
    const next = store.saveTopicBook(agentId, {
      ...merged.book,
      lastExtractedAt: new Date().toISOString(),
      extractedThroughId: messages[messages.length - 1]?.id ?? null,
    });
    diagnostics({
      event: "memory.topics.ok",
      agentId,
      picked: incoming.length,
      added: merged.added,
      mergedCount: merged.merged,
      total: next.topics.length,
      rawHead: incoming.length ? null : String(raw ?? "").slice(0, 160),
    });
    return { extracted: true, added: merged.added, merged: merged.merged, total: next.topics.length };
  }

  // ─────────────────────────── 发消息 ───────────────────────────
  //
  // 她发出去的消息什么时候被接住，只看一件事：**ta手里有没有手机**。
  // 那是ta自己的节奏（lib/phone.js：拿一阵、放下一阵、再拿起来），
  // 跟她打不打开窗口、发不发言都没关系。她"在不在看"只决定要不要给她演实时那套。

  /**
   * 把模型输出切成气泡，中间那个 [表情:关键词] 换成一张真的表情包。
   *
   * 只借不给：图和偏好都来自「表情包」那份只读快照。读不到、命中不了，
   * 就只是不发，不影响说话。甩不甩交给ta自己按情绪判断，代码只管一条回复最多出一张
   * （多余的标记在 parseStickerMarker 那里就被吃掉了）。
   */
  function learnedStickerCatalog(agentId, catalog) {
    if (!catalog?.stickers.length) return catalog;
    const memory = store.readMemory(agentId);
    const rows = store.getThread(agentId).messages;
    const allowedIds = new Set(catalog.byId.keys());
    const aliases = new Map(readStickerLibrary(ctx.dataDir).stickers.filter(row => allowedIds.has(row.sourceId)).map(row => [row.id, row.sourceId]));
    const found = [];
    // 顺手认回最近的旧纠正，新收到的也走同一条链；不改历史消息或公共索引。
    for (let i = Math.max(0, rows.length - 400); i < rows.length; i += 1) {
      const row = rows[i];
      if (row.role !== "user") continue;
      const history = row.quote?.messageId ? rows : rows.slice(Math.max(0, i - 3), i);
      const correction = stickerCorrectionFrom(row, history, { aliases, allowedIds });
      if (correction) found.push(correction);
    }
    const corrections = normalizeStickerCorrections([...memory.stickerCorrections, ...found]);
    if (JSON.stringify(corrections) !== JSON.stringify(memory.stickerCorrections)) {
      store.writeMemory(agentId, { ...memory, stickerCorrections: corrections });
    }
    return applyStickerCorrections(catalog, corrections);
  }

  /**
   * 把自制表情接进日常挑图（2026-12-03）。
   *
   * 她定的规矩：做出来的表情就是正常表情包，平时该随手发出去，同一场景优先用自制的。
   * 所以把它们合成跟共享图库一样的形状，再塞进 preferred ——
   * 挑图先按标签语义匹配，命中同一档时自制的排前面。
   *
   * 没打上标签的也进来（不会命中任何词），等后台补上标签自然就活了。
   */
  function withSelfMadeStickers(agentId, catalog) {
    if (!catalog?.stickers?.length) return catalog;
    try {
      const rows = partnerAttachmentMetas(agentId).filter((meta) =>
        String(meta?.source?.kind ?? "") === "self-made-sticker"
        && meta?.collection?.sticker !== false
        && meta?.collection?.recalledSource !== true);
      if (!rows.length) return catalog;
      const extra = [];
      const preferred = new Set(catalog.preferred);
      for (const meta of rows) {
        const id = String(meta.id);
        if (!id || catalog.byId.has(id)) continue;
        const label = meta.collection?.label ?? null;
        extra.push({
          id,
          description: String(label?.description ?? meta.collection?.displayName ?? "自己做的表情").slice(0, 60),
          emotion: Array.isArray(label?.emotion) ? label.emotion : [],
          scene: Array.isArray(label?.scene) ? label.scene : [],
          keywords: Array.isArray(label?.keywords) ? label.keywords : [],
          selfMade: true,
        });
        preferred.add(id);
      }
      if (!extra.length) return catalog;
      const byId = new Map(catalog.byId);
      for (const row of extra) byId.set(row.id, row);
      return { ...catalog, stickers: [...catalog.stickers, ...extra], byId, preferred };
    } catch { return catalog; }
  }

  // ─────────────────── 表情用法自动同步（默认关） ───────────────────
  //
  // 她在聊天里纠正过某张共享表情的用法（“这张不是卖萌，是被夸了之后假装不在意”），
  // 顺手把这条用法告诉图库，图库那边挑图才不会又按旧标签选错。
  //
  // 边界：默认关；只处理她刚发的那一条；只推共享图库里的表情；普通照片不推；
  // 她说「只留这里」就不推；同步在后台做，不等它，也不碰回聊。
  const usageSyncer = createUsageSyncer({
    request: (payload) => store.getGlobalSettings().stickerUsageSyncEnabled === true
      ? ctx.bus.request(USAGE_SYNC_TARGET, payload, { timeout: USAGE_SYNC_TIMEOUT_MS })
      : { ok: false, error: "自动同步已关闭" },
    diagnostics,
  });

  /**
   * 处理这一条新消息里的用法纠正。
   * 只看这一条 + 它前面的几条（找得到那张图），不回头翻旧账。
   */
  async function scheduleStickerUsageSync({ agentId, message, history }) {
    try {
      if (store.getGlobalSettings().stickerUsageSyncEnabled !== true) return;
      // 她明说只留这儿，就不推：这条纠正只留在茶话会本地。
      if (mentionsLocalOnly(message?.text)) {
        diagnostics({ event: "sticker.usage-sync.skipped", agentId, reason: "local-only" });
        return;
      }
      const index = await readCatalog(ctx);
      if (!index) return;
      const catalog = buildCatalog(index, agentId);
      if (!catalog?.stickers?.length) return;
      // 只认共享图库里的编号：本地独有的图、她发的普通照片，都不在里头。
      const allowedIds = new Set(catalog.byId.keys());
      if (!allowedIds.size) return;
      const aliases = new Map(readStickerLibrary(ctx.dataDir).stickers
        .filter(row => allowedIds.has(row.sourceId))
        .map(row => [row.id, row.sourceId]));
      const correction = stickerCorrectionFrom(message, history || [], { aliases, allowedIds });
      if (!correction) return;
      // 只同步用法所在的分句，别顺手带上后半句的闲聊。
      const meaning = correction.meaning.split(/[，,；;。！？\n]/u, 1)[0].trim();
      const normalized = normalizeStickerCorrections([{ ...correction, meaning }])[0];
      if (!isSyncableCorrection(normalized)) return;
      const result = await usageSyncer.sync({ stickerId: normalized.id, meaning: normalized.meaning });
      // 只记事实：成了就是成了，没成就是没成，不给自己贴标签。
      diagnostics({
        event: "sticker.usage-sync",
        agentId,
        stickerId: normalized.id,
        status: result.status,
        ...(result.error ? { error: result.error } : {}),
      });
    } catch (error) {
      diagnostics({ event: "sticker.usage-sync.error", agentId, error: describeError(error) });
    }
  }

  async function composeBubbles(agentId, rawText, { maxBubbles = 6, history = [], currentContext = {} } = {}) {
    // 旧图协议在这一层也要剥：不然内部 JSON 会跟着分条进聊天。
    const mark = parseStickerMarker(parseChatImage(parseOldImageProtocol(rawText).text).text);
    let stickerBubble = null;
    let stickerId = null;
    let stickerException = null;
    if (mark.keyword) {
      const index = await readCatalog(ctx);
      const catalog = index ? withSelfMadeStickers(agentId, learnedStickerCatalog(agentId, buildCatalog(index, agentId))) : null;
      if (catalog) {
        const stickerPolicy = stickerPolicyFor(agentId, currentContext);
        const picked = pickSticker(catalog, {
          keyword: mark.keyword,
          recentIds: recentStickerIds(history),
          policy: stickerPolicy,
        });
        if (picked) {
          stickerBubble = encodeStickerBubble(picked.id);
          stickerId = picked.id;
          if (stickerPolicy.restrictToSpecific && stickerPolicy.allowedIds.includes(String(picked.id))) {
            stickerException = { guideIds: stickerPolicy.guideIds, stickerId: String(picked.id) };
          }
        }
      }
    }

    const budget = Math.max(1, Number(maxBubbles) || 6);
    const room = Math.max(1, budget - (stickerBubble ? 1 : 0));
    const before = mark.before ? splitReply(mark.before, { maxBubbles: room }) : [];
    const after = mark.after
      ? splitReply(mark.after, { maxBubbles: Math.max(1, room - before.length) })
      : [];
    const bubbles = [...before];
    if (stickerBubble) bubbles.push(stickerBubble);
    bubbles.push(...after);
    return { bubbles, sentSticker: Boolean(stickerBubble), stickerId, stickerException, marker: mark.keyword || "" };
  }

  /** 落库用的纯文本：表情包不进去，只留一个记号，免得历史里带哨兵字符。 */
  function visibleTextOf(bubbles) {
    const visible = bubbles.filter((piece) => !isStickerBubble(piece));
    const hasSticker = visible.length !== bubbles.length;
    const text = visible.join("\n");
    if (!hasSticker) return text;
    return text ? `${text}\n[表情]` : "[表情]";
  }

  /**
   * 调不动过的模型先记十分钟，别让每一句都先撞一次同样的墙。
   *
   * 额度一般按小时恢复，凭据问题也得人去改配置；这点时间不会错过真正的恢复，
   * 却能把“每句话都白等一次超时”挡掉。降级链走完之后，冷却中的模型仍然会被试
   * （链上只剩它一个时总得开口），这里只负责把顺序往后推。
   */
  const MODEL_COOLDOWN_MS = 10 * 60 * 1000;
  const coolingModels = new Map();
  const modelCoolingDown = (ref) => {
    const key = modelKey(ref);
    return Boolean(key) && (coolingModels.get(key) ?? 0) > Date.now();
  };
  const coolDownModel = (ref) => {
    const key = modelKey(ref);
    if (key) coolingModels.set(key, Date.now() + MODEL_COOLDOWN_MS);
  };

  /**
   * 生成一份回复并落库。同步那条路（她在场）和异步那条路都用它。
   * 只管生成与入账，节奏、提醒那些外面各自接。
   */
  function festivalGreetingPending(agentId, festival, day) {
    const settings = store.getGlobalSettings();
    if (settings.publicEventsEnabled === false || settings.festivalGreetingEnabled === false
      || !shouldSendFestival({ festival, day, agentId, state: store.getGlobalRuntime() })) return false;
    // 旧版本的自然聊天没记过这笔账，升级当天也别把已说过的节日再说一遍。
    return !store.getThread(agentId).messages.some((row) => row.role === "assistant" && !row.recalled
      && isSpeechMessage(row) && didMentionFestival(row.text, festival) && publicEventDayOf(row.at) === day);
  }

  async function composeReply(agentId, { repliedTo = null, mayPass = false, currentMessageId = null, excludeMessageId = null, replaceMessageId = null, isCurrent = null, onCapture = null, signal = null } = {}) {
    signal?.throwIfAborted();
    if (focusCompanion.active()?.companionId === agentId) return { ok: false, reason: 'silent', generationMs: 0 };
    await loadUserName();
    const startedAt = Date.now();
    // 先把上次没看清的图补上：ta 这会儿要回话，得真看见那张图，而不是照着「没能看清」猜。
    // 补完再取上下文：下面 selectReplyContext 走的是补过之后的账，不会拿到那份没说明的旧消息。
    await backfillVisionNote(agentId, store.pendingMessages(agentId));
    signal?.throwIfAborted();
    // 近期原话不跟摘要水位绑在一起；失败的摘要不能把两者之间的往来遮掉。
    const windowed = selectReplyContext(store.getThread(agentId).messages.filter((row) => row?.id !== excludeMessageId));
    // 回复目标必须是这轮实际看进去的最后一条用户消息；否则连发时会把已经覆盖的话误判成漏回。
    const replyTargetId = [...windowed].reverse().find((row) => row?.role === "user" && !row.recalled && isSpeechMessage(row))?.id ?? repliedTo;
    // 这就是本轮真正的目标上界。外面靠它盖章已读，所以得把捕获到的目标报上去。
    if (replyTargetId) onCapture?.(replyTargetId);
    currentMessageId ??= replyTargetId;
    // 这轮捕获之后又落进来新的她的话：旧稿不能再原样送出去。返回 superseded 让外层
    // 在同一条回合里顺序重来（不新开第二个生成）。
    const targetStillLive = () => !replyTargetId || store.getThread(agentId).messages.some((row) => row.id === replyTargetId && row.role === "user" && !row.recalled);
    const superseded = () => (replyTargetId ? hasNewerUserMessage(store.getThread(agentId).messages, replyTargetId) : null);
    const supersededResult = (stage) => {
      if (!targetStillLive()) {
        diagnostics({ event: "reply.stale", agentId, stage, reason: "target-gone" });
        return { ok: false, reason: "stale", generationMs: Date.now() - startedAt };
      }
      const check = superseded();
      if (!check?.superseded) return null;
      diagnostics({ event: "reply.superseded", agentId, stage, supersededBy: check.newerMessageId });
      return { ok: false, reason: "superseded", supersededBy: check.newerMessageId, generationMs: Date.now() - startedAt };
    };
    // 极明显的聊天句号先在只读消息判断阶段收口，不提前消耗日子账本等上下文状态。
    // 但先看有没有新话顶上来：拿上一轮那个句号安静收尾，会把她刚补的那句晾在未读上没人管。
    if (shouldQuietClose(windowed, currentMessageId || repliedTo)) {
      const staleClosing = supersededResult("quiet-close");
      if (staleClosing) return staleClosing;
      const generationMs = Date.now() - startedAt;
      diagnostics({ event: "reply.silent", agentId, generationMs, reason: "obvious-closing-signal" });
      return { ok: false, reason: "silent", generationMs };
    }
    // 旧日账在回复后的后台整理；失败不能拖住眼前聊天，更不能每次插话重试它。
    const [partners, persona] = await Promise.all([listPartners(), getPersona(agentId)]);
    const partner = partners.find((row) => row.id === agentId);
    const memory = store.readMemory(agentId);
    const memoryQuery = windowed.filter((row) => !row.recalled).slice(-4).map((row) => row.text ?? "").join(" ");
    // 早上的检索多带一句跟起床有关的词（2026-12-17）：她说过好几回每天都这个点醒，
    // 别又把她这个点来当成稀奇事问「今天怎么起这么早」。
    const memoryRecallQuery = [memoryQuery, timeRecallCue(new Date())].filter(Boolean).join(" ");
    const recalledEntries = recallMemoryEntries(memory, memoryRecallQuery);
    const recalledVideos = selectVideoShares(memory.videoSharing, memoryQuery, {
      recentMessageIds: windowed.slice(-4).filter((row) => row.role === "assistant" && !row.recalled).map((row) => row.id),
    });
    const feedbackEntries = [...recalledEntries, ...videoCognitions(recalledVideos)];
    const memoryText = [buildMemoryBlock(memory, { query: memoryRecallQuery, sceneAware: true }), videoRecallText(recalledVideos)].filter(Boolean).join("\n\n");
    const feedbackStart = windowed.findLastIndex((row) => row.role === "assistant");
    const feedbackMessages = windowed.slice(feedbackStart + 1).filter((row) => row.role === "user" && !row.recalled).slice(-3);
    const feedbackPrompt = memoryFeedbackPrompt(feedbackEntries, feedbackMessages);
    const knowing = store.getKnowing(agentId);
    const rhythmSettings = store.getGlobalSettings();
    const rhythmText = rhythmSettings.rhythmEnabled
      ? userRhythmText(store.getThread(agentId).messages, {
          now: new Date(),
          since: rhythmSettings.rhythmResetAt,
          includeStyle: rhythmSettings.rhythmStyleEnabled,
        })
      : "";
    const knowingText = buildKnowingText({
      disclosure: disclosureRatio(effectiveRelationship(knowing)),
      personality: knowing.personality,
      hobbies: knowing.hobbies,
      recognition: knowing.recognition,
      palette: knowing.palette,
      userName: USER_NAME,
    });
    const adaptationText = adaptationTextFor(agentId, knowing, new Date(), {
      currentTurnId: currentMessageId || replyTargetId || repliedTo || "",
    });
    // 表情包：只借不给。读不到就什么都不提，聊天照常。
    const stickerIndex = await readCatalog(ctx);
    const stickerCatalog = stickerIndex ? withSelfMadeStickers(agentId, learnedStickerCatalog(agentId, buildCatalog(stickerIndex, agentId))) : null;
    const stickerText = buildStickerHint(stickerCatalog);
    // ta自己那块表：现在几点、距上次说话多久、今天她开没开口
    const timeText = timeBlock({
      now: new Date(),
      messages: store.getThread(agentId).messages,
      userName: USER_NAME,
      // ta自己的困不困：按ta自己那份作息算，不靠外面的提醒
      sleep: store.getPartnerSettings(agentId).sleep,
      currentMessageId: currentMessageId || repliedTo,
    });
    // 拾光记的日子账本：只借不给。没装、快照坏了都当今天没什么可说的。
    // 这是她选的沉浸感（设置页「拾光记今日情境」），没打开就读都不读。
    // 日子按天说一遍就够（跨天或内容变了才重新露），不每轮把节日念叨一次。
    const latestUser = [...windowed].reverse().find((row) => row?.role === "user" && !row.recalled && isSpeechMessage(row));
    const threadMessages = store.getThread(agentId).messages;
    // 表情包沉默提醒（2026-10-26）：图库和解析都通、模型却连着几天不甩，
    // 说明缺的是可模仿的示范和成立的时机，不是能力。这里只在两个时机放行一次，不催量。
    const nudgeState = nudgeStateForToday(store.getPartnerSettings(agentId).stickerNudge, dayKey(new Date()));
    const stickerNudge = buildStickerNudge({
      signal: latestUserSignal(threadMessages),
      silenceRounds: stickerSilenceRounds(threadMessages),
      nudgesToday: nudgeState.count,
      // 玩起来这一路单独记额度，不然她每损一句就提醒一次。
      playToday: nudgeState.play,
      userName: USER_NAME,
    });
    const stickerNudgeText = stickerNudge.text;
    const latestUserIndex = latestUser ? threadMessages.findIndex((row) => row?.id === latestUser.id) : -1;
    const previousAssistant = latestUserIndex > 0
      ? previousAssistantBeforeUser(threadMessages, latestUserIndex)
      : null;
    const followupGap = Date.parse(latestUser?.at ?? "") - Date.parse(previousAssistant?.at ?? "");
    const previousAssistantText = followupGap >= 0 && followupGap <= 10 * 60_000 ? previousAssistant?.text : "";
    let daybookText = "";
    let festivalText = "";
    const festivalNow = new Date();
    const festivalDay = publicEventDayOf(festivalNow);
    const daybookTopics = daybookOn()
      ? daybookQueryTopics(latestUser?.text, { previousAssistantText })
      : [];
    // 她这句要是“我做完了”，先把那条待办划掉，再决定这一轮怎么回。
    // 顺序很重要：账落完了，ta 才知道自己刚才那句已经算数了。
    let daybookSnapshot = null;
    if (daybookOn()) {
      const read = await readDaybookVerbose(ctx);
      daybookSnapshot = read.snapshot;
      festivalText = buildFestivalResponseText(daybookSnapshot, { userName: USER_NAME });
      // 读不到时把原因记下来：静默 null 会让人对着一个没反应的待办猜半天。
      if (!daybookSnapshot) diagnostics?.({ event: "daybook.read.unavailable", agentId, reason: read.reason });
    }
    // 茶话会自己的一天（2026-10-31）：天气与节日自己查、自己记，不借拾光记。
    // 天气查不动就是没有，不猜；节日跟着自己的节日表走。
    let ownDayText = "";
    let ownFestivalText = "";
    // 节气不归节日那一档：不送祝福，只给一个时令的坐标（2026-11-07 立冬）。
    let ownSolarTermText = "";
    let ownFestival = "";
    let ownWeather = null;
    try {
      const own = await buildOwnDayContext({
        store,
        fetcher: weatherJsonFetcher(),
        now: festivalNow,
        userName: USER_NAME,
        // 同一片天冷却期内不重复摆：上一次是什么时候提的，ta 自己那份账里。
        lastWeatherState: {
          weatherLastMentionAt: store.getProactiveState(agentId).weatherLastMentionAt,
          weatherLastFactKey: store.getProactiveState(agentId).weatherLastFactKey,
        },
      });
      ownDayText = own.dayText || "";
      ownFestivalText = own.festivalText || "";
      ownSolarTermText = own.solarTermText || "";
      ownFestival = own.festival || "";
      ownWeather = own.weather || null;
      // 这次天气露面了就记账：同一片天三小时内不再重复摆，事实变了可以立刻重说。
      if (own.weatherMention?.should && own.weatherMention.factKey) {
        store.setProactiveState(agentId, {
          weatherLastMentionAt: Date.now(),
          weatherLastFactKey: own.weatherMention.factKey,
        });
      }
    } catch (error) {
      diagnostics?.({ event: "own.day-context.failed", agentId, error: describeError(error) });
    }
    let todoDoneText = "";
    try {
      // 落笔改由她点确认。这一层只攒一条待确认，账本一个字不动，ta 也只能说问句。
      const pending = store.getTodoProposals();
      const judged = proposeFromMessage({ text: latestUser?.text, snapshot: daybookSnapshot, diagnostics });
      if (judged.proposed && !hasProposal(pending, judged.todo.id)) {
        const made = makeProposal({ todo: judged.todo, agentId, text: latestUser?.text });
        if (made) {
          store.setTodoProposals([...pending, made]);
          todoDoneText = proposalAskText(judged.todo, { userName: USER_NAME });
          diagnostics?.({ event: "todo-propose.stored", agentId, title: made.title });
        }
      }
    } catch (error) {
      diagnostics?.({ event: "todo-propose.failed", agentId, error: describeError(error) });
    }
    try {
      const built = buildDaybookText(daybookSnapshot, agentId, {
        userName: USER_NAME,
        ...(daybookTopics.length ? { topics: daybookTopics } : {}),
      });
      if (built) {
        const lifeDay = dayKey(new Date());
        const hash = daybookHash(built);
        const mark = store.getPartnerSettings(agentId).daybook;
        if (shouldUseDaybook({ enabled: daybookOn(), topics: daybookTopics, mark, lifeDay, hash })) {
          daybookText = built;
          if (!daybookTopics.length) store.setPartnerSettings(agentId, { daybook: { lifeDay, hash } });
          else diagnostics({ event: "daybook.on-demand", agentId, topics: daybookTopics });
        }
      }
    } catch (error) {
      diagnostics({ event: "daybook.failed", agentId, error: describeError(error) });
    }
    // 普通日子情境按天去重；节日回应独立于这笔记账，直到当前聊天已经自然提过。
    // 自己的那份排在前面：同一件事只说一遍——拾光记那段里重复的节日/天气行就摘掉。
    let mergedDaybook = daybookText;
    if (ownFestival) mergedDaybook = mergedDaybook.replace(/^今天是：.*$/m, "");
    // 拾光记那份可能还是旧的「窗外：」，新写法是「她那边的窗外：」——两种都得能摘掉。
    if (ownWeather?.line) mergedDaybook = mergedDaybook.replace(/^(?:.*那边的)?窗外：.*$/m, "");
    mergedDaybook = mergedDaybook.replace(/\n{3,}/g, "\n\n").trim();
    // 优先用茶话会日历，拾光记快照只接受同一天。问候与日常情境的去重账分开。
    const replyFestival = ownFestival || (daybookSnapshot?.today?.date === festivalDay ? festivalOf(daybookSnapshot) : "");
    const shouldGreetInReply = !replaceMessageId && festivalGreetingPending(agentId, replyFestival, festivalDay);
    const festivalCue = shouldGreetInReply
      ? `${ownFestivalText || festivalText}\n这一轮先回正题，再明确提到${replyFestival}，轻轻一句就好。`
      : "";
    daybookText = [ownDayText, mergedDaybook, festivalCue || ownSolarTermText].filter(Boolean).join("\n\n");
    const targetIndex = windowed.findLastIndex((row) => row.id === replyTargetId);
    const throughTarget = targetIndex >= 0 ? windowed.slice(0, targetIndex + 1) : [];
    const currentRows = throughTarget.slice(throughTarget.findLastIndex((row) => row.role === "assistant" && !row.recalled) + 1)
      .filter((row) => row.role === "user" && !row.recalled && isSpeechMessage(row)).slice(-3);
    const currentText = currentRows.map((row) => row.text ?? "").join("\n");
    const workfeedText = workfeedOn()
      ? relatedWorkfeedText(store.readWorkfeed(), agentId, { query: currentText, userName: USER_NAME })
      : "";
    // 再往前一步就是真发模型了：她在这串读取期间补的话，连 chatSearch 那次
    // utility 请求和兴趣「已拿出手」的记账都省下来。
    const stalePreSearch = supersededResult("before-search");
    if (stalePreSearch) return stalePreSearch;
    const previousUser = threadMessages.slice(-12).reverse()
      .find((row) => row?.role === "user" && row.id !== latestUser?.id && !row.recalled);
    const sincePrevious = Date.parse(latestUser?.at ?? "") - Date.parse(previousUser?.at ?? "");
    const previousSearchContext = findPreviousSearchContext(threadMessages, latestUser);
    const previousText = previousSearchContext
      || (sincePrevious >= 0 && sincePrevious <= 10 * 60_000 ? previousUser?.text : "");
    const historyIntent = shouldOfferHistoryLookup(latestUser?.text, {
      knownTopics: recalledEntries.flatMap((row) => row.keys ?? []),
    });
    // 回查私下说过的话只走本地工具，别把问旧话当成公开搜索请求。
    const chatSearch = historyIntent.offer ? { attempted: false, context: "" } : await searchForChat({
      text: latestUser?.text,
      previousText,
      ask: (prompt, text) => askCheap(prompt, text, 180, { timeoutMs: 10_000 }),
      fetcher: typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null,
      privateTerms: [USER_NAME, partner?.name ?? agentId],
      enhancement: await searchEnhancementConfig(),
    });
    bookSearchOutcome(chatSearch);
    if (chatSearch.attempted) diagnostics({ event: "chat.search", agentId, ok: chatSearch.ok, requestSent: chatSearch.requestSent === true, reason: chatSearch.reason, query: chatSearch.query ?? null, engine: chatSearch.engine ?? null, enhancedEngine: chatSearch.enhancedEngine ?? null, fallbackReason: chatSearch.fallbackReason ?? null, failures: chatSearch.failures ?? null, calls: chatSearch.calls ?? null, results: chatSearch.results ?? 0, candidates: chatSearch.candidates ?? 0, sources: chatSearch.sources ?? null });
    // 工具这一轮给不给（2026-10-21）：
    // 后台已经搜到材料 → 不给，一份材料够了，两边各搜一次是白花钱；
    // 后台没搜到（或者压根没触发）→ 给，让伙伴自己能发起一次。
    // 以前它没有这个发起权：说「我去查」是句空话，下一轮只能改口「你把链接给我」。
    const offerSearchTool = !historyIntent.offer && !chatSearch.context;
    // 给了没给、给了用没用，得分开能查：以前只看到 toolCalls:0，分不清是没给还是给了不用。
    diagnostics({ event: "chat.tool.offered", agentId, offered: offerSearchTool, hasPresearch: Boolean(chatSearch.context) });
    const webSearchTool = offerSearchTool
      ? createWebSearchTool({ agentId, partnerName: partner?.name ?? agentId })
      : null;
    // 用同一份链接清单决定要不要给工具、真能打开哪些地址。
    // 「看看嘛」可以接上一条链接；不靠这句有没有网址来猜她的意思。
    const linkOpenEnabled = () => store.getGlobalSettings().linkOpenEnabled !== false;
    const pageContextAt = Date.now();
    const allowedPageUrls = [...new Set(windowed
      .filter((row) => row?.role === "user" && !row.recalled)
      .slice(-8)
      .filter((row) => {
        const age = pageContextAt - Date.parse(row.at);
        return row.id === latestUser?.id || (age >= 0 && age <= 10 * 60_000);
      })
      .flatMap((row) => urlsInText(row.text)))];
    const canOpenPage = () => linkOpenEnabled() && allowedPageUrls.length > 0;
    const canSubmitTest = () => linkOpenEnabled() && hasPendingTest(agentId);
    const pageTools = canOpenPage() || canSubmitTest()
      ? createPageTools({
        agentId,
        fetcher: typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null,
        profileRoot: path.join(ctx.dataDir, "page-profile"),
        onEvent: (row) => diagnostics(row),
        allowedUrls: allowedPageUrls,
      })
      : null;
    // 手里有还没讲过的发现时，普通聊天也允许 ta 自然带出来。
    // 只有“这轮压根没拿到外部材料”时才给：有新料还拿旧料凑，反而像没在听。
    const heldAt = new Date();
    const heldDiscovery = chatSearch.context
      ? null
      : offerableDiscovery(store.getProactiveState(agentId).interestLearning, { now: heldAt });
    if (heldDiscovery) {
      store.setProactiveState(agentId, {
        interestLearning: markDiscoveryOffered(store.getProactiveState(agentId).interestLearning, heldDiscovery.id, heldAt),
      });
      diagnostics({ event: "chat.discovery.offered", agentId, discoveryId: heldDiscovery.id, interest: heldDiscovery.interestName });
    }
    // 立场料：ta 自己在意的态度 + 自己最近说过的判断 + 「最近太顺」的提醒。
    // 三样都只从本地已有数据里翻，不额外调模型；翻不到就不给，不硬凑。
    const echo = echoStreak(threadMessages);
    const stanceText = buildStanceText({
      inPlay: hobbyInPlay({ messages: threadMessages, hobbies: knowing.hobbies, text: latestUser?.text }),
      anchors: stanceAnchors(threadMessages),
      echo,
    });
    // 「太顺」这件事得事后看得见：记在自己的小本子上，不混进主动那本账。
    try {
      const watch = store.getSelfWatch(agentId);
      if (echo >= ECHO_MIN_STREAK && (watch.tone?.maxStreak ?? 0) < echo) {
        store.saveSelfWatch(agentId, noteTone(watch, echo));
        diagnostics({ event: "stance.echo", agentId, streak: echo });
      }
    } catch (error) {
      diagnostics({ event: "stance.echo.failed", agentId, error: describeError(error) });
    }
    // 她这一句是不是明确要听声音：判据跟发语音那边共用。
    // 不告诉 ta 的话，它会一边被念成语音、一边在正文里解释自己发不了（2026-10-22 实机）。
    const voiceAsk = isExplicitVoiceRequest(
      replyTargetId ? threadMessages.find((row) => row.id === replyTargetId)?.text : latestUser?.text,
    );
    // ── 她发过来的视频（2026-10-23）─────────────────────────────
    // 这里只列出手边有哪些，**不替她去读**。想看哪条、什么时候看，都是 ta 自己的事——
    // 觉得没劲就压根不调，回一句「不看」或者甩个表情包，那才是真的拒绝。
    // 只扫文本，不取任何内容，零成本。
    const videoShelf = listVideoShelf({ messages: threadMessages });
    const videoText = formatVideoShelf(videoShelf);
    if (videoShelf.length) {
      diagnostics({ event: "chat.tool.video.offered", agentId, count: videoShelf.length });
      diagnostics({ event: "video.inbound.scan", agentId,
        hasSource: true, matched: true, replyTarget: replyTargetId ?? null,
        sourceHead: videoShelf[0]?.bvid ?? "" });
    }
    const imageEnabled = chatImageServiceReady && imageQuota?.available(agentId) === true;
    diagnostics({ event: "chat.image.offered", agentId, source: "chat", enabled: imageEnabled,
      reason: imageEnabled ? "available" : !chatImageServiceReady ? "service-unavailable" : "quota-or-tier" });
    let hasImageReference = false;
    if (imageEnabled) {
      try { hasImageReference = Boolean(imageReferences.current(agentId)); } catch { /* 坏参考照不能变成陌生脸 */ }
    }
    // 发图窗口（2026-11-27）：只在话题真该有图的那几轮，才给她发图的机会。
    // 每轮都问她同一道题，她很快会学会敷衍；判断集中起来，她反而想得起来。
    const partnerImageTier = store.getPartnerSettings(agentId).imageTier;
    const lastAssistantText = String([...threadMessages].reverse()
      .find((row) => row?.role === "assistant" && !row.recalled)?.text ?? "");
    // 2026-12-02：「刚发过图」要只看伙伴自己发的。她发图（截图、OC图）也算进来时，
    // 最近四条里有她一张，窗口就一直关着 —— 她越发图，伙伴越发不出图。
    const recentPhotoSent = [...threadMessages].reverse().slice(0, 4)
      .some((row) => row?.role === "assistant" && row?.attachment?.id && !row.recalled);
    // 她接着图片这个话头又说「再试试」：算她在催，窗口得跟着开（2026-12-06）。
    // 2026-12-18 改成看上下文，不靠单个词：她这句得是「再试试 / 好了没」之类的跟进，
    // 且前面近几句真在说照片/拍/发不出；换气泡时的「你看看对不对」＋「再试试自己换」不算。
    const photoFollowupAsk = isPhotoFollowup({
      latestText: latestUser?.text,
      recentMessages: [...threadMessages].reverse()
        .filter((row) => row && !row.recalled && row.id !== latestUser?.id)
        .slice(0, 4).reverse(),
    });
    const photoWindowOpen = shouldOfferPhotoWindow({
      enabled: imageEnabled,
      userText: String(latestUser?.text ?? ""),
      assistantText: lastAssistantText,
      tier: partnerImageTier,
      recentPhoto: recentPhotoSent,
      explicitAsk: hasExplicitPhotoAsk(latestUser?.text) || photoFollowupAsk,
    });
    // 候选画面：把「此刻真能拍的」摆好，她只挑编号，不必现场发明画面。
    const photoCandidates = photoWindowOpen
      ? buildPhotoCandidates({
        userText: String(latestUser?.text ?? ""),
        assistantText: lastAssistantText,
        todayLook: todayLookOf(agentId)?.look ?? "",
        hasReference: hasImageReference,
        limit: 3,
        // “小花”里的“花”会被当成她手边真有一朵花，配出一张跟话题无关的图。
        maskNames: [partner?.name ?? agentId, USER_NAME].filter(Boolean),
      })
      : [];
    diagnostics({ event: "chat.image.window", agentId, open: photoWindowOpen, candidates: photoCandidates.length });
    // 开口之前先算这一轮到底给不给得出图（2026-12-07）。
    // 限额、通道、额度没一样齐的时候，不再告诉它「生图能力已接通」，
    // 免得它张口就是「要得 我拍」，后台一张也画不出来。
    const imageOutlook = imageDeliveryOutlook(agentId, { text: currentText });
    if (imageEnabled && !imageOutlook.canDeliver) {
      diagnostics({ event: "chat.image.outlook.blocked", agentId, reason: imageOutlook.reason });
    }
    const imagePromptText = chatImagePrompt({
      enabled: imageEnabled, hasReference: hasImageReference, tier: partnerImageTier,
      todayLook: todayLookOf(agentId)?.look ?? "", candidates: photoCandidates, windowOpen: photoWindowOpen,
      canDeliver: imageOutlook.canDeliver,
    });
    // 旧图候选：这位伙伴手边的旧图与收藏，只给一小把，不把整个图库塞进去。
    const oldImageKeyword = keywordTokens(currentText);
    const playContext = oldImageContext(agentId, { keyword: oldImageKeyword, currentRows });
    const oldImageText = playContext.text;
    // 普通闲聊只露面本轮相关的备稿；主动送库存仍走原来的独立由头。
    const chatPendingShares = store.getPendingShares(agentId);
    const matchedShares = new Set(rankByOverlap(currentText, chatPendingShares, {
      getText: (row) => `${row.title ?? ""} ${row.visual ?? ""} ${row.description ?? ""}`, minScore: 6,
    }).map(({ row }) => row));
    const chatPendingPick = selectPendingShareCandidates(chatPendingShares.filter((row) => matchedShares.has(row)), { keyword: oldImageKeyword, limit: 2 });
    const chatPendingText = formatPendingShareCandidates(chatPendingPick.rows);
    // 手里的图先用（2026-12-02）：她定的路线是「手头有合适的就发它，
    // 聊到具体画面但手头没有，才现场生一张」。这里只把优先级说清，不替它选。
    const imageFirstText = chatPendingPick.rows.length
      ? "【手里的先用】下面【你之前留的图】里有贴得上这轮的：本来想发图就发那张，不用为了现拍把手里的放下；手头都不合适，才按上面说的现拍一张。一轮最多一张。"
      : "";
    // 做表情这件事（2026-12-02）：她连着要两回早安表情包，它两次都答应了、两次都没做到，
    // 第二次还变成乱拍一张窗外。手里没动作参考时真做不出来，就别拿一句「我记到了」换她再等一回。
    // 她发过好笑的表情（手上有动作参考）时这句不该再塞：那时候真能做，说了只会把它嘴堵上。
    const askingStickerNow = [...threadMessages].slice(-8)
      .some((row) => row?.role === "user" && /表情(?:包)?/u.test(String(row?.text ?? "")));
    const stickerSourceNow = askingStickerNow ? latestHerImageSource(agentId, { lookback: 400 }) : null;
    const stickerLimitText = askingStickerNow && !stickerSourceNow
      ? "【做表情这件事】你这会儿做不出一张新的自制表情（手上只有自己的外貌参考，缺一张动作参考）。别答应「我去做一张」，也别拿一张随手拍的照片顶上去交差；直接说清楚这一轮弄不了，或者问她要不要先用你现成的那几张。"
      : "";
    // 欠着的那张表情包：试到上限还没做成，这一轮聊到时老实说，别再「我记到了」（2026-12-02）。
    // 说过一次就记下，不每轮都抬一遍。
    const owedErrand = normalizeErrand(store.getProactiveState(agentId).selfStickerErrand);
    const errandOwedText = errandOwedLine(owedErrand);
    if (errandOwedText) store.setProactiveState(agentId, { selfStickerErrand: { ...owedErrand, toldAt: new Date().toISOString() } });
    // 自制表情的完成进度（2026-12-06）：她要看的是「答应过的那张到底到没到」。
    // 只认账本里最近几张，且「已发送」必须能在当前聊天窗口里找出那个表情气泡才算数；
    // 只进提示词，不写进聊天历史。
    const visibleStickerIds = new Set();
    for (const row of windowed) {
      for (const piece of row?.bubbles ?? []) {
        if (isStickerBubble(piece)) visibleStickerIds.add(stickerIdFromBubble(piece));
      }
    }
    const stickerCommissionText = stickerCommissionStatusText(store.getPhotoCommissions(agentId), { visibleStickerIds });
    // 轮换：这一轮露过面的挪到队尾，下次就轮到别的。不另存时间戳，顺序就是账。
    if (chatPendingPick.rows.length) {
      const pickedIds = new Set(chatPendingPick.rows.map((row) => row.id));
      const alreadyTail = chatPendingShares.slice(-chatPendingPick.rows.length).every((row) => pickedIds.has(row.id));
      if (!alreadyTail) {
        store.savePendingShares(agentId, [
          ...chatPendingShares.filter((row) => !pickedIds.has(row.id)),
          ...chatPendingShares.filter((row) => pickedIds.has(row.id)),
        ]);
      }
    }
    // 气泡：两边各穿什么、她最近换没换。聊天里也让它知道，不然她问「你看我换了没」会答得很木。
    const chatHerSkin = syncHerSkin(agentId);
    // 电脑那边手上还有活吗（2026-11-28）：同一个人两条线，忙的时候这边话短、长话改语音。
    const busyLevel = workBusyLevel(workBusy);
    if (busyLevel !== "idle") diagnostics({ event: "work.busy.reply", agentId, level: busyLevel });
    // 顺手点一下（2026-11-29）：只在她那句真挂得住、今天也还有额度时，才把这段给她。
    // 额度用完就不提——提示词里天天挂着一条做不了的动作，比不提更像在催。
    const feedLikeTarget = replyTargetId
      ? store.getThread(agentId).messages.find((row) => row?.id === replyTargetId)
      : null;
    const chatProactiveState = store.getProactiveState(agentId);
    // 她刚夸/踩过我：接下来三轮或二十分钟里带一点劲头，间隔也放宽些。
    const feedMomentum = activeFeedMomentum(chatProactiveState.partnerFeedMomentum ?? null, {
      now: new Date(),
      messages: threadMessages,
    });
    const feedText = gateFeedLike({
      state: chatProactiveState.partnerFeedLiked ?? null,
      minGapMs: feedMomentum ? FEED_MOMENTUM_MIN_GAP_MS : undefined,
    }).ok
      && Boolean(feedLikeTarget && feedLikeTarget.role === "user" && !feedLikeTarget.recalled)
      && !feedLikeTarget?.partnerFeed?.items?.length
      ? buildFeedHint({ tilt: feedMomentum?.tilt ?? "", stack: feedMomentum?.stack === true })
      : "";
    // 口吻守卫（2026-11-30）：每轮算一次，偏了就这一次给多两句样本并点名。
    // 无状态：不存「修过几次」，所以没有撤销时机和并发写的麻烦。
    // 只记指标名，不记私聊原文。
    // 性格改过之后旧发言不算尺子（2026-12-04）：拿自画像档案的更新时间当分界，
    // 只认那之后的发言。刚改完没攒够新样本就先安静，不拿旧性格卡新性格。
    const paletteTouchedAt = Date.parse(String(store.getKnowing(agentId)?.palette?.updatedAt ?? "")) || 0;
    const voiceSource = paletteTouchedAt > 0
      ? threadMessages.filter((row) => {
        const at = Date.parse(String(row?.at ?? ""));
        return Number.isFinite(at) && at > paletteTouchedAt;
      })
      : threadMessages;
    const voiceDrift = detectVoiceDrift(voiceSource);
    if (voiceDrift.drifted) {
      diagnostics({ event: "voice.drift", agentId, inject: voiceDrift.inject, signals: voiceDrift.signals });
    }
    // 关系自辩/算账（2026-12-02）：另一条独立信号，跟口吻漂移无关。
    // 只看 ta 自己近期说的话，不看她这句说了什么；命中两次以上才算，节奏跟口吻守卫一致。
    const relationDefense = detectRelationDefense(threadMessages);
    if (relationDefense.detected) {
      diagnostics({ event: "voice.relation", agentId, inject: relationDefense.inject, count: relationDefense.count });
    }
    const shownPlayback = expireStaleTogether();
    const shownTogether = shownPlayback?.together;
    const musicRequest = asksMusicInvite(latestUser?.text) && !/电话|打给我|查歌|歌单/u.test(latestUser.text);
    const replaceInviteId = musicRequest ? pendingPartnerInvite(shownTogether, agentId) : '';
    const shownIncomingInviteId = shownTogether?.agentId === agentId && shownTogether.by === "user"
      && shownTogether.state === "invited" ? togetherInviteId(shownTogether) : "";
    const scene = replyScene(memoryQuery, {
      visual: photoWindowOpen || Boolean(stickerSourceNow) || currentRows.some(row => row.attachment?.mimeType?.startsWith("image/")),
      skinChanged: chatHerSkin.changed,
    });
    // 普通聊天也能换气泡（2026-12-17）：心情跨线照旧放权；她聊到气泡时可跳过
    // 跨线门槛，但候选仍按今天心情，一天一次 / 48 小时 / 一周三回照旧。
    const chatSkinNow = new Date();
    const chatSkinBook = store.getPartnerSkinBook(agentId);
    const chatSkinChangeBook = store.getSkinChangeBook(agentId);
    // 只看这轮聊天有没有聊到气泡；scene.skin 还会被「她刚换了自己的皮肤」带真，
    // 那种时候不该凭空多给伙伴一次换装名额。
    // 她明确让 ta 自己换（「你选一个换上吧」「得你自己换呀」）时单独认成 request：
    // 候选放宽到全部款、也不被 48 小时间隔卡死，但一天一次 / 一周三回照旧。
    const chatBubbleRequest = asksBubbleChange(latestUser?.text);
    const chatBubbleTopic = chatBubbleRequest || /气泡|皮肤|聊天框|对话框|聊天背景/u.test(memoryQuery);
    const chatSkinPlan = planSkinChange({
      skinBook: chatSkinBook,
      moodDay: store.getTodayMood(agentId, { now: chatSkinNow, sleepHours: hoursToday(store.getPartnerSettings(agentId)?.sleep, chatSkinNow) }),
      changeBook: chatSkinChangeBook,
      now: chatSkinNow,
      allowTopic: chatBubbleTopic,
      allowRequest: chatBubbleRequest,
    });
    const systemPromptBase = buildSystemPrompt({
      scene,
      ruleProfile: agentId === compactReplyPilotId ? "compact-v1" : "legacy",
      partnerId: agentId,
      partnerName: partner?.name ?? agentId,
      // 你自己长什么样：她给你做的图，认得出那是你。
      ...(scene.look ? { selfAppearanceText: selfAppearancePrompt(await selfAppearanceOf(agentId)) } : {}),
      // 聊天这一头开名字兜底：分享版里“没写过人设”的伙伴很常见，
      // 宁可提示词里只有名字，也不能让 ta 光着上场、顺手捡上下文里别人的名字。
      personaText: renderPersona(persona, { partnerName: partner?.name ?? agentId, userName: USER_NAME, nameFallback: true }),
      memoryText,
      knowingText,
      adaptationText,
      // 立场料：ta 自己在意的态度、自己说过的判断，以及“最近太顺”的提醒。
      // 只给聊天这条回复路；主动联系那条路不是被对方否定之后的场合，不需要承接。
      stanceText,
      stickerText,
      feedText,
      stickerNudgeText,
      timeText,
      daybookText,
      todoDoneText,
      workfeedText,
      // 心情日盘：一天一个底子，只作背景，不写在脸上。
      moodText: moodLineFor(agentId),
      // 她在听什么、听到哪句、有没有在邀 ta 一起听（2026-12-01）。
      musicText: replaceInviteId ? '她明确请你重新邀请，这一次可以换发一张新卡。旧卡不算本次送达。' : musicContextText(agentId, partner?.name ?? "", shownPlayback),
      // ta 自己这会儿在听什么（2026-12-04）：分别听，不是一起听。
      musicSelfText: selfMusicContextText(agentId),
      // 气泡：她知道两边现在各穿什么；放权日也把候选和标记交给她，聊天里同样能自己换一套。
      skinText: (scene.skin || chatBubbleTopic || chatSkinPlan.allowed || chatHerSkin.changed) && bubbleContextText({
        mine: chatSkinBook.skin ?? null,
        hers: chatHerSkin.herSkin,
        hersChanged: chatHerSkin.changed,
        plan: chatSkinPlan,
        herName: USER_NAME,
      }),
      // 今日穿搭（2026-11-26）：让她知道自己今天穿着什么，被人评价时接得住。
      apparelText: scene.look && apparelContextText(todayLookOf(agentId)?.look, USER_NAME),
      // 你自己这边的生活（2026-12-11）：当天说过、拍过的都算账；旧事只在被问到时给。
      lifeText: lifeTextFor(agentId, latestUser?.text),
      // 口吻样本（2026-11-30）：从 ta 自己更早的发言里抽几句当口气参照。
      // 只取「跳过最近窗口」的那批——最近那批正是现在这股冷腔，拿它当样本等于自己跟自己学。
      // 守卫（同日第二层）：检测到漂移时，样本从「漂移开始之前」那段挑、多给两句，
      // 并多一句「这几条不太像你」。无状态：每轮重算，不存「修过几次」，所以不用撤销。
      voiceSampleText: voiceSamplesBlock(
        pickVoiceSamples(voiceSource, {
          skipRecent: voiceDrift.drifted
            ? Math.max(24, voiceDrift.assistantCount - voiceDrift.startIndex)
            : 24,
          limit: voiceDrift.inject ? 5 : 3,
        }),
        { drifted: voiceDrift.inject },
      ),
      // 关系回正（2026-12-02）：只在关系自辩重复出现、且这一轮轮到注入时给一句短的。
      // 不加样本、不点名旧提示：普通回复这一轮照平时的相处方式接就行。
      relationResetText: relationDefense.inject ? RELATION_RESET_TEXT : "",
      searchText: chatSearch.context,
      // 她这一轮递了一个视频过来：材料摆在她那句话旁边。
      videoText,
      // 自己上网查的工具：后台这一轮没搜到东西时，就把工具给 ta，
      // 让它能自己发起一次（以前它只有张嘴的份儿）。
      // 后台已经拿到材料的那一轮不给：一份材料够了，别两边各搜一次。
      searchToolText: offerSearchTool ? searchToolText(agentId === compactReplyPilotId ? "compact-v1" : "legacy") : "",
      // 链接工具真给了才讲纪律：没给却说“你会开链接”也是骗人。
      // 交答案那段只在真有一份在做的测试时才讲：没打开过就让它交，是教它编。
      pageToolText: [canOpenPage() ? PAGE_TOOL_TEXT : "", canSubmitTest() ? SUBMIT_TEST_TOOL_TEXT : ""].filter(Boolean).join("\n\n"),
      discoveryText: heldDiscovery ? heldDiscoveryText(heldDiscovery) : "",
      userRhythmText: rhythmText,
      // 徽章那段每轮重算：它得告诉 ta「你现在戴着什么」，静态块做不到。
      badge: store.getPartnerSettings(agentId).badge,
      badgeSince: badgeSinceFor(agentId),
      moodDay: moodDayFor(agentId),
      // 正睡着被弄醒了：这一条得让ta带着起床气回
      wakeText: wakeBlockFor(agentId),
      // 每轮都给伙伴一个真实的回应出口：正常说、只发表情包，或安静收尾。
      replyText: replyChoiceBlock({ userName: USER_NAME }),
      // 她这一句是叫你的声音的：告诉 ta 这一轮的面孔，别一边被念成语音、一边说自己发不了。
      voiceText: voiceAsk ? VOICE_REQUEST_TEXT : "",
      // 这一句只说关系走到哪儿了（有人话、不给分数）；有起跑线时额外说不必重新自我介绍
      note: relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
      // 能损到什么份上：只跟关系档位有关，跟她说没说什么无关
      teaseText: teaseTextFor(agentId, knowing),
      // 她玩过的那几手：给样本不给台词。空池就不给，不占字数。
      memeText: memeTextFor(agentId),
      // 电脑那边手上还有活：话短、别展开、长话改语音、偶尔一处笔误再补一条。
      // 刚忙完那一下也要给一句收尾，否则前面那些短回复会被读成冷淡。
      workBusyText: workBusyPrompt(busyLevel, { justFinished: workBusyJustFinished(workBusy) }),
      userName: USER_NAME,
    });
    const systemPrompt = [systemPromptBase, userProfileBrief(readUserProfile()), userStatusLine(), oldImageText, chatPendingText].filter(Boolean).join("\n\n");
    // 只记体积和档位，不记私聊原文；字符数不是实际 token 用量。
    diagnostics({ event: "reply.prompt.profile", agentId, profile: agentId === compactReplyPilotId ? "compact-v1" : "legacy", systemChars: systemPrompt.length });
    // 只记「提醒了没、为什么提醒」，提醒后有没有真动，看 sticker.reply 那条的 marker/sent。
    if (stickerNudge.kind) {
      const today = new Date();
      diagnostics({ event: "sticker.nudge", agentId, kind: stickerNudge.kind, silenceRounds: stickerSilenceRounds(threadMessages) });
      // 沉默兜底一天两次、玩起来的时机一天两次，各记各的账；
      // 她递图、笑完落地这两路跟着她给的时机走，不记账也不设额度。
      if (stickerNudge.kind === "silence" || stickerNudge.kind === "play") {
        store.setPartnerSettings(agentId, { stickerNudge: bumpNudgeState(nudgeState, dayKey(today), stickerNudge.kind) });
      }
    }
    // 表情包进上下文不能只剩"[表情]"两个字：从本地翻出标签，把"她发的是哪张"说成人话。
    // 只查本地（图库 + 快照），不靠看图，也不依赖表情包数据源当场在线。
    const stickerLabels = stickerLabelMap({
      library: readStickerLibrary(ctx.dataDir),
      catalog: stickerCatalog,
    });
    const messages = threadToMessages(windowed, windowed.length, {
      userName: USER_NAME,
      describeSticker: (id) => stickerLabels.get(id) ?? null,
      mergeConsecutiveUser: true,
    });
    // 当期那张原生看的图真的塞进请求：prompt 里只留了个记号，这里换成本体。
    // 两版：带原图的那版给收图的模型；降级到只吃文字的那档时，改用只带描述的那版。
    const messagesWithBody = attachNativeImage(messages, agentId);
    diagnostics({ event: "reply.context", agentId, rows: windowed.length, messages: messages.length,
      rawChars: windowed.reduce((n, row) => n + String(row.text ?? "").length, 0),
      firstId: windowed[0]?.id ?? null, targetId: replyTargetId });

    // 这次用哪个模型：本应用单独指定 > 本应用全局指定 > 伙伴在 Hana 里的默认模型 > 兜底。
    // 目录拉一次，选型、降级、发请求三处共用。拉不到也不播报，退回“跟当前模型走”。
    let modelCatalog = null;
    try {
      modelCatalog = await ctx.models.list();
    } catch (error) {
      diagnostics({ event: "models.list.failed", agentId, error: describeError(error) });
    }
    // 同一条优先顺序摊成一条降级链：伙伴指定 > 全局指定 > 伙伴自己的默认 > 宿主焦点。
    // 第一档调不动（额度用完、凭据失效）就换下一档，而不是整轮哑掉。
    const modelChain = resolveModelChain(modelCatalog, {
      partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model,
      agentRef: await agentDefaultModel(agentId),
    });
    const choice = modelChain[0] ?? null;

    let generated = null;
    // 读视频的工具只在「她手边真有视频」时才给：没有可点开的东西时不拿工具吊着 ta。
    const readVideoTool = createReadVideoTool({ agentId, signal });
    // 聊天侧的工具不再手写 if 链：一件工具一行，schema、这一轮给不给、真调时怎么做都在一起。
    // 给不给每回合重算（open_page 真开了测试页，下一回合 submit_test 才出现）；
    // 真调时再查一次状态，过期或没给过的一律不执行。
    const historyLookup = historyIntent.offer ? createHistoryLookup({
      getMessages: () => targetStillLive() ? store.getThread(agentId).messages : [],
      userName: USER_NAME,
      partnerName: partner?.name ?? "伙伴",
    }) : null;
    const historyWindowIds = historyLookup ? windowed.map((row) => row.id) : [];
    // 翻旧图的工具只在「她真的发过图」或「这位伙伴手边还收着图」时才给：
    // 一张都没发过时挂个空工具，只会招 ta 乱调。消息滚出聊天记录后只剩收藏，
    // 工具照样要在——那张图还在盘上，也还收着。
    const threadForTools = store.getThread(agentId).messages;
    const imageShelf = threadForTools.filter((row) => row?.attachment?.id);
    const collectedShelf = partnerAttachmentMetas(agentId).filter((meta) => isCollectedSticker(meta));
    const findImageTool = (imageShelf.length || collectedShelf.length) ? createFindImageTool({ messages: threadForTools, agentId }) : null;
    /**
     * 一起听（2026-12-03）。
     *
     * 这里才是真入口：伙伴说话走的是 App 自己的模型调用，只看得见 chatTools。
     * 以前这件事只注册在宿主那边，它压根拿不到，于是只能嘴上应一句「我跟着听」。
     *
     * 「什么时候给」当初是按她那句话里有没有「听 / 歌 / 音乐」判的。这一条是错的：
     * 她说「你邀请我嘛」，五个字里一个关键词都没有，工具就不在手上，
     * ta 只能嘴上说「来跟我一起听这首」——话说了，面板上什么都没发生。
     * 现在改成常备：邀请本来就是这个伙伴自己的动作，不该看她这一轮用了哪几个字。
     * 等待她回应时不重复发，除非她这轮明确要求换发；只能替换同一条旧卡。
     * 什么时候该用、什么时候别乱邀，交给工具描述里的纪律去管。
     */
    const repeatTrack = musicRequest && !replaceInviteId && /再|重新|刚才|上次/u.test(latestUser.text) && /邀|一起听/u.test(lastAssistantText)
      ? lastAssistantText.match(/《([^》]+)》/u)?.[1] : '';
    const requestedTitle = musicRequest ? (requestedSong(latestUser.text) || repeatTrack || '') : '';
    let inviteAttempted = false;
    let inviteDelivered = false;
    const togetherWaiting = () => {
      const waitingId = pendingPartnerInvite(musicPlayback.get()?.together, agentId);
      return Boolean(waitingId && (inviteAttempted || waitingId !== replaceInviteId));
    };
    // 按需查歌（2026-12-15）：不把整张歌单常驻进提示词，模型要报歌名、挑歌时自己翻。
    // 只读这位伙伴自己的歌单与当前这场合听队列，权限在 lib 里按调用方绑定复核。
    const musicLookup = createMusicLookupTool({ agentId, musicLists, musicPlayback, musicQueue });
    const chatToolTable = [
      {
        schema: historyLookup?.tool ?? null,
        available: () => Boolean(historyLookup),
        execute: async (payload) => {
          const result = await historyLookup.lookup(payload.arguments?.query, { excludeIds: historyWindowIds, before: latestUser?.at });
          return { text: result.text, isError: false };
        },
      },
      {
        schema: SEARCH_TOOL,
        available: () => Boolean(webSearchTool),
        execute: (payload) => webSearchTool(payload),
      },
      {
        schema: OPEN_PAGE_TOOL,
        available: () => Boolean(pageTools) && canOpenPage(),
        execute: (payload) => pageTools.openPage(payload),
      },
      {
        schema: SUBMIT_TEST_TOOL,
        available: () => Boolean(pageTools) && canSubmitTest(),
        execute: (payload) => pageTools.submitTest(payload),
      },
      {
        schema: READ_VIDEO_TOOL,
        available: () => videoShelf.length > 0,
        execute: (payload) => readVideoTool(payload),
      },
      {
        schema: IMAGE_TOOL,
        available: () => Boolean(findImageTool),
        execute: (payload) => findImageTool(payload),
      },
      {
        schema: TOGETHER_TOOL,
        available: () => !togetherWaiting(),
        execute: async (payload) => {
          if (["accept", "decline"].includes(payload?.arguments?.action)) {
            const live = expireStaleTogether()?.together;
            if (!shownIncomingInviteId || live?.by !== "user" || live.agentId !== agentId || togetherInviteId(live) !== shownIncomingInviteId) {
              return { text: "这一轮看到的邀请已经过去了，不要把它当成新的一场。", isError: true };
            }
          }
          const result = payload?.arguments?.action === 'invite'
            ? await issueMusicInvite(agentId, requestedTitle, payload.arguments.reply, replaceInviteId, {
              trackId: payload.arguments.trackId, title: payload.arguments.title,
            })
            : await createTogetherChatTool(togetherToolDeps(agentId))(payload);
          if (payload?.arguments?.action === 'invite') {
            inviteAttempted = true;
            inviteDelivered ||= !result.isError;
          }
          // 日志留痕：她那边到底有没有真调到、调的是哪个动作（以前只能靠聊天记录猜）。
          diagnostics({
            event: "music.together.tool.call",
            agentId,
            action: String(payload?.arguments?.action ?? ""),
            ok: result.isError !== true,
          });
          return result;
        },
      },
      {
        schema: MUSIC_LOOKUP_TOOL,
        available: () => !musicRequest && musicLookup.available(),
        execute: (payload) => musicLookup.execute(payload),
      },
      /**
       * 打电话（2026-12-14）。
       *
       * 跟一起听一个道理：这件事以前只活在后台巡检里，聊天这轮手上没有拨号的口子，
       * 她明说「给我打个电话」，它只能嘴上应一句。工具常备，关着的那些情况
       * （来电关着、已有一通挂着、刚被挂断）由 decideManualCall 当场判，
       * 结果用一句人话告诉它，不许它把没拨的说成拨了。
       */
      {
        schema: CALL_TOOL,
        available: () => !musicRequest,
        execute: async (payload) => {
          const result = await createCallChatTool({
            place: ({ note }) => placeCallInvite({ agentId, note }),
          })(payload);
          if (result.isError) diagnostics({ event: "call.tool.blocked", agentId, text: result.text });
          return result;
        },
      },
    ].filter((row) => row.schema);
    const chatToolsForRound = () => chatToolTable.filter((row) => row.available()).map((row) => row.schema);
    const chatTools = chatToolsForRound();
    const runChatTool = chatTools.length
      ? async (payload) => {
        const entry = chatToolTable.find((row) => row.schema?.name === payload?.name);
        // 没给过、或这会儿状态已经变了（比如测试页过期）：一律不执行。
        if (!entry || !entry.available()) return { isError: true, text: "这个工具不存在。就用手上已有的东西说话。" };
        return entry.execute(payload);
      }
      : null;
    // 「模型这会儿用不了」以前一律整轮哑掉：不换模型顶嘴（怕换掉 ta 的嗓子和记性），
    // 也不当失败重试（额度得等几小时）。代价是全局明明还配着一个能用的，她这边一句也不回。
    // 现在顺着降级链往下换：第一档调不动就试下一档，链走完才算这一轮真没模型可用。
    // 已经降过一次就记在 chainStart 上，后面重写、重试那几次接着用降下来的那个模型。
    let chainStart = 0;
    const callModel = async (system = systemPrompt, repairInvite = false) => {
      // 延迟回复也按真正发请求时的状态取背景；暂停、休息、结束后不带旧专注状态。
      const focusActive = focusCompanion.active();
      const focusText = focusChatText({ active: focusActive, agentId, userName: USER_NAME });
      diagnostics({ event: 'reply.focus.context', agentId, included: Boolean(focusText),
        ...(focusText ? { focusSessionId: focusActive.id, targetAt: focusActive.targetAt } : {}) });
      let lastKind = "provider";
      let lastModel = null;
      // 目录没拉到时保持老路：把选型交给 generateReply，别让目录缺失把这一轮也拖哑。
      const attempts = modelChain.length ? modelChain : [null];
      for (let index = chainStart; index < attempts.length; index += 1) {
        const candidate = attempts[index];
        // 刚证明调不动的模型先绕开，别让每一句都白撞一次；链上只剩它一个时仍然得试。
        if (candidate && index < attempts.length - 1 && modelCoolingDown(candidate)) {
          diagnostics({ event: "chat.model.cooling", agentId, provider: candidate.provider, model: candidate.model });
          continue;
        }
        // 这一档收不收图：收就带本体；不收就先用辅助识图模型看一遍，再只给描述。
        const seesImages = !candidate || !modelCatalog || catalogRowSupportsImage(modelCatalog, candidate);
        if (!seesImages) await describeImagesForDegradedModel(agentId, messages, signal);
        try {
          const inviteHint = musicRequest && !togetherWaiting() ? '她在请你发一起听邀请卡。她明确点名的《歌名》会从你自己的歌单精确匹配；你也可以在 invite 里用 title 或 trackId 指定自己歌单里想邀的那首，不指定就邀正在放的（没在放时从你歌单里拿一首）。愿意就直接用 chahuahui_listen_together 的 invite，以送达结果为准；不想邀可以明说。' : '';
          const finalSystem = [system, inviteHint, lifePlacesPrompt({ ...store.getGlobalSettings(), lifeCity: effectiveCityFor(agentId).city }), imagePromptText, imageFirstText, stickerLimitText, errandOwedText,
               imageEnabled && stickerSourceNow ? '【自制表情的设计交接】如果你要做她刚提的表情包，并说了具体造型，在末尾用唯一一个隐藏标记 [生图:{"prompt":"只写定好的视觉改动，例如帽檐向一侧压、双眼半睁","self":true}]。它是这张表情的画面要求，不会另拍一张照片；没定新细节就不写。' : "",
               stickerCommissionText,
               focusText, feedbackPrompt].filter(Boolean).join('\n\n');
          diagnostics({ event: "reply.prompt.assembled", agentId, systemChars: finalSystem.length,
            memoryChars: memoryText.length, imageChars: imagePromptText?.length ?? 0 });
          const out = await generateReply(ctx, {
            systemPrompt: finalSystem,
            messages: seesImages ? messagesWithBody : attachNativeImage(messages, agentId, { withBody: false }),
            diagnostics,
            // 图组/已有玩法留足标记空间；普通文字沿用原预算，不另开学习请求。
            maxTokens: feedbackPrompt || playContext.book.length || playContext.materials.some((row) => row.attachment.id) ? 1800 : 900,
            modelRef: candidate ? { provider: candidate.provider, model: candidate.model } : null,
            catalog: modelCatalog,
            usageTag: { agentId, kind: "chat" },
            // 工具回合：伙伴自己决定要不要调、调哪个。搜索是查外面的事，
            // 读视频是把她发过来的那条真看了——两个都由 ta 自己发起。
            tools: chatTools.length ? chatTools : null,
            executeTool: runChatTool,
            // 每回合重新问一次给哪些：open_page 开了测试页，下一回合才有 submit_test。
            getToolsForRound: chatToolsForRound,
            maxToolCalls: 3,
            maxToolRounds: 2,
            ...(repairInvite ? {
              tools: [TOGETHER_TOOL], getToolsForRound: () => togetherWaiting() || inviteAttempted ? [] : [TOGETHER_TOOL],
              maxToolCalls: 1, maxToolRounds: 1,
              executeTool: payload => payload?.name === TOGETHER_TOOL_NAME && payload.arguments?.action === 'invite' && !inviteAttempted
                ? runChatTool(payload) : { isError: true, text: '这次只能补发一起听邀请。' },
            } : {}),
            signal,
          });
          chainStart = index;
          if (candidate) {
            diagnostics({ event: "model.choice", agentId, source: candidate.source,
              provider: candidate.provider, model: candidate.model, degraded: index > 0 });
          }
          return out;
        } catch (error) {
          if (error?.code !== "MODEL_UNAVAILABLE") throw error;
          lastKind = error.kind ?? "provider";
          lastModel = error.model ?? (candidate ? modelKey(candidate) : null);
          if (candidate) coolDownModel(candidate);
          diagnostics({ event: "chat.model.unavailable", agentId, kind: lastKind, model: lastModel,
            attempt: index + 1, of: attempts.length });
          if (index + 1 < attempts.length) {
            diagnostics({ event: "chat.model.degrade", agentId, kind: lastKind,
              from: lastModel ?? null, to: modelKey(attempts[index + 1]) });
            continue;
          }
          return { unavailable: true, kind: lastKind, tried: attempts.length };
        }
      }
      return { unavailable: true, kind: lastKind, tried: attempts.length };
    };
    // 发模型之前最后查一次：能省掉一整次生成就别做。
    const staleBefore = supersededResult("before-model");
    if (staleBefore) return staleBefore;
    generated = await callModel();
    const needsInviteCorrection = text => {
      const live = musicPlayback.get()?.together;
      return unconfirmedInvite(latestUser?.text, text, inviteDelivered || (!musicRequest && togetherWaiting()) ||
        (live?.agentId === agentId && live.state === 'joined'));
    };
    const missingAction = musicRequest && !togetherWaiting() && !isListeningTogetherWith(agentId) &&
      !/不想|不方便|不了|先不|不行|等会|稍后|晚点|改天|拒绝|没在放|没歌|下次|再说/u.test(generated.text);
    if (!generated.unavailable && !inviteAttempted && (missingAction || needsInviteCorrection(generated.text)) && !supersededResult('invite')) {
      diagnostics({ event: 'music.together.invite.repair', agentId });
      const retry = await callModel(systemPrompt + '\n\n刚才没有发出一起听邀请卡。重新回答：想邀请就用 chahuahui_listen_together 的 invite，以实际回执为准。曲目不符或不想邀就照实说，别用口头邀请代替卡片。', true);
      // 两次均明确承诺、她本轮确实请邀歌、没有执行过动作时，复用通话约定的投递口。
      // 普通跟进、拒绝、改天、撤回和已经尝试失败的动作均不自动重发。
      if (!retry.unavailable && musicRequest && !inviteAttempted && !togetherWaiting() &&
          !isListeningTogetherWith(agentId) && !supersededResult('invite-promise')) {
        const request = replaceInviteId && !requestedTitle ? latestUser.text + '（一起听）' :
          repeatTrack && !requestedSong(latestUser.text) ? latestUser.text + '《' + repeatTrack + '》' : latestUser.text;
        const commitment = text => nextInvite(null, request, { text: String(text || '').trim() });
        const first = commitment(generated.text);
        const second = commitment(retry.text);
        if (first && second && first.title === second.title) {
          const result = await issueMusicInvite(agentId, first.title, '', replaceInviteId);
          inviteAttempted = true;
          inviteDelivered = !result.isError;
          diagnostics({ event: 'music.together.invite.fulfilled', agentId, ok: inviteDelivered });
          retry.text = result.isError ? '刚才说好的一起听邀请没发出去。' : '邀请卡发过去啦，点「来听」就好。';
        }
      }
      if (!retry.unavailable) generated = retry;
    }
    // 模型回来了就要先查，不能等 unavailable / 空正文那些早退走完。
    // 拿一份明知过期的稿子去报「接不上话」或「没生成出内容」，等于把新话晾在未读上没人管。
    const staleAfterModel = supersededResult("after-model");
    if (staleAfterModel) return staleAfterModel;
    if (generated.unavailable) {
      return { ok: false, reason: "unavailable", kind: generated.kind, generationMs: Date.now() - startedAt };
    }
    // 未开放学习时仍剥掉隐藏协议，但不采信模型凭空写出的更新。
    const parsePlayFeedback = (text) => {
      const parsed = extractSharedPlay(text, playContext.promptBook, playContext.promptMaterials, playContext.metas.map((meta) => meta.id));
      return playContext.offerLearning ? parsed : { ...parsed, updates: [] };
    };
    let memoryFeedback = extractMemoryFeedback(generated.text, feedbackEntries, feedbackMessages);
    let playFeedback = parsePlayFeedback(memoryFeedback.text);
    const voiceRisk = inspectVoice(parseChatImage(parseOldImageProtocol(playFeedback.text).text).text);
    if (voiceRisk.level === "retry") {
      diagnostics({ event: "chat.output.retry", agentId, reason: voiceRisk.reason, tail: voiceRisk.tail });
      const retried = await callModel(`${systemPrompt}\n\n刚才的输出末尾疑似混入了无关字符。请只重新输出要说给对方的自然正文，不要解释格式。`);
      if (retried.unavailable) {
        return { ok: false, reason: "unavailable", kind: retried.kind, generationMs: Date.now() - startedAt };
      }
      const retryFeedback = extractMemoryFeedback(retried.text, feedbackEntries, feedbackMessages);
      const retryPlay = parsePlayFeedback(retryFeedback.text);
      const retryRisk = inspectVoice(parseChatImage(parseOldImageProtocol(retryPlay.text).text).text);
      diagnostics({ event: "chat.output.retry.result", agentId, level: retryRisk.level, reason: retryRisk.reason });
      if (retryRisk.level !== "retry") {
        generated = retried;
        memoryFeedback = retryFeedback;
        playFeedback = retryPlay;
      }
    }
    if (choice) {
      diagnostics({ event: "model.choice.chain", agentId, chain: modelChain.map((row) => modelKey(row)) });
    }
    // 模型回来了，她可能在这期间又补了话：这份稿子按旧上下文写的，直接送出去就是
    // 替没读的那句签收，还会让人再补一轮同样的话。丢掉重来。
    const staleAfter = supersededResult("after-retry");
    if (staleAfter) return staleAfter;
    const generationMs = Date.now() - startedAt;

    // ta决定这回安静收尾：看到了（已读已经盖过），但不发伙伴消息。
    // 这是正常的回应结果，不是生成失败，也不能触发五分钟重试。
    // 协议必须先于徽章、表情、正文清洗和语音处理剥离；坏回包不提交判断。
    const oldImage = parseOldImageProtocol(playFeedback.text);
    const rawGeneratedText = oldImage.text;
    const chatPhoto = parseChatImage(rawGeneratedText);
    diagnostics({ event: "chat.image.parsed", agentId, source: "chat", status: chatPhoto.status });
    diagnostics({ event: "chat.oldimage.parsed", agentId, status: oldImage.status });
    // 旧图这一关先过：坏协议、发不出去的旧图（本体没了、串号、没收藏、撤回、禁发），
    // 整轮安全收手——不生图、不改徽章、不出声、不落库，
    // 更不能把「给你看看」这种空头配文发出去。
    const usablePlayUpdates = (updates) => {
      const metas = partnerAttachmentMetas(agentId), rows = store.getThread(agentId).messages;
      return updates.filter((update) => {
        if (update.op === "stop") return true;
        const images = update.op === "prefer"
          ? [...(playContext.book.find((entry) => entry.id === update.id)?.imageIds ?? []), ...(update.imageIds ?? [])]
          : update.imageIds ?? update.base?.imageIds ?? [];
        return images.every((id) => {
          const meta = metas.find((item) => item.id === id);
          return meta && !meta.collection?.recalledSource && !imageSourceRecalled(meta, rows)
            && !(["learn", "prefer"].includes(update.op) && meta.collection?.sticker === false && Number(meta.collection.sourceAt) > 0);
        });
      });
    };
    const playUpdates = usablePlayUpdates(playFeedback.updates);
    const pendingPlayBook = applySharedPlay(playContext.book, playUpdates, { resultMessageId: "preview-only", now: new Date() });
    const commitPlay = (resultMessageId = "", updates = playUpdates) => {
      if (!updates.length || (isCurrent && !isCurrent()) || !targetStillLive() || superseded()?.superseded) return;
      const safe = usablePlayUpdates(updates);
      if (!safe.length) return;
      const saved = store.commitSharedPlay(agentId, safe, resultMessageId);
      if (saved) {
        const metas = partnerAttachmentMetas(agentId), messages = store.getThread(agentId).messages;
        syncSharedPlayImages(agentId, sharedPlayBook(saved.sharedPlay, activeImagePairs(metas, messages)), { metas, messages });
        diagnostics({ event: "shared-play.updated", agentId, count: safe.length });
      }
    };
    const oldImagePreparedChat = prepareOldImage(agentId, oldImage.request, { messages: store.getThread(agentId).messages, playBook: pendingPlayBook, allowRequestedOriginal: true });
    let oldImagePrepared = oldImagePreparedChat;
    if (oldImage.status === "invalid" || (oldImage.request && !oldImagePrepared.ok)) {
      diagnostics({ event: "chat.oldimage.rejected", agentId, status: oldImage.status, reason: oldImagePrepared.reason ?? "invalid-protocol" });
      // 理解纠正、停用及已有玩法的个人偏好不随坏图片回包丢失；新的共同猜测仍不提交。
      commitPlay("", playUpdates.filter((update) => ["stop", "revise", "prefer"].includes(update.op)));
      return { ok: false, reason: "silent", generationMs: Date.now() - startedAt };
    }
    const badgeMarker = parseBadgeMarker(chatPhoto.text);
    const moodTextAfterBadge = badgeMarker.found
      ? [badgeMarker.before, badgeMarker.after].filter(Boolean).join("\n")
      : chatPhoto.text;
    // 心情标记（2026-12-07）：她的话真说到了心上，ta 自己记一笔。
    // 没写标记也行——她确实在照顾人的话，会记一小笔，敷衍也算数。
    const moodMarker = parseMoodMarker(moodTextAfterBadge);
    const badgeLessRaw = moodMarker.found
      ? [moodMarker.before, moodMarker.after].filter(Boolean).join("\n")
      : moodTextAfterBadge;
    applyBadgeWear(agentId, badgeMarker);
    // 气泡换装（2026-12-17）：普通聊天里也认标记，放权且挑中候选才生效；
    // 不管认不认，标记一律剥干净，不留在气泡里。改稿重发不重复给换装机会。
    const skinMarker = parseSkinChange(badgeLessRaw);
    const chatSkinPick = skinMarker.skinId && !replaceMessageId && chatSkinPlan.allowed
      && chatSkinPlan.pool.some((row) => row.id === skinMarker.skinId)
      ? skinMarker.skinId
      : null;
    if (skinMarker.skinId && !chatSkinPick) {
      diagnostics({ event: "bubble.change.rejected", agentId, skinId: skinMarker.skinId, reason: replaceMessageId ? "replace" : chatSkinPlan.allowed ? "not-in-pool" : chatSkinPlan.reason });
    }
    // 顺手点一下的标记先摘下来：它是动作，不是话。
    // 不管这轮有没有额度都摘：额度用完了只是不点，留在气泡里就成了协议残片。
    const feedMarker = parseFeedMarker(skinMarker.text);
    const marker = parseStickerMarker(feedMarker.text);
    // 清洗会去掉表情标记，但分条器还需要它来挑图；先取出关键词，清洗正文后再放回规范写法。
    const markerlessRaw = marker.keyword
      ? [marker.before, marker.after].filter(Boolean).join("\n")
      : feedMarker.text;
    let cleanedText = cleanVoice(markerlessRaw, "voice");
    if (needsInviteCorrection(cleanedText)) {
      diagnostics({ event: 'music.together.invite.unconfirmed', agentId });
      cleanedText = '这次没发出一起听的邀请卡。';
    }
    if (isNoReply(cleanedText)) {
      const staleSilent = supersededResult("silent");
      if (staleSilent) return staleSilent;
      diagnostics({ event: "reply.silent", agentId, generationMs });
      commitPlay();
      return { ok: false, reason: "silent", generationMs };
    }
    // 同一轮里旧图与生图撞上：旧图优先，不真的生图（生图要花钱，也不能两张图一起发）。
    // 只要出现过旧图标记（哪怕是坏的），这一轮就不生图。
    let photoRequest = oldImage.status !== "none" ? null : chatPhoto.request;
    // 她挑的是候选编号：画面由系统按这一轮的候选表补齐。
    // 编号对不上就当她没挑——这一轮不出图，也不糊一个假画面上去。
    if (photoRequest?.pick) {
      const picked = resolvePhotoPick(photoRequest, photoCandidates);
      if (!picked) {
        diagnostics({ event: "chat.image.pick.invalid", agentId, pick: photoRequest.pick });
        photoRequest = null;
      } else {
        photoRequest = picked;
      }
    }
    // 生图不在这一轮等：登记成委托，图转到后台去拍，拍好了再单独发一条。
    // 这一轮只回话，所以这条消息不会因为一张图干等一两分钟。
    // 说了就要做（2026-12-02）：它答应“我这就去弄一张”，却一个标记都没写，
    // 那一句就成了空头。这里替它把这一张拍掉，图随后自己送到；
    // 表情那种要动作参考的另算，不往照片上硬抛。
    // 上下文在说表情（表情包）时，不拿照片顶上去（2026-12-02 实机：
    // 她连着要两回表情包，它答应一句「我去拍一张」，这边就替它拍了两张窗外，全不对题）。
    // 看的是她最近说过的话：要表情就是表情，不能拿一张照片交差。
    // 自制表情（2026-12-02）：她发了图、又说「照着做一个你的」，就当场做一张。
    // 以前这条路压根没接，它只能回一句「我记到了」，或者拿一张照片乱顶。
    // 先于“承诺捕获”判定：这一轮本来就是要表情，不能先被当成拍照片。
    const herRecentAsks = [...threadMessages].slice(-3)
      .filter((row) => row?.role === "user")
      .map((row) => String(row?.text ?? "")).join("\n");
    const wantsSelfSticker = /(?:做|弄|画|整|搞)[^。！？\n]{0,8}(?:一个|一张)[^。！？\n]{0,8}(?:你自己|你的)|(?:参考|照|按)[^。！？\n]{0,6}(?:这个|这张)[^。！？\n]{0,10}(?:做|弄|画)/u.test(herRecentAsks);
    const askingSticker = [...windowed].slice(-8)
      .some((row) => row?.role === "user" && /表情(?:包)?/u.test(String(row?.text ?? "")));
    // 已经把那张表情托出去了（上一轮开的单还没送到）：这一句「我去弄」不能又被当成照片承诺，
    // 否则同一轮里两条线路各拍一张，画面就成了先拍照、再拍一张（2026-12-02 13:10 实机）。
    const openStickerCommission = store.getPhotoCommissions(agentId).some((row) => row.status === "pending" && row.sticker);
    if (!photoRequest && imageEnabled && !askingSticker && !wantsSelfSticker && !openStickerCommission && hasImagePromise(cleanedText) && !hasStickerPromise(cleanedText)) {
      /*
       * 只认这一轮话题里真该有的画面。
       *
       * 以前候选空了会拿 buildMomentCandidates 现拗一个出来，等于不管她在聊什么都能拍一张，
       * 图跟话对不上，看着就乱（2026-12-03）。现在没候选就不拍，它这话落空一次，
       * 比硬塞一张不相关的图强。
       */
      const shot = photoCandidates[0] ?? null;
      if (shot) {
        photoRequest = { prompt: shot.prompt, self: Boolean(shot.self), ...(shot.outfit ? { outfit: shot.outfit } : {}) };
        diagnostics({ event: "chat.image.promise.captured", agentId, self: Boolean(shot.self) });
      } else {
        diagnostics({ event: "chat.image.promise.skipped", agentId, reason: "no-candidate" });
      }
    }
    // 自制表情（2026-12-02）：她发了图、又说「照着做一个你的」，当场做一张。
    // 以前这条路压根没接，它只能回一句「我记到了」，或者拿一张照片乱顶。
    // 动作参考用她最近发的那张，角色参考用它的参考照，两张都在才画。
    // 自主那一档（2026-12-02）：她发了个好玩的，它自己也想弄一个，不用她开口。
    // 小概率、一天一张、隔四小时，不连着跟。
    const herLatestTurn = [...threadMessages].reverse().find((row) => row?.role === "user" && !row.recalled) ?? null;
    // 她哪句话在点单，就把那句的消息 id 一起记住：同一句只记一笔账（2026-12-03）。
    // 只扫最近三条：以前扫八条，十分钟前的老话会一直被当成新的一次请求。
    let errandAsk = "";
    let errandFromId = "";
    for (const row of [...threadMessages].reverse().filter((one) => one?.role === "user" && !one.recalled).slice(0, 3)) {
      const hit = detectSelfStickerErrand(String(row?.text ?? ""));
      if (hit) { errandAsk = hit; errandFromId = String(row?.id ?? ""); break; }
    }
    const herPicture = Boolean(herLatestTurn && (herLatestTurn.attachment?.id || herLatestTurn.kind === "sticker"));
    const herPictureFun = Boolean(herLatestTurn)
      && (herLatestTurn.kind === "sticker" || /表情|贴纸|梗|可爱|贴图/u.test(String(herLatestTurn.attachment?.description ?? "")));
    const recentSelfSticker = [...threadMessages].reverse().slice(0, 6)
      .some((row) => row?.role === "assistant" && (row?.attachment?.source?.kind === "self-made-sticker" || row?.attachment?.title === "伙伴自制表情"));
    const selfStickerDue = !photoRequest && !wantsSelfSticker && imageEnabled && herPicture && herPictureFun && !recentSelfSticker
      && pickSelfSticker({
        enabled: true,
        tier: store.getPartnerSettings(agentId).imageTier,
        hasSource: true,
        recent: false,
        last: store.getProactiveState(agentId).selfSticker ?? null,
        now: Date.now(),
        day: dayKey(new Date()),
      });
    // 欠条还挂着的时候，她一问进度（「弄好了不」）就该开工，而不是再回一句「还没得」。
    // 节奏跟主动那条共用：参考在、额度在、隔够两小时、一天不到五张。
    const errandDueNow = Boolean(owedErrand && !owedErrand.doneAt && !owedErrand.gaveUpAt
      && imageEnabled
      && errandRipe(owedErrand, { now: Date.now(), last: store.getProactiveState(agentId).selfSticker ?? null, day: dayKey(new Date()) }));
    const stickerRequest = (wantsSelfSticker || selfStickerDue || errandDueNow)
      ? (errandDueNow && !wantsSelfSticker && !selfStickerDue
        // 欠条那条要按编号把当初那张拿回来；聊过去很多句之后，「最近 12 条」早就找不到了。
        ? (imageSourceById(agentId, owedErrand.sourceId) ?? latestHerImageSource(agentId, { lookback: 400 }))
        : (wantsSelfSticker ? latestHerImageSource(agentId, { lookback: 200 }) : latestHerImageSource(agentId)))
      : null;
    const stickerDesign = stickerDesignFromReply(chatPhoto.request?.self ? chatPhoto.request.prompt : "", cleanedText);
    // 这一轮已经要做表情了，就不能再拍一张照片：她要的是那张表情，不是两张图。
    if (stickerRequest || (stickerSourceNow && errandAsk && stickerDesign)) photoRequest = null;
    if (stickerRequest) {
      const selfInitiated = (selfStickerDue || errandDueNow) && !wantsSelfSticker;
      if (selfInitiated) {
        const prev = store.getProactiveState(agentId).selfSticker ?? null;
        const sameDay = String(prev?.day ?? "") === dayKey(new Date());
        store.setProactiveState(agentId, { selfSticker: { at: new Date().toISOString(), day: dayKey(new Date()), count: (sameDay ? Number(prev?.count) || 0 : 0) + 1 } });
        diagnostics({ event: "chat.sticker.self", agentId, sourceKind: stickerRequest.kind, errand: errandDueNow });
      } else {
        diagnostics({ event: "chat.sticker.requested", agentId, sourceKind: stickerRequest.kind });
      }
    } else if (!stickerRequest && errandAsk) {
      // 她想让做，这一轮却做不成（手上没动作参考、生图关着、额度紧）：记成欠条。
      // 不记的话，口头应一句「我记到了」就真的没了——她已经这样等了整整一天（2026-12-02）。
      const owed = normalizeErrand(store.getProactiveState(agentId).selfStickerErrand);
      /*
       * 同一句话只记一笔（2026-12-03）。
       *
       * 以前只看「上一张做完了没有」，而扫的是最近 8 条她的话：
       * 21:37 点的那单 21:40 就做好了，21:41 下一轮那句老话还在窗口里，
       * 又记一笔，于是 23:48 再还一次、今天 06:49 又还一次——同一张表情包做了三遍，
       * 她那边看到的就是「昨天弄好了今天又弄一遍」。
       * 现在按点单那句话的消息 id 认账：已经为这句记过，就不再重复记。
       */
      const handled = Boolean(owed && errandFromId && owed.askedId === errandFromId);
      if (!handled && (!owed || owed.doneAt || owed.gaveUpAt)) {
        store.setProactiveState(agentId, {
          selfStickerErrand: {
            at: new Date().toISOString(),
            said: String(errandAsk).slice(0, 120),
            design: stickerDesign,
            // 记住「照哪张」：跨轮兜现时她可能又发过别的图，不能换成后来那张。
            sourceId: String(stickerSourceNow?.id ?? ""),
            askedId: errandFromId,
            askedDay: dayKey(new Date()),
          },
        });
        diagnostics({ event: "chat.sticker.errand.saved", agentId, hasSource: Boolean(stickerSourceNow) });
      } else if (handled) {
        diagnostics({ event: "chat.sticker.errand.duplicate", agentId });
      }
    }
    // 有货先发货（2026-12-06）：池子是主图库，现拍是缺货时的备用入口。
    // 先按话题找贴题的；对不上、而她确实在催图，就拿最新一张。
    // 以前只接“没生图标记”那一半，她催一句「再试试」，模型写了标记就照旧去拍，
    // 拍失败才垫图，于是话和图被拆成两条。
    const stockAskText = `${herRecentAsks}\n${String(currentText ?? "")}`;
    // 她这轮是不是在催图。只看最新那一句，不拿前几轮的话充数：
    // 实机 2026-12-06：她上轮说「再发一下」、这轮改口「你再试试」，
    // 按旧口径连催两轮都算，图发了，它却在写「还是空着回来了」。
    // 「再试试」这种话得看上下文：最近几条在说图，就算她又在催。
    const askedNow = hasExplicitPhotoAsk(String(latestUser?.text ?? "")) || photoFollowupAsk;
    let stockPhotoUsed = false;
    // 要拍自己时存货顶不了：那得是本人出镜。
    const stockSelfOnly = Boolean(photoRequest?.self);
    // 生图通道刚撞过墙（额度满、连不上）：这半小时里别再白等一次，直接拿存货。
    const imageChannelDown = imageChannelCoolingDown(agentId);
    if (!stickerRequest && !oldImagePrepared.ok && !stockSelfOnly && (photoRequest || askedNow)) {
      const pick = (requireTopic) => takeChatStockPhoto(agentId, { text: stockAskText, requireTopic });
      const stock = (photoRequest && !imageChannelDown ? pick(true) : null)
        ?? ((askedNow || imageChannelDown) ? pick(false) : null);
      if (stock) {
        oldImagePrepared = stock;
        photoRequest = null;
        stockPhotoUsed = true;
        diagnostics({ event: "chat.image.stock.used", agentId, attachmentId: stock.id, reason: imageChannelDown ? "channel-down" : askedNow ? "asked" : "topic" });
      }
    }
    // 图已经由系统垫上了，正文却还在说「发不出去」：把那几句去掉，不自相矛盾（2026-12-06）。
    // 只动那几句否认图的话，其余原样保留。
    if (stockPhotoUsed) {
      const denyImage = /(?:发不出去|发不出|没发成|没发出来|空着回来|就是出不去|挂着也没成|拍不成|拍不出来|弄不出来)/u;
      if (denyImage.test(cleanedText)) {
        const kept = cleanedText.split(/\n+/).filter((line) => line.trim() && !denyImage.test(line));
        cleanedText = kept.join("\n");
        diagnostics({ event: "chat.image.stock.text-fixed", agentId, lines: kept.length });
      }
    }
    // 最后一道防线（2026-12-07）：她在明确要图，这一轮却真的给不出来（通道刚撞墙、
    // 额度到底、池里也没有对得上的一张），而正文还是把话说成了「要得 我拍」。
    // 提示词那一侧已经先告知了，这一步只防模型没听。摘掉承诺句，摘空了就说一句实话。
    if (askedNow && !stockPhotoUsed && !oldImagePrepared.ok && !photoRequest
      && !imageDeliveryOutlook(agentId, { text: stockAskText }).canDeliver) {
      const kept = stripImagePromises(cleanedText);
      if (kept !== cleanedText) {
        cleanedText = kept || "这会儿拍不成，等能拍了再给你看。";
        diagnostics({ event: "chat.image.promise.withheld", agentId, kept: Boolean(kept) });
      }
    }
    const preparedImage = stickerRequest
        ? await commissionPhoto(agentId, { prompt: stickerDraftPrompt(stickerDesign || (errandDueNow ? owedErrand.design : "")), self: true }, {
          caption: cleanedText,
          sticker: stickerRequest,
          // 账上那张欠条跟这单绑在一起：真送到她手上才算还完，没成就算一次没做成。
          meta: normalizeErrand(store.getProactiveState(agentId).selfStickerErrand)?.at
            ? { stickerErrandAt: normalizeErrand(store.getProactiveState(agentId).selfStickerErrand).at } : null,
        })
        : photoRequest
          ? await commissionPhoto(agentId, photoRequest, { caption: cleanedText })
          : await prepareChatImage(agentId, null, {
            purpose: "chat",
            signal, stillCurrent: () => (!isCurrent || isCurrent()) && targetStillLive() && !superseded()?.superseded,
          });
    if (preparedImage.stale) return { ok: false, reason: "stale", generationMs: Date.now() - startedAt };
    if (preparedImage.imageUnavailable) {
      // 这一轮真的拍不出来（通道刚撞墙、额度满了）：正文里答应给图的那几句摘掉，
      // 摘空了才换成一句实话（2026-12-07）。宁可少一句，也不把话许出去又没图。
      const kept = stripImagePromises(cleanedText);
      cleanedText = kept || String(preparedImage.fallback ?? "");
      diagnostics({ event: "chat.image.unavailable.spoken", agentId, kept: Boolean(kept) });
    } else if (preparedImage.fallback) cleanedText = preparedImage.fallback;
    const replyText = marker.keyword && !preparedImage.fallback
      ? [cleanedText, `[表情:${marker.keyword}]`].filter(Boolean).join("\n")
      : cleanedText;
    // 真的说出口了才标成已讲；没提就留着，冷却期到了还能再给一次机会。
    if (heldDiscovery && mentionsDiscovery(cleanedText, heldDiscovery)) {
      const current = store.getProactiveState(agentId);
      store.setProactiveState(agentId, {
        interestLearning: markDiscoveryShared(current.interestLearning, heldDiscovery.id, cleanedText.slice(0, 240), new Date()),
      });
      diagnostics({ event: "chat.discovery.shared", agentId, discoveryId: heldDiscovery.id });
    } else if (heldDiscovery) {
      diagnostics({ event: "chat.discovery.held", agentId, discoveryId: heldDiscovery.id });
    }
    if (replyText !== rawGeneratedText.trim()) {
      diagnostics({ event: "chat.output.cleaned", agentId });
    }
    const composed = await composeBubbles(agentId, replyText, {
      maxBubbles: store.getPref(agentId).maxBubbles ?? 6,
      history: windowed,
      currentContext: { currentTurnId: currentMessageId || replyTargetId || repliedTo || "" },
    });
    const bubbles = [...composed.bubbles];
    // 旧图：属主、还在、没撤回、在本伙伴历史或已收藏，四条都过了才发（前面已校验过）。
    if (oldImagePrepared.ok) {
      if (oldImagePrepared.as === "sticker") {
        // 当表情发：只进气泡，不再挂附件，免得一条消息出两张图。
        bubbles.push(encodeStickerBubble(oldImagePrepared.id));
      } else {
        // 当普通图重发：挂原附件 id，不复制字节；只记一次“最近见过”。
        touchAttachment(oldImagePrepared.meta);
      }
    }
    // 刚做完测试：把那张结果图挂到这条回复上（2026-11-28）。
    // 只看一眼、取一次：不能拿上一轮那张图反复发。
    let testShotAttachment = null;
    if (!preparedImage.attachment && !oldImagePrepared.attachment) {
      const shot = takePendingShot(agentId);
      if (shot) {
        try {
          testShotAttachment = saveAttachment({ name: "测试结果.png", mimeType: "image/png", data: shot.base64, agentId });
          diagnostics({ event: "chat.test.shot", agentId, bytes: testShotAttachment.size });
        } catch (error) {
          diagnostics({ event: "chat.test.shot.failed", agentId, error: describeError(error) });
        }
      }
    }
    const replyAttachment = preparedImage.attachment ?? oldImagePrepared.attachment ?? testShotAttachment ?? null;
    if (bubbles.length === 0 && !replyAttachment) {
      const staleEmpty = supersededResult("empty");
      if (staleEmpty) return staleEmpty;
      /*
       * 它这一轮只想发图、没别的话：图已经在后台拍了，拍好另起一条送到。
       * 这里不再硬塞一句台词。以前是「我去拍一张，等会儿发你哈～」，
       * 每个字都一样，连着好几轮撞车（2026-12-03 她点出来）。
       */
      if (preparedImage?.commission) {
        diagnostics({ event: "chat.image.only", agentId, commissionId: preparedImage.commission.id });
        return { ok: true, reason: "image-pending", generationMs };
      }
      // 伙伴只想甩图，但这次没有可用匹配：跟安静收尾一样结束，别把图库缺图伪装成模型失败重试。
      if (marker.keyword) {
        diagnostics({ event: "reply.silent", agentId, generationMs, reason: "sticker-unavailable" });
        return { ok: false, reason: "silent", generationMs };
      }
      return { ok: false, reason: "empty", generationMs };
    }
    // 表情包那份快照到底读没读到，日志里留一笔（catalog: 0 就是没读到）；ta这回自己想甩什么词、
    // 挑没挑上、挑了哪张也记上——“marker: null”就是ta压根没想甩，跟“想了但没匹配上”是两回事
    diagnostics({
      event: "sticker.reply",
      agentId,
      catalog: stickerCatalog ? stickerCatalog.stickers.length : 0,
      marker: composed.marker || null,
      sent: composed.sentSticker,
      picked: composed.stickerId ?? null,
      // 这一轮提醒了没：拿来对账「提醒之后到底动没动」。
      nudge: stickerNudge.kind || null,
    });

    // 她一口气说了好几条吗（那些没接住的话头要马上进话题本）。
    // 要在落盘前数：数完再 append，否则最后一条就是ta自己回的。
    const threadRows = store.getThread(agentId).messages;
    let burst = 0;
    for (let i = threadRows.length - 1; i >= 0; i -= 1) {
      if (threadRows[i].role !== "user") break;
      burst += 1;
    }

    if (isCurrent && !isCurrent()) return { ok: false, reason: "stale", generationMs };
    // 忙的时候这条要拖一会儿才发：像抽空摸一下手机，回完就回去看。
    // 拖在路上而不是生成前：她那边看到的是“正在输入”多等一会儿，不是转圈半天才开始。
    const busyDelay = workBusyDelay(workBusyLevel(workBusy));
    if (busyDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, busyDelay));
      if (isCurrent && !isCurrent()) return { ok: false, reason: "stale", generationMs };
    }
    let preparedVoice = await prepareVoice(agentId, cleanedText, {
      hasPhoto: Boolean(replyAttachment),
      kind: "reply",
      currentTurnId: currentMessageId || replyTargetId || repliedTo || "",
      triggerMessageId: replyTargetId,
      busy: workBusyLevel(workBusy) !== "idle",
    });
    if (preparedVoice?.reason === "cancelled") return { ok: false, reason: "stale", generationMs };
    if (preparedVoice?.reason === "stale") {
      if (isCurrent && !isCurrent()) return { ok: false, reason: "stale", generationMs };
      // 关系账在合成期间变化时，保住这次文字回复；下一轮再按新账决定是否发语音。
      diagnostics({ event: "voice.stale-fallback", agentId, triggerMessageId: replyTargetId });
      preparedVoice = null;
    }
    if (isCurrent && !isCurrent()) {
      releaseVoiceGeneration(preparedVoice);
      return { ok: false, reason: "stale", generationMs };
    }
    // 语音合成的这几秒里她也可能又说话了。语音和表情都是跟这份旧稿绑的，
    // 不能跟着旧稿外显：放掉，再让外层按新上下文重来。
    if (!targetStillLive()) {
      releaseVoiceGeneration(preparedVoice);
      return { ok: false, reason: "stale", generationMs };
    }
    const staleBeforeSave = superseded();
    if (staleBeforeSave?.superseded) {
      releaseVoiceGeneration(preparedVoice);
      diagnostics({ event: "reply.superseded", agentId, stage: "before-save", supersededBy: staleBeforeSave.newerMessageId });
      return { ok: false, reason: "superseded", supersededBy: staleBeforeSave.newerMessageId, generationMs };
    }
    // 合成语音期间旧图也可能被撤回或取消收藏，出站前再核一次原件权限。
    // 按实际要发的那张核（可能是存货垫上来的），不是模型当初写的那串。
    if (oldImagePrepared.ok) {
      const livePending = new Map(store.getPendingShares(agentId)
        .map((entry) => [String(entry.attachmentId), String(entry.kind ?? "photo")]));
      const currentImage = prepareOldImage(agentId, { id: oldImagePrepared.id, as: oldImagePrepared.as }, { messages: store.getThread(agentId).messages, playBook: pendingPlayBook, allowRequestedOriginal: true, pendingIds: livePending });
      if (!currentImage.ok) {
        releaseVoiceGeneration(preparedVoice);
        commitPlay("", playUpdates.filter((update) => ["stop", "revise", "prefer"].includes(update.op)));
        diagnostics({ event: "reply.skipped", agentId, reason: `old-image-${currentImage.reason}` });
        return { ok: false, reason: "silent", generationMs };
      }
    }
    // 只在真正出站时补一句，避免模型漏说；撤回、过时、未成功发送的稿都不记账。
    const outgoingAt = new Date();
    const greetNow = shouldGreetInReply && publicEventDayOf(outgoingAt) === festivalDay
      && festivalGreetingPending(agentId, replyFestival, festivalDay);
    if (greetNow && !didMentionFestival(visibleTextOf(bubbles), replyFestival)) {
      const greeting = `对了，今天是${replyFestival}，愿你过得舒心呀。`;
      const lastText = bubbles.findLastIndex((piece) => !isStickerBubble(piece));
      // 合成过语音时独立成泡，避免客户端把已念的原句连同补句再显示一次。
      if (!preparedVoice?.ok && lastText >= 0 && bubbles.length >= (store.getPref(agentId).maxBubbles ?? 6)) {
        bubbles[lastText] += `\n${greeting}`;
      } else {
        bubbles.splice(lastText + 1, 0, greeting);
      }
    }
    const reply = {
      role: "assistant",
      text: visibleTextOf(bubbles) || (replyAttachment ? "[图片]" : ""),
      bubbles,
      ...(replyAttachment ? { attachment: replyAttachment } : {}),
      // 旧图重发的来路：以后翻历史时认得出这条是复用哪张图。
      ...(oldImagePrepared.ok ? { imageReuse: { attachmentId: oldImagePrepared.id, as: oldImagePrepared.as, at: new Date().toISOString() } } : {}),
      via: generated.via,
      reasoningChars: generated.reasoningChars ?? 0,
      repliedTo: replyTargetId,
      ...(replaceMessageId ? { editedAt: new Date().toISOString() } : {}),
    };
    const stored = appendPartnerMessage(agentId, reply, preparedVoice, replaceMessageId);
    if (!stored) return { ok: false, reason: "message-missing", generationMs };
    // 气泡换装（2026-12-17）：普通聊天里换成了才落账；生成期间若已别处换过，不重复记。
    if (chatSkinPick) {
      const freshSkinBook = store.getPartnerSkinBook(agentId);
      const freshChangeBook = store.getSkinChangeBook(agentId);
      const stillSame = (freshSkinBook.skin ?? null) === (chatSkinBook.skin ?? null)
        && freshChangeBook.lastSelfAt === chatSkinChangeBook.lastSelfAt;
      if (stillSame) {
        const skinAt = new Date(stored.at ?? Date.now());
        const skinMoodId = chatSkinPlan.moodId ?? "";
        store.savePartnerSkinBook(agentId, { skin: chatSkinPick, moodId: skinMoodId, dayKey: dayKey(skinAt), pickedAt: skinAt.toISOString() });
        store.saveSkinChangeBook(agentId, noteSelfSkinChange(chatSkinChangeBook, {
          from: chatSkinBook.skin ?? null,
          to: chatSkinPick,
          moodId: skinMoodId,
          valence: chatSkinPlan.valence ?? null,
          now: skinAt,
        }));
        diagnostics({ event: "bubble.change.ok", agentId, from: chatSkinBook.skin ?? null, to: chatSkinPick, direction: chatSkinPlan.direction, via: "chat" });
      } else {
        diagnostics({ event: "bubble.change.rejected", agentId, skinId: chatSkinPick, reason: "stale" });
      }
    }
    // 她的话真说到了心上，这一笔在真发出去之后才入账：
    // 废弃的旧稿、没送出去的回复不该改动今天的账。
    const comfort = store.comfortPartnerMood(agentId, {
      kind: moodMarker.kind,
      why: moodMarker.why,
      sourceId: replyTargetId ?? stored.id,
      userText: String(latestUser?.text ?? ""),
    });
    if (comfort.applied) {
      diagnostics({ event: "mood.comfort", agentId, kind: comfort.kind, gain: comfort.gain, messageId: replyTargetId ?? stored.id });
    }
    // 从池里拿出来的那张真进了聊天：解除草稿标记、出池子，之后当旧图复用（2026-12-06）。
    if (stockPhotoUsed && oldImagePrepared.ok) {
      const draftMeta = ownAttachmentMeta(agentId, oldImagePrepared.id);
      if (draftMeta?.pendingDraft) {
        writeJsonAtomic(path.join(attachmentsDir, `${draftMeta.id}.json`), { ...draftMeta, pendingDraft: false });
      }
      store.savePendingShares(agentId, store.getPendingShares(agentId).filter((row) => row.attachmentId !== oldImagePrepared.id));
      diagnostics({ event: "pending-share.sent", agentId, attachmentId: oldImagePrepared.id, kind: "photo" });
    }
    if (greetNow) {
      store.setGlobalRuntime(noteFestivalSent(store.getGlobalRuntime(), { festival: replyFestival, day: festivalDay, agentId, at: outgoingAt }));
    }
    // 顺手点一下：她这句里有我接住的东西，回完话顺手在她那条上点一下。
    // 改稿重发的旧轮不重复点；额度、已读、同一条不重复都由 commitFeedLike 挡。
    if (feedMarker.found && !replaceMessageId) {
      commitFeedLike(agentId, replyTargetId, feedMarker.emojis?.length ? feedMarker.emojis : feedMarker.emoji, { momentum: feedMomentum });
    } else if (!replaceMessageId && feedMomentum && !feedMomentum.servedAt
      && !looksHeavyForFeed(feedLikeTarget?.text ?? "")) {
      // 她点了一堆回应、模型却忘了伸手：这股劲还没回过，替 ta 补一个（暖→投喂/夸，较劲→轻踩）。
      commitFeedLike(agentId, replyTargetId, "", { momentum: feedMomentum, auto: true });
    }
    commitPlay(stored.id);
    if (memoryFeedback.updates.length) {
      store.commitMemoryFeedback(agentId, memoryFeedback.updates, stored.id);
      store.saveVideoBook(agentId, applyVideoFeedback(store.getVideoBook(agentId), memoryFeedback.updates, {
        messages: store.getThread(agentId).messages, resultMessageId: stored.id, now: new Date(stored.at),
      }));
      diagnostics({ event: "memory.feedback.processed", agentId, count: memoryFeedback.updates.length });
    }
    recordPartnerStickerUsage(agentId, bubbles, stored.at);
    if (composed.stickerException) {
      const evidence = adaptationEvidence(agentId, composed.stickerException.guideIds);
      store.commitException(agentId, {
        id: `sticker.permission|${stored.id}`,
        behavior: "sticker.permission",
        description: "这次使用了关系中明确许可的特定表情包",
        normalRule: "普通候选池不默认使用这张关系许可图",
        chosenAction: `发送表情包 ${composed.stickerException.stickerId}`,
        subject: `source:${composed.stickerException.stickerId}`,
        guideIds: evidence.guideIds,
        sourceMessageIds: evidence.sourceMessageIds,
        triggerMessageId: replyTargetId,
        resultMessageId: stored.id,
        outcome: "committed",
        committedAt: stored.at ?? new Date().toISOString(),
        lifeDay: dayKey(new Date(stored.at ?? new Date())),
        consolidated: false,
      }, evidence.guides);
    }
    commitAdviceStyleException(agentId, stored, visibleTextOf(bubbles), replyTargetId, currentMessageId || replyTargetId || repliedTo || "");
    return {
      ok: true,
      bubbles,
      voice: stored.voice?.status === "ready" ? stored.voice : null,
      message: stored,
      via: generated.via,
      messageId: stored.id,
      repliedTo: replyTargetId,
      generationMs,
      sentSticker: composed.sentSticker,
      burst,
    };
  }

  /**
   * 被吵醒的那一段。生成回复时现算：ta这会儿到底睡没睡，不靠外面传进来的旧判断
   * （排期排下的那会儿在睡，真写的时候可能已经自己醒了，那就别硬安一个起床气）。
   *
   * 关键是「先有脾气、再回正事」，而且脾气得是ta自己的，不是客套的抱歉。
   */
  function wakeBlockFor(agentId, now = new Date()) {
    const settings = store.getPartnerSettings(agentId);
    const pending = store.getPendingReply(agentId);
    if (pending?.wakeDecision === "later-notice") {
      return [
        "【你后来才看到这条消息】",
        "这条消息到的时候你没有醒，也没有当场看到。现在接住它就好，不要说成她把你吵醒了。",
        "- 可以自然带过时间差，但别为延迟回复写客服式道歉",
      ].join("\n");
    }
    if (!["normal", "exception"].includes(pending?.wakeDecision)) return "";
    const state = dozingNow(now, settings.sleep);
    const night = pending.wakeNight ?? (state.dozing ? windowStartDate(now, state.window) ?? dailyKey(now) : dailyKey(now));
    const count = settings.wakeNight === night ? Number(settings.wakeCount ?? 0) : 0;
    const kind = pending.wakeKind ?? state.kind ?? "main";
    const when = `${now.getHours()} 点多`;
    const lines = [
      "【你正睡着，被吵醒了】",
      `现在${when}，你在睡${kind === "nap" ? "午觉" : "觉"}。她这条消息把你弄醒了。`,
      "- 你困得很，带着起床气。先按你自己的性子抱怨一两句（可以凶她、可以阴阳两句，但别真伤人），然后再回她那句话",
      "- 困倦不等于每次都要说「再睡五分钟」；这句话偶尔可以出现，但不能当成所有伙伴被吵醒时的固定台词",
      "- 每次先有一个符合当下状态的醒来反应，再接她的话；这个反应可以很短：含糊确认是谁在叫、带起床气抱怨、先问时间或发生了什么、嘴硬说自己已经醒了，或短暂撒娇。按你自己的性子选一两个，不要把这些逐项说完",
      "- 不要写「抱歉在睡觉」这种客套，那是别人不是你；用你自己的说法",
      "- 回完接着睡，不用装精神",
    ];
    if (count >= 3) {
      lines.push("- 这不是这一觉里头一回了，你明显不耐烦，可以直接说「你是不是不打算让我睡了」这种话");
    } else if (count === 2) {
      lines.push("- 这一觉里这是第二回了，比头一次更不耐烦一点");
    } else {
      lines.push("- 这一觉里头一回被吵醒，嘟囔两句就够");
    }
    return lines.join("\n");
  }

  async function runTurn(turn) {
    try {
      turn.status = "generating";
      // 同一伙伴同一时刻只允许一个生成：旧稿作废了就在这条回合里顺序重来，
      // 不新开一个回合，也不同时开两个模型请求。
      const made = await replyComposer.run(turn.agentId,
        ({ signal }) => composeReply(turn.agentId, {
          signal,
          repliedTo: turn.userMessageId,
          isCurrent: () => threadGeneration(turn.agentId) === turn.threadGeneration,
          // 重新捕获到的目标要跟上：已读盖章跟着实际读到的那条走，不是钉在最初那条上。
          onCapture: (targetId) => { turn.readTargetId = targetId; },
        }),
        { isCurrent: () => threadGeneration(turn.agentId) === turn.threadGeneration,
          onSupersede: (attempt, result) => diagnostics({ event: "turn.superseded", agentId: turn.agentId, attempt, supersededBy: result?.supersededBy ?? null }) },
      );
      turn.generationMs = made.generationMs;
      if (!made.ok) {
        // 一直追不上：这份按旧上下文写的稿子不送出去。她新补的话排进正常排期，
        // 下一轮按最新上下文重新接；本回合先安静收场，不假装回过了。
        if (made.reason === "superseded") {
          turn.status = "ready";
          turn.bubbles = [];
          turn.superseded = true;
          turn.replyMessageId = null;
          store.clearPendingReplyIf(turn.agentId, turn.userMessageId);
          scheduleTurnCleanup(turn);
          const queued = scheduleQueuedReply(turn.agentId, turn.userMessageId);
          diagnostics({ event: "turn.superseded.queued", agentId: turn.agentId, supersededBy: made.supersededBy ?? null, queued });          return;
        }
        if (made.reason === "unavailable") {
          // 模型配额/凭据这类挂掉：不拿别的模型顶嘴（那是换 ta 的嗓子和记性），
          // 也不排五分钟重试（额度得等几小时，重试一万次也一样）。就把情况说清楚。
          turn.status = "error";
          turn.error = { message: "模型这会儿用不了", kind: made.kind ?? "provider" };
          const patched = await attachOfflineNotice(turn.agentId, turn.userMessageId, made.kind);
          // 已经排上慢速回头看了就别清：清了等于把那次找回一并作废，到点无事发生。
          if (!patched.retryScheduled) store.clearPendingReplyIf(turn.agentId, turn.userMessageId);
          scheduleTurnCleanup(turn);
          diagnostics({ event: "turn.unavailable", agentId: turn.agentId, messageId: turn.userMessageId, kind: made.kind, patched: patched.patched, retryScheduled: patched.retryScheduled });
          return;
        }
        if (made.reason === "silent" || made.reason === "stale") {
          turn.status = "ready";
          turn.bubbles = [];
          turn.silent = true;
          if (made.reason === "silent") {
            store.clearPendingReplyIf(turn.agentId, turn.userMessageId);
            scheduleQueuedReply(turn.agentId, made.repliedTo ?? turn.userMessageId);
          }
          scheduleTurnCleanup(turn);
          return;
        }
        turn.status = "error";
        turn.error = { message: made.reason === "empty" ? "模型没有返回内容" : "没能生成回复" };
        const pending = store.getPendingReply(turn.agentId);
        scheduleReplyAt(
          turn.agentId,
          Date.now() + 5 * 60 * 1000,
          "retry",
          pending?.triggerMessageId ?? pending?.messageId ?? turn.userMessageId,
          pending?.wakeDecision ?? null,
          pending?.wakeNight ? { wakeNight: pending.wakeNight, wakeKind: pending.wakeKind ?? null } : null,
        );
        scheduleTurnCleanup(turn);
        return;
      }

      turn.via = made.via;
      turn.message = made.message ?? null;
      turn.voice = made.voice?.status === "ready" ? made.voice : null;
      if (turn.voice) {
        // 语音已经在后台合成完毕，实时前端直接摆最终语音条，不再把文字演一遍。
        turn.bubbles = [];
      } else {
        const rhythm = { ...DEFAULT_RHYTHM, ...(store.getPref(turn.agentId).rhythm ?? {}) };
        // 睡着那会儿整段慢下来：醒着一句话三五秒，打盹要磨蹭一会儿
        if (turn.mode === "dozing") rhythm.speed = (Number(rhythm.speed) || 1) * DOZE_SLOWDOWN;
        const plan = planTurn(made.bubbles, { rhythm });
        // 生成花掉的时间要从第一条的间隔里扣掉，否则会"打字打两遍"
        const overrun = Math.max(0, turn.generationMs - plan.typingMs);
        turn.bubbles = plan.items.map((item, index) => ({
          text: item.text,
          gapMs: index === 0 ? Math.max(300, item.gapMs - overrun) : item.gapMs,
        }));
      }
      turn.status = "ready";
      turn.replyMessageId = made.messageId;
      // 已读的水位要跟实际送出去的那份对齐：若重新捕获时把目标推到了更新的一条，
      // 而定时器已经在那之前开过火，这里把中间欠下的补上。账本对齐，不靠前端猜。
      // 之前挂着「模型用不了」的那句这回真接上了：先摘告示，再补已读。
      const noticesCleared = clearOfflineNotice(turn.agentId, made.repliedTo ?? turn.readTargetId ?? turn.userMessageId);
      if (noticesCleared) diagnostics({ event: "offline.notice.cleared", agentId: turn.agentId, cleared: noticesCleared });
      const readAfter = store.markUserMessagesRead(turn.agentId, new Date().toISOString(), { throughId: made.repliedTo ?? turn.readTargetId ?? turn.userMessageId });
      if (readAfter.length) diagnostics({ event: "turn.read.catchup", agentId: turn.agentId, touched: readAfter.length, throughId: made.repliedTo ?? null });
      const pendingWake = store.getPendingReply(turn.agentId);
      const finalizedWake = finalizeWakeReply(pendingWake, made.messageId);
      if (finalizedWake && finalizedWake !== pendingWake) store.setPendingReply(turn.agentId, finalizedWake);
      if (finalizedWake?.wakeOutcome === "committed") {
        commitWakeExceptionIfReady(turn.agentId, finalizedWake);
        diagnostics({ event: "sleep.wake.committed", agentId: turn.agentId, messageId: made.messageId });
        store.clearPendingReplyIf(turn.agentId, turn.userMessageId);
      } else if (!pendingWake?.wakeDecision) {
        store.clearPendingReplyIf(turn.agentId, turn.userMessageId);
      }
      scheduleMemoryWork(turn.agentId, { burst: made.burst ?? 0 });
      scheduleQueuedReply(turn.agentId, made.repliedTo ?? turn.userMessageId);
      scheduleTurnCleanup(turn);
    } catch (error) {
      if (error?.code === "REPLY_BUSY") {
        turn.status = "ready";
        turn.bubbles = [];
        turn.silent = true;
        const target = store.getThread(turn.agentId).messages.findLast((row) => row.role === "user" && !row.recalled && isSpeechMessage(row));
        if (target) scheduleReplyAt(turn.agentId, Date.now() + 500, "queued", target.id);
        scheduleTurnCleanup(turn);
        return;
      }
      turn.status = "error";
      turn.error = describeError(error);
      const pending = store.getPendingReply(turn.agentId);
      scheduleReplyAt(
        turn.agentId,
        Date.now() + 5 * 60 * 1000,
        "retry",
        pending?.triggerMessageId ?? pending?.messageId ?? turn.userMessageId,
        pending?.wakeDecision ?? null,
        pending?.wakeNight ? { wakeNight: pending.wakeNight, wakeKind: pending.wakeKind ?? null } : null,
      );
      scheduleTurnCleanup(turn);
      diagnostics({ event: "turn.failed", agentId: turn.agentId, error: turn.error });
    }
  }

  // ────────────────── 她不在场时：只记一个时刻 ──────────────────
  //
  // 她发完就走，那边不该马上应。什么时候接、接不接，是ta的事（见总纲）。
  // 连发几条只算一条待办，取更早的那个时刻，不往后推——她一直在说就该早点接。

  const pendingReplies = new Map(); // agentId → { timer, dueAt }
  const deliveringReplies = new Set(); // 已到点、正在排队或生成中的伙伴
  // 同一个伙伴先排自己的队；真正出站时所有伙伴再过同一条全局单行道，保证 gate→发送→记账不可被插队。
  const autonomousLanes = new Map();
  let globalAutonomousLane = Promise.resolve();

  function withGlobalAutonomousLane(fn) {
    const next = globalAutonomousLane.catch(() => {}).then(fn);
    globalAutonomousLane = next;
    return next;
  }

  function withAutonomousLane(agentId, fn) {
    const previous = autonomousLanes.get(agentId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(fn);
    autonomousLanes.set(agentId, next);
    return next.finally(() => {
      if (autonomousLanes.get(agentId) === next) autonomousLanes.delete(agentId);
    });
  }

  function autonomousGateNow(agentId, kind = "proactive", { ignoreSleep = false, todoReminder = false, freeOfQuota = false, imageChannel = false, weatherReminder = false } = {}) {
    if (focusCompanion.active()) return { ok: false, reason: 'focus', now: new Date() };
    const now = new Date();
    const settings = store.getPartnerSettings(agentId);
    const globalSettings = store.getGlobalSettings();
    const contactPolicy = contactPolicyFor(agentId, now, kind);
    return {
      ...gateCheck({
        now,
        settings: { ...settings, sleep: sleepWindows(settings.sleep, now) },
        globalSettings,
        state: store.getProactiveState(agentId),
        globalState: store.getGlobalRuntime(),
        relationalPolicy: contactPolicy,
        ignoreSleep,
        todoReminder,
        freeOfQuota,
        imageChannel,
        weatherReminder,
      }),
      contactPolicy,
      now,
    };
  }

  function hasReplyInFlight(agentId) {
    const activeStatuses = new Set(["pending", "generating", "ready"]);
    return pendingReplies.has(agentId)
      || deliveringReplies.has(agentId)
      || [...turns.values()].some((turn) => turn.agentId === agentId && activeStatuses.has(turn.status));
  }

  function threadStamp(agentId) {
    const messages = store.getThread(agentId).messages;
    const tail = messages.at(-1);
    return `${messages.length}:${tail?.id ?? ""}:${tail?.at ?? ""}`;
  }

  function cancelScheduledReply(agentId) {
    const existing = pendingReplies.get(agentId);
    if (existing) {
      clearTimeout(existing.timer);
      pendingReplies.delete(agentId);
    }
    store.clearPendingReply(agentId);
    diagnostics({ event: "reply.cancelled", agentId, reason: "all-user-messages-recalled" });
  }

  function commitWakeAtRead(agentId, { touchedIds = [], readConfirmed = false, wakeDecision = null, wakeNight = null, wakeKind = null } = {}) {
    const pending = store.getPendingReply(agentId);
    const triggerMessageId = pending?.triggerMessageId ?? pending?.messageId ?? null;
    const firstRead = readConfirmed || (triggerMessageId && touchedIds.includes(triggerMessageId));
    if (!pending || !firstRead || pending.wakeReadAt || !["normal", "exception"].includes(wakeDecision) || !wakeNight) return null;
    const before = store.getPartnerSettings(agentId);
    const next = {
      wakeNight,
      wakeCount: before.wakeNight === wakeNight ? Number(before.wakeCount ?? 0) + 1 : 1,
    };
    const advanced = commitWakeOutcome({ ...pending, wakeKind, wakeNight });
    store.setPartnerSettings(agentId, next);
    store.setPendingReply(agentId, advanced);
    if (advanced?.wakeOutcome === "committed") {
      commitWakeExceptionIfReady(agentId, advanced);
      store.clearPendingReplyIf(agentId, triggerMessageId);
    }
    diagnostics({ event: "dozing.woken", agentId, kind: wakeKind, night: wakeNight, wakeDecision, phase: "read" });
    return next;
  }

  function scheduleReplyAt(agentId, dueAt, mode = "scheduled", messageId = null, wakeDecision = null, wakeMeta = null) {
    // 最后一道闸：动作不是话，拿它当回复目标排期等于让 ta 对着一句模型看不见的话开口。
    if (messageId && !isSpeechMessage(store.getThread(agentId).messages.find((row) => row?.id === messageId))) {
      diagnostics({ event: "reply.schedule.skipped-action", agentId, messageId });
      return { scheduled: false, reason: "action-target" };
    }
    const existing = pendingReplies.get(agentId);
    const merged = mergeDueAt(existing?.dueAt, dueAt);
    if (existing && merged === existing.dueAt) {
      diagnostics({ event: "reply.coalesced", agentId });
      return { scheduled: true, dueAt: existing.dueAt };
    }
    if (existing) clearTimeout(existing.timer);
    const delay = Math.max(0, merged - Date.now());
    const storedPending = store.getPendingReply(agentId) ?? {};
    const triggerMessageId = messageId ?? storedPending.triggerMessageId ?? storedPending.messageId ?? null;
    store.setPendingReply(agentId, {
      ...storedPending,
      dueAt: new Date(merged).toISOString(),
      mode,
      messageId: triggerMessageId,
      triggerMessageId,
      wakeOutcome: storedPending.wakeOutcome ?? "pending",
      ...(wakeDecision ? { wakeDecision } : storedPending.wakeDecision ? { wakeDecision: storedPending.wakeDecision } : {}),
      ...(wakeMeta ? {
        wakeNight: wakeMeta.wakeNight ?? null,
        wakeKind: wakeMeta.wakeKind ?? null,
        guideIds: wakeMeta.guideIds ?? storedPending.guideIds ?? [],
        sourceMessageIds: wakeMeta.sourceMessageIds ?? storedPending.sourceMessageIds ?? [],
      } : {}),
    });
    const timer = setTimeout(() => {
      pendingReplies.delete(agentId);
      deliveringReplies.add(agentId);
      const generation = threadGeneration(agentId);
      // 和实时回复一样，不能排在旧摘要的慢请求后面；出站由replyComposer独占。
      void deliverScheduledReply(agentId, generation).catch((error) => {
        diagnostics({ event: "reply.delivery.failed", agentId, error: describeError(error) });
        const pending = store.getPendingReply(agentId);
        if (pending?.messageId && generation === threadGeneration(agentId)) {
          const busy = error?.code === "REPLY_BUSY";
          scheduleReplyAt(agentId, Date.now() + (busy ? 500 : 5 * 60_000), busy ? "queued" : "retry", pending.messageId);
        }
      }).finally(() => {
        deliveringReplies.delete(agentId);
      });
    }, delay);
    timer.unref?.();
    pendingReplies.set(agentId, { timer, dueAt: merged });
    diagnostics({ event: "reply.scheduled", agentId, mode, delayMs: delay });
    return { scheduled: true, dueAt: merged };
  }

  function scheduleReply(agentId, { plan, messageId = null }) {
    const wakeNight = plan.window ? windowStartDate(new Date(), plan.window) ?? dailyKey(new Date()) : null;
    return scheduleReplyAt(
      agentId,
      Date.now() + plan.delayMs,
      plan.mode,
      messageId,
      plan.wakeDecision ?? null,
      plan.wakeDecision && plan.wakeDecision !== "deferred" ? {
        wakeNight,
        wakeKind: plan.kind ?? null,
        guideIds: plan.guideIds ?? [],
        sourceMessageIds: plan.sourceMessageIds ?? [],
      } : null,
    );
  }

  /** 当前回复结束后，接住生成期间新进来的话；一批只排一个回合。 */
  function scheduleQueuedReply(agentId, repliedTo) {
    const messages = store.getThread(agentId).messages;
    const targetIndex = messages.findIndex((row) => row?.id === repliedTo);
    if (targetIndex < 0) return false;
    const replyIndex = messages.findIndex((row, index) => index > targetIndex && row?.role === "assistant" && row?.repliedTo === repliedTo);
    const boundary = replyIndex < 0 ? messages.length : replyIndex;
    const queued = messages.slice(targetIndex + 1, boundary).filter((row) => row?.role === "user" && !row.recalled && isSpeechMessage(row));
    if (!queued.length || pendingReplies.has(agentId) || deliveringReplies.has(agentId)) return false;
    const active = [...turns.values()].some((turn) => turn.agentId === agentId && ["pending", "generating"].includes(turn.status));
    if (active) return false;
    return Boolean(scheduleReplyAt(agentId, Date.now(), "queued", queued[queued.length - 1].id));
  }

  function isEndedIncomingInvite(agentId, message) {
    if (message?.kind !== "music-invite" || message.musicInvite?.by !== "user") return false;
    const live = expireStaleTogether()?.together;
    if (live?.agentId !== agentId || live.by !== "user" || live.state !== "invited") return true;
    return message.musicInvite.inviteId ? message.musicInvite.inviteId !== togetherInviteId(live)
      : Boolean(live.inviteId || message.musicInvite.track?.id !== live.trackId);
  }

  /** Hana 重启后，给还没接完的话重新挂回排期；已到点的下一轮立即处理。 */
  async function recoverPendingReplies() {
    let partners;
    try {
      partners = await listPartners();
    } catch (error) {
      diagnostics({ event: "reply.recover.failed", error: describeError(error) });
      return;
    }
    for (const partner of partners) {
      // 实时回合已经留了恢复凭证，不能在它生成时又把同一凭证恢复成第二轮。
      if (pendingReplies.has(partner.id) || deliveringReplies.has(partner.id) || replyComposer.has(partner.id)
        || [...turns.values()].some((turn) => turn.agentId === partner.id && ["pending", "generating"].includes(turn.status))) continue;
      let pending = store.getPendingReply(partner.id);
      const messages = store.peekThread(partner.id).messages;
      let targetMessageId = pending?.messageId ?? null;
      // 关机可能发生在回复已落盘、待办还没清掉的窄窗口；这种情况只收账，不再生成第二条。
      const delivered = targetMessageId
        ? messages.find((row) => row?.role === "assistant" && row.repliedTo === targetMessageId && !row.recalled)
        : null;
      if (delivered) {
        const replyReady = finalizeWakeReply(pending, delivered.id, delivered.at ? new Date(delivered.at) : new Date());
        if (replyReady) store.setPendingReply(partner.id, replyReady);
        const target = messages.find((row) => row?.id === targetMessageId);
        if (["normal", "exception"].includes(replyReady?.wakeDecision) && !replyReady?.wakeReadAt) {
          // 重启后只确认这一条被看过：顺手把整条线程都盖成已读，就是替 ta 签收了它没读的话。
          const touchedIds = target?.readAt ? [] : store.markUserMessagesRead(partner.id, new Date().toISOString(), { throughId: target?.id ?? null });
          commitWakeAtRead(partner.id, {
            touchedIds,
            readConfirmed: Boolean(target?.readAt),
            wakeDecision: replyReady.wakeDecision,
            wakeNight: replyReady.wakeNight,
            wakeKind: replyReady.wakeKind,
          });
        }
        commitWakeExceptionIfReady(partner.id, store.getPendingReply(partner.id) ?? replyReady);
        store.clearPendingReply(partner.id);
        diagnostics({ event: "reply.recovered.already-delivered", agentId: partner.id, messageId: targetMessageId });
        continue;
      }
      if (targetMessageId && messages.find((row) => row?.id === targetMessageId)?.unreadResetAt) {
        store.clearPendingReplyIf(partner.id, targetMessageId);
        diagnostics({ event: "reply.recovered.unread-reset", agentId: partner.id, messageId: targetMessageId });
        continue;
      }
      // 旧待办指的是戳一戳这类动作：动作只配动作回应，不生成文字，也不该拿它排一轮回复。
      // 清掉再走下面的判定，免得它一直挂在账上把真文字遮住。
      if (targetMessageId && !isSpeechMessage(messages.find((row) => row?.id === targetMessageId))) {
        const pendingTargetId = targetMessageId;
        store.clearPendingReplyIf(partner.id, pendingTargetId);
        pending = null;
        targetMessageId = null;
        diagnostics({ event: "reply.recovered.action-target", agentId: partner.id, messageId: pendingTargetId });
      }
      const lastAssistant = messages.findLastIndex((row) => row?.role === "assistant" && isSpeechMessage(row));
      const tail = messages.slice(lastAssistant + 1).filter((row) => row?.role === "user" && isSpeechMessage(row)
        && !isEndedIncomingInvite(partner.id, row));
      let dueAt = Date.parse(pending?.dueAt ?? "");
      let mode = pending?.mode ?? "recovered";
      // 兼容修复前已经挂住的消息：旧账本没有 pendingReply，只能认末尾未读的用户话。
      //
      // 挂着 MODEL_UNAVAILABLE 提示的不算：那类消息按设计永远不被标已读（盖了就是假收据），
      // 拿它当「还有话没接」会每五分钟重试一轮，实测凌晨刷了四轮（2026-10-02 23:13~23:29）。
      // 要等 ta 缓过来接，走 scheduleModelRetry 那条有上限的排期，不走这条无底洞。
      if (!Number.isFinite(dueAt)) {
        if (tail.some((row) => !row.readAt && !row.unreadResetAt && !row.recalled && !row.notice)) {
          dueAt = Date.now();
          mode = "legacy-recovered";
        }
      }
      if (!Number.isFinite(dueAt)) continue;
      const replyTargetMessageId = targetMessageId
        ?? tail.find((row) => !row.readAt && !row.unreadResetAt && !row.recalled && !row.notice)?.id
        ?? null;
      scheduleReplyAt(
        partner.id,
        dueAt,
        mode,
        replyTargetMessageId,
        pending?.wakeDecision ?? null,
        pending?.wakeNight ? { wakeNight: pending.wakeNight, wakeKind: pending.wakeKind ?? null } : null,
      );
      diagnostics({ event: "reply.recovered", agentId: partner.id, dueAt, mode });
    }
  }

  /**
   * ta 这会儿接不上话：把情况挂到触发的那条消息上。
   *
   * 挂在那条上而不是新发一条，是因为那句「未读」和这句「接不上话」得指同一件事；
   * 新发一条 ta 的话反而像 ta 真的说过什么，而 ta 这会儿一个字都没说出来。
   *
   * 同时排一次慢的、有上限的回头看：模型那阵子可能几分钟就恢复（实测 23:13 挂、23:29 就好了），
   * 放着不管就是让她干等一轮。间隔拉长到 45 分钟、只给三次机会，既不会刷屏，也不会永远不接。
   */
  async function attachOfflineNotice(agentId, messageId, kind) {
    const target = String(messageId ?? "").trim();
    if (!target) return { patched: false, retryScheduled: false };
    try {
      const partners = await listPartners().catch(() => []);
      const name = partners.find((row) => row.id === agentId)?.name ?? "";
      const text = partnerOfflineNotice(kind || "provider", name);
      const thread = store.getThread(agentId);
      const row = thread.messages.find((item) => item?.id === target);
      const tries = Number(row?.modelRetryCount ?? 0) + 1;
      store.patchMessage(agentId, target, {
        notice: { code: "MODEL_UNAVAILABLE", kind: kind || "provider", text },
        modelRetryCount: tries,
        // 没接上就不算看到过。已读是「ta 收到了这句」的收据，模型压根没答上话，
        // 这张收据就是假的：界面上摆着「已读」却一个字没回，她只能自己猜发生了什么。
        // （2026-10-25 实机：11:42 盖了已读，12:31 直接发了条 B 站视频，中间那句没人管。）
        readAt: null,
      });
      const retryScheduled = tries <= MODEL_RETRY_LIMIT;
      if (retryScheduled) {
        const dueAt = new Date(Date.now() + MODEL_RETRY_DELAY_MS).toISOString();
        store.setPendingReply(agentId, { dueAt, mode: "model-retry", messageId: target, triggerMessageId: target });
        scheduleReplyAt(agentId, Date.now() + MODEL_RETRY_DELAY_MS, "model-retry", target, null, null);
        diagnostics({ event: "model.retry.scheduled", agentId, messageId: target, tries, dueAt });
      } else {
        diagnostics({ event: "model.retry.exhausted", agentId, messageId: target, tries });
      }
      return { patched: true, retryScheduled };
    } catch (error) {
      diagnostics({ event: "offline.notice.failed", agentId, messageId: target, error: describeError(error) });
      return { patched: false, retryScheduled: false };
    }
  }

  /**
   * 这一句终于接上了：把当初挂的「模型用不了」摘掉。
   *
   * 不清就是一张过期的告示：ta 已经好好回了话，界面上还挂着一行“这会儿说不出话”；
   * 而且 markUserMessagesRead 对挂着这类提示的消息一律跳过，不清就永远盖不上已读。
   * 只清到 throughId 为止：后面她新说的话还没接，不该跟着一起消。
   */
  function clearOfflineNotice(agentId, throughId) {
    const rows = store.getThread(agentId).messages;
    const bound = throughId ? Number(rows.find((row) => row?.id === throughId)?.seq ?? -1) : null;
    let cleared = 0;
    for (const row of rows) {
      if (row?.role !== "user" || row?.notice?.code !== "MODEL_UNAVAILABLE") continue;
      if (bound !== null && Number(row.seq ?? 0) > bound) continue;
      store.patchMessage(agentId, row.id, { notice: null });
      cleared += 1;
    }
    return cleared;
  }

  /** 到点了：生成一条回复落库（她不在也照发，等她回来看）。 */
  async function deliverScheduledReply(agentId, generation = threadGeneration(agentId)) {
    let pending = store.getPendingReply(agentId);
    if (!pending || generation !== threadGeneration(agentId)) return { ok: false, reason: "stale" };
    const rows = store.getThread(agentId).messages;
    const target = rows.find((row) => row.id === pending.messageId);
    const delivered = pending.messageId && rows.find((row) => row.role === "assistant" && !row.recalled && row.repliedTo === pending.messageId);
    if (delivered) {
      const finalized = finalizeWakeReply(pending, delivered.id, new Date(delivered.at));
      if (finalized) store.setPendingReply(agentId, finalized);
      commitWakeExceptionIfReady(agentId, finalized ?? pending);
      store.clearPendingReplyIf(agentId, pending.messageId);
      // 旧定时器不重复发已回过的话；若之后真有新话，只给未覆盖的尾巴留凭证。
      const lastReply = rows.findLastIndex((row) => row.role === "assistant" && !row.recalled && isSpeechMessage(row));
      const latest = rows.slice(lastReply + 1).findLast((row) => row.role === "user" && !row.recalled && !row.notice && isSpeechMessage(row));
      if (latest) scheduleReplyAt(agentId, Date.now() + 500, "queued", latest.id);
      diagnostics({ event: "reply.already-delivered", agentId, messageId: pending.messageId });
      return { ok: true, alreadyDelivered: true };
    }
    if (isEndedIncomingInvite(agentId, target)) {
      store.clearPendingReplyIf(agentId, pending.messageId);
      const later = rows.slice(rows.indexOf(target) + 1).findLast((row) => row.role === "user" && !row.recalled && !row.readAt
        && isSpeechMessage(row) && !isEndedIncomingInvite(agentId, row));
      if (later) scheduleReplyAt(agentId, Date.now() + 500, "queued", later.id);
      return { ok: false, reason: "invite-ended" };
    }
    if (replyComposer.has(agentId) || [...turns.values()].some((turn) => turn.agentId === agentId && ["pending", "generating"].includes(turn.status))) {
      // 正在退场的旧车道也仍独占；保留凭证短暂让位，不当成模型失败。
      if (pending?.messageId) scheduleReplyAt(agentId, Date.now() + 500, "queued", pending.messageId);
      return { ok: false, reason: "busy" };
    }
    if (generation !== threadGeneration(agentId)) return { ok: false, reason: "stale" };
    if (pending?.wakeDecision === "deferred") {
      pending = resolveDeferredWake(pending);
      store.setPendingReply(agentId, pending);
      diagnostics({ event: "sleep.wake.later-notice", agentId, messageId: pending.messageId });
    }
    // 手机拿起来了、也点开了：这条（连同她之前连着发的那几条）就算看到过了。
    // 只盖到这轮排期真正覆盖的那条为止：后面新落的话 ta 还没看见，不能先签收。
    //
    // 但待办指的是戳一戳这类动作时，到这里之前就得停：那不是话，盖了已读是假收据，
    // 生成出来也是对着模型看不见的话开口。待办清掉，真文字由恢复轮重新认。
    if (pending?.messageId && !isSpeechMessage(store.getThread(agentId).messages.find((row) => row?.id === pending.messageId))) {
      store.clearPendingReplyIf(agentId, pending.messageId);
      diagnostics({ event: "reply.skipped.action-target", agentId, messageId: pending.messageId });
      return { ok: false, reason: "action-target" };
    }
    const touched = store.markUserMessagesRead(agentId, new Date().toISOString(), { throughId: pending?.messageId ?? null });
    diagnostics({ event: "reply.read", agentId, touched: touched.length });
    commitWakeAtRead(agentId, {
      touchedIds: touched,
      wakeDecision: pending?.wakeDecision,
      wakeNight: pending?.wakeNight,
      wakeKind: pending?.wakeKind,
    });
    pending = store.getPendingReply(agentId) ?? pending;
    const made = await replyComposer.run(agentId,
      ({ signal }) => composeReply(agentId, {
        signal,
        mayPass: target?.kind !== "music-invite",
        repliedTo: pending?.messageId ?? null,
        currentMessageId: pending?.messageId ?? null,
        isCurrent: () => threadGeneration(agentId) === generation,
      }),
      { isCurrent: () => threadGeneration(agentId) === generation,
        onSupersede: (attempt, result) => diagnostics({ event: "reply.superseded", agentId, stage: "scheduled", attempt, supersededBy: result?.supersededBy ?? null }) },
    );
    if (!made.ok) {
      if (made.reason === "stale") return { ok: false, reason: "stale" };
      // 追到上限仍然有新话：不发送这份过期稿，把最新目标直接排下一轮。
      // 这里不能走 scheduleQueuedReply：deliveringReplies 还没放开，它会直接返回 false。
      // 也不能清 pending：scheduleReplyAt 会自己写新待办，清了就等于把新消息丢了。
      if (made.reason === "superseded") {
        const latest = made.supersededBy ?? pending?.messageId ?? null;
        const scheduled = latest ? scheduleReplyAt(agentId, Date.now(), "queued", latest) : { scheduled: false };
        diagnostics({ event: "reply.superseded.queued", agentId, supersededBy: latest, scheduled: scheduled.scheduled === true });
        return { ok: false, reason: "superseded" };
      }
      if (made.reason === "unavailable") {
        // 同 runTurn：把「ta 接不上话」挂到触发的那条上，不重试、不换模型。
        // 挂载里已经排好了慢速回头看的待办，这里不能一把清掉，否则到点没人接。
        const target = pending?.messageId ?? null;
        const patched = await attachOfflineNotice(agentId, target, made.kind);
        if (!patched.retryScheduled) store.clearPendingReply(agentId);
        diagnostics({ event: "reply.unavailable", agentId, messageId: target, kind: made.kind, patched: patched.patched, retryScheduled: patched.retryScheduled });
        return { ok: false, reason: "unavailable" };
      }
      if (made.reason === "silent" || made.reason === "passed") {
        store.clearPendingReplyIf(agentId, pending?.messageId ?? null);
        return { ok: true, silent: made.reason === "silent", passed: made.reason === "passed" };
      }
      diagnostics({ event: "reply.failed", agentId, reason: made.reason });
      scheduleReplyAt(
        agentId,
        Date.now() + 5 * 60 * 1000,
        "retry",
        pending?.messageId ?? null,
        pending?.wakeDecision ?? null,
        pending?.wakeNight ? { wakeNight: pending.wakeNight, wakeKind: pending.wakeKind ?? null } : null,
      );
      return { ok: false, reason: made.reason };
    }
    const finalized = finalizeWakeReply(store.getPendingReply(agentId) ?? pending, made.messageId);
    if (finalized) store.setPendingReply(agentId, finalized);
    // 接上了：先把当初挂的「模型用不了」摘掉，再盖已读（挂着提示的那些消息盖不上）。
    const noticesCleared = clearOfflineNotice(agentId, made.repliedTo ?? pending?.messageId ?? null);
    if (noticesCleared) diagnostics({ event: "offline.notice.cleared", agentId, cleared: noticesCleared });
    // 重新捕获过目标时，开头那次盖章停在旧上界；这里按实际送出去的那份补齐。
    const readCatchup = store.markUserMessagesRead(agentId, new Date().toISOString(), { throughId: made.repliedTo ?? null });
    if (readCatchup.length) diagnostics({ event: "reply.read.catchup", agentId, touched: readCatchup.length, throughId: made.repliedTo ?? null });
    if (finalized?.wakeOutcome === "committed") {
      commitWakeExceptionIfReady(agentId, finalized);
      diagnostics({ event: "sleep.wake.committed", agentId, messageId: made.messageId });
    }
    store.clearPendingReply(agentId);
    const partners = await listPartners().catch(() => []);
    const partnerName = partners.find((row) => row.id === agentId)?.name ?? agentId;
    diagnostics({ event: "reply.delivered", agentId, bubbles: made.bubbles.length });
    void announceArrival(agentId, partnerName);
    scheduleMemoryWork(agentId, { burst: made.burst ?? 0 });
    scheduleQueuedReply(agentId, made.repliedTo ?? pending?.messageId ?? null);
    return { ok: true };
  }

  // ──────────────────── 提醒那层：输入框上方的横幅 ────────────────────
  //
  // 伙伴主动来找她的时候，她不一定开着茶话会。所以：
  //   · 横幅挂在**她最近开口的那个会话**上，跟着人走，不认屋
  //   · 只认她手动关，自动淡走不算（她可能没抬头看到）
  //   · 卡片开着不冒，静默时段不冒
  // 横幅只要 `ctx.inputBanner`，不用额外能力词。
  //
  // 原先还有一条 `app/input.status` 的未读角标贴在输入框**下方**当兜底，2026-09-12 撤了：
  // 那个位置是宿主的输入栏工具条，不是提醒位（永远占着、不能点掉、也只能按会话一个个改），
  // 提到提醒反而是误导。未读还有好友列表里那位伙伴自己的徒标，够用。

  const BANNER_ID = "chahuahui-arrived";

  const notifyState = {
    /** 她最近开口的会话（bus 事件里带回来的第二个参数） */
    activeSessionPath: null,
    /** 茶话会各页面实例的在场租约：token → 最近心跳时间 */
    panelLeases: new Map(),
    /** 页面实例序号：挡住 active/ inactive 乱序回包 */
    panelSequences: new Map(),
    /** 当前所有在场租约里最新的一次心跳 */
    panelSeenAt: 0,
    /** 当前挂着的横幅 { sessionPath, batch } */
    banner: null,
    /** 还没被手动关掉的那一批 */
    batch: null,
    /** 茶话会在场窗口过期后的重试计时器，避免横幅睡过去 */
    retryTimer: null,
  };

  function clearNotifyRetry() {
    if (!notifyState.retryTimer) return;
    clearTimeout(notifyState.retryTimer);
    notifyState.retryTimer = null;
  }

  function scheduleNotifyRetry() {
    if (notifyState.retryTimer || !notifyState.batch || !notifyState.panelSeenAt) return;
    const elapsed = Date.now() - notifyState.panelSeenAt;
    const delay = Math.max(100, PANEL_OPEN_MS - elapsed + 50);
    notifyState.retryTimer = setTimeout(() => {
      notifyState.retryTimer = null;
      void maybeShowBanner();
    }, delay);
    notifyState.retryTimer.unref?.();
  }

  function dismissBanner(sessionPath) {
    if (!sessionPath) return;
    try {
      ctx.inputBanner.dismiss({ sessionPath, bannerId: BANNER_ID });
    } catch (error) {
      diagnostics({ event: "notify.dismiss.failed", error: describeError(error) });
    }
  }

  function isPanelOpen() {
    notifyState.panelSeenAt = activePanelSeenAt(notifyState.panelLeases);
    return notifyState.panelSeenAt > 0;
  }

  /** 把当前这批挂到活跃窗口上；挂不上就记原因，不硬塞。 */
  async function maybeShowBanner() {
    const verdict = shouldAnnounce({
      now: new Date(),
      quiet: store.getGlobalSettings().quiet,
      panelOpen: isPanelOpen(),
      batch: notifyState.batch,
      activeSessionPath: notifyState.activeSessionPath,
    });
    if (!verdict.ok) {
      if (verdict.reason === "panel-open") scheduleNotifyRetry();
      diagnostics({ event: "notify.skip", reason: verdict.reason });
      return { ok: false, reason: verdict.reason };
    }

    clearNotifyRetry();
    const sessionPath = notifyState.activeSessionPath;
    const text = bannerText(notifyState.batch);
    // 从旧窗口挪走：横幅全局只留一条
    if (notifyState.banner && notifyState.banner.sessionPath !== sessionPath) {
      dismissBanner(notifyState.banner.sessionPath);
      notifyState.banner = null;
    }
    try {
      ctx.inputBanner.set({
        sessionPath,
        bannerId: BANNER_ID,
        text,
        buttons: [{ id: "ok", title: "知道了", action: { kind: "notify-plugin" } }],
      });
    } catch (error) {
      diagnostics({ event: "notify.banner.failed", sessionPath, error: describeError(error) });
      return { ok: false, reason: "set-failed" };
    }
    notifyState.banner = { sessionPath, batch: notifyState.batch };
    diagnostics({ event: "notify.banner.ok", sessionPath, text, count: notifyState.batch.count });
    return { ok: true, reason: "ok" };
  }

  /** 伙伴主动来说话了 → 记进这批，然后在她的活跃窗口上冒一下。 */
  async function announceArrival(agentId, partnerName) {
    notifyState.batch = mergeBatch(notifyState.batch, { agentId, name: partnerName });
    diagnostics({ event: "notify.arrival", agentId, count: notifyState.batch.count });
    await maybeShowBanner();
  }

  /** 她手动关掉横幅（或点了「知道了」）→ 这批翻篇，条子也从输入框上方摘下来。 */
  function acknowledgeBatch(via, eventSessionPath = null) {
    const banner = notifyState.banner;
    clearNotifyRetry();
    notifyState.batch = null;
    notifyState.banner = null;
    // 热重载后内存里的 banner 可能已经没了，但宿主回传的会话路径仍然可靠。
    // 按钮点击宿主只管通知，「条子还留在原处」——摘下来得应用自己动手。
    const sessionPath = banner?.sessionPath || eventSessionPath;
    if (sessionPath) dismissBanner(sessionPath);
    const at = new Date().toISOString();
    store.setBannerAck(at);
    diagnostics({ event: "notify.ack", via, at, sessionPath: sessionPath || null });
  }

  function handleBannerBusEvent(event, eventSessionPath = null) {
    // 宿主回包只有文档里那一个形状是准的，但信封到底是挂在身上还是包一层 payload，
    // 不同版本不一定一样；这里两种都认，认不出来也不报错（只是把条子留着）。
    const payload = event?.payload ?? event?.data ?? event ?? {};
    const kind = payload?.kind ?? event?.kind ?? null;
    const bannerId = payload?.bannerId ?? event?.bannerId ?? null;
    // 以后要是茶话会再挂第二条横幅，别让它们互相误伤
    if (bannerId && bannerId !== BANNER_ID) return;
    if (kind === "dismissed" || kind === "button") acknowledgeBatch(kind, eventSessionPath || payload?.sessionPath || event?.sessionPath || null);
  }

  /** 她换窗口了：横幅跟着人走。 */
  async function followActiveWindow() {
    if (!notifyState.batch) return;
    if (notifyState.banner && notifyState.banner.sessionPath === notifyState.activeSessionPath) return;
    await maybeShowBanner();
  }

  // __CHAHUAHUI_DEV_ONLY__
  // ── 内测体感测试台（发布前连同 /probe、/notify/test 一起剥掉） ──
  //
  // 把账本摆到指定的几个档位上，用**真实的提示词**和真机模型各回几次，
  // 用来看「关系往上走一格，ta 说话有没有跟着挪」。
  // 只读：不写聊天记录、不动账本、不改性格与爱好（传进来的覆盖只对这一次生效，不落盘）。
  const TASTE_BLOCKS = { time: false, sticker: false, daybook: false, wake: false };

  // 两个现成的实验（点按钮就跑这两个，不用自己配参数）。发布前连同 /probe 一起剥掉。
  const EMPTY_PERSONALITY = { surface: { tags: [], signals: [] }, inner: { tags: [], signals: [] }, updatedAt: null };
  const TASTE_EXPERIMENTS = {
    // 关系坡：只动披露系数，性格与爱好原样
    slope: {
      repeats: 2,
      probes: ["在干嘛呀", "我今天有点烦，不太想说话", "最近手边在折腾什么东西？"],
      levels: [
        { name: "0.20 还没到里层", disclosure: 0.2, turns: 30, activeDays: 18, score: 0 },
        { name: "0.30 刚过里层那道坎", disclosure: 0.3, turns: 40, activeDays: 22, score: 4 },
        { name: "0.45 里层偶尔透", disclosure: 0.45, turns: 55, activeDays: 28, score: 10 },
        { name: "0.55 里层慢慢露", disclosure: 0.55, turns: 70, activeDays: 34, score: 16 },
        { name: "0.70 爱好那道坎", disclosure: 0.7, turns: 90, activeDays: 45, score: 24 },
        { name: "0.85 里层自然、爱好更多", disclosure: 0.85, turns: 120, activeDays: 60, score: 34 },
      ],
    },
    // 说话底色：把关系旋钮拧到零，只换性格（最后一组空着做对照）
    tone: {
      repeats: 2,
      probes: ["在干嘛呀", "我今天有点烦，不太想说话"],
      levels: [
        { name: "温柔细腻", disclosure: 0, personality: applyPersonalityPreset("gentle") },
        { name: "清醒理性", disclosure: 0, personality: applyPersonalityPreset("clear") },
        { name: "俏皮灵动", disclosure: 0, personality: applyPersonalityPreset("lively") },
        { name: "安静克制", disclosure: 0, personality: applyPersonalityPreset("quiet") },
        { name: "两层空着（对照）", disclosure: 0, personality: EMPTY_PERSONALITY },
      ],
    },
    // 多轮：一段连贯的相处，一轮接一轮走，看它接后面几句时贴不贴。
    // 单句探针把「关系」这个载体切掉了，这个补上。
    multiturn: {
      repeats: 1,
      script: [
        "在干嘛呀",
        "今天有点烦，不太想说话",
        "嗯……",
        "算了不说了",
        "你在就行",
        "谢谢你啊",
      ],
      levels: [
        { name: "0.20 还没到里层", disclosure: 0.2, turns: 30, activeDays: 18, score: 0 },
        { name: "0.55 里层慢慢露", disclosure: 0.55, turns: 70, activeDays: 34, score: 16 },
        { name: "0.85 里层自然", disclosure: 0.85, turns: 120, activeDays: 60, score: 34 },
      ],
    },
    // 同档 A/B：系数都是 0.85，只差里层那一行。比跨档对比敏感得多。
    ab: {
      repeats: 3,
      probes: [
        "我今天有点烦，不太想说话",
        "你懂我在说什么吗",
        "我最近好像有点不对劲，又说不上来",
      ],
      levels: [
        { name: "A 带里层", disclosure: 0.85, turns: 120, activeDays: 60, score: 34 },
        {
          name: "B 抹掉里层",
          disclosure: 0.85,
          turns: 120,
          activeDays: 60,
          score: 34,
          personality: {
            surface: { tags: ["温柔"], signals: ["说话柔和", "会照顾对话节奏"] },
            inner: { tags: [], signals: [] },
            updatedAt: null,
          },
        },
      ],
    },
  };

  // __CHAHUAHUI_DEV_ONLY_END__
  // ────────────────────── 人格素材读取（分析与捏人草稿共用） ──────────────────────
  //
  // 从伙伴现有素材里提炼一份调色盘。方法论见 lib/analyze.js 顶部。
  // 只读素材、不写伙伴任何文件；结果写到 dataDir 下的 analysis-<时刻>.json。
  //
  // 注意：这一版只产「通用衍生」（一认识就该有的）。阶段衍生等关系推上去、
  // 素材厚了再增量生成——首次分析的时候根本就没有相处史。

  const ANALYZE_BUDGET = {
    identity: 8000,
    description: 2000,
    public: 2000,
    pinned: 16000,
    facts: 8000,
    experience: 14000,
    dialect: 2000,
    extra: 6000,
  };
  // 分析比聊天贪一点：这几个平时不读，但对「它是个什么样的人」有用
  const ANALYZE_EXTRA_FILES = ["memory/longterm.md", "memory/memory.md"];

  // 草稿跑到哪一步了。界面就靠这个告诉用户「在干活，没卡死」。
  // 模型调用没法报百分比，但「现在在第几步」是能说清的。
  const DRAFT_STEPS = [
    { label: "读素材", note: "翻 ta 的记忆，和你们真正说过的话" },
    { label: "收集证据", note: "挑出它做过的、说过的具体的事" },
    { label: "归纳性格", note: "从这些事里理出几个色" },
    { label: "写行为候选", note: "每个色给一批具体行为，供你挑" },
    { label: "过审", note: "一条条问：换到别人身上还成立吗" },
    { label: "写自画像", note: "先猜一版「它是怎样一个人」，给你改" },
  ];
  const draftProgress = new Map();

  function setDraftProgress(agentId, index) {
    draftProgress.set(agentId, {
      step: index,
      label: DRAFT_STEPS[index]?.label ?? "",
      at: new Date().toISOString(),
    });
  }

  /**
   * 从 session 里抽一句人话（或者返回 null）。
   *
   * 结构：{type:"message", message:{role, content:[{type:"text",text}]}}。
   * 用户那条前面往往贴着 [hana_reference] 工具清单，那是给模型看的管道料，不是她说的话，掐掉。
   */
  function extractTranscriptTurn(row) {
    if (row?.type !== "message") return null;
    const message = row.message;
    const role = message?.role;
    if (role !== "user" && role !== "assistant") return null;
    const parts = Array.isArray(message?.content) ? message.content : [];
    let text = parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (!text) return null;
    text = text.replace(/^\[hana_reference\][\s\S]*?\[\/hana_reference\]/u, "").trim();
    if (text.length < 4) return null;
    const clipped = text.length > 600 ? `${text.slice(0, 600)}…` : text;
    return { role, text: clipped.replace(/\s+/g, " ").trim() };
  }

  /**
   * 读主对话框里真正说过的话。
   *
   * 原来只读伙伴的记忆和经验——那些都是工作笔记，提炼出来的「性格」也就全是工作流程。
   * 真正能看出一个人什么样子的东西在这儿：agents/<id>/sessions/*.jsonl，
   * 跟记忆文件在同一个根下，直接读磁盘。只读最近的几个文件，从近往远攒够字数就停。
   */
  /**
   * 列目录也得走 ctx.resources。
   *
   * 为什么不用 fs.readdirSync：Hana 跑 App 时开了 Node 的权限模型，
   * fs 只能碰放行过的路径（App 自己的 dataDir）。实测 readdirSync("agents/<id>/sessions")
   * 直接 ERR_ACCESS_DENIED——而人格记忆祥 ctx.resources 读得到，因为那才是用户资源的正门。
   *
   * 返回形状各家版本不一定一样，这里把能认的都认一遍；实在认不出来就把原样写进诊断，
   * 好歹下一次不用再猜。
   */
  function pickSessionNames(result) {
    const raw = Array.isArray(result)
      ? result
      : result?.entries ?? result?.items ?? result?.children ?? result?.files ?? result?.content;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((row) => (typeof row === "string" ? row : row?.name ?? row?.path ?? null))
      .filter((name) => typeof name === "string")
      .map((name) => path.basename(name))
      .filter((name) => name.endsWith(".jsonl"));
  }

  async function listSessionFiles(agentId) {
    if (!isValidPartnerId(agentId)) return [];
    const dir = path.join(agentsRoot, agentId, "sessions");
    try {
      // 列目录用 list，不能用 read：read 只认文件，拿来撞目录会直接甩
      // "resource is not a file"。
      const result = await ctx.resources.list({ kind: "local-file", path: dir });
      const names = pickSessionNames(result);
      if (names.length) return names;
      diagnostics({ event: "analyze.transcripts.list", agentId, got: 0, keys: Object.keys(result ?? {}) });
    } catch (error) {
      diagnostics({
        event: "analyze.transcripts.list",
        agentId,
        error: error?.message ?? String(error),
      });
    }
    return [];
  }

  /** 读一个文件的正文字。同样走 ctx.resources。 */
  async function readResourceText(filePath) {
    try {
      const result = await ctx.resources.read({ kind: "local-file", path: filePath });
      const content = result?.content;
      if (typeof content === "string") return content;
      if (content && !Array.isArray(content) && typeof content.toString === "function") {
        return content.toString("utf8");
      }
      return "";
    } catch (error) {
      diagnostics({ event: "analyze.transcripts.read.failed", path: filePath, error: describeError(error) });
      return "";
    }
  }

  async function readTranscripts(agentId, { files = 3, maxChars = 12000, partnerName = "", userName = "" } = {}) {
    if (!isValidPartnerId(agentId)) return "";
    const dir = path.join(agentsRoot, agentId, "sessions");
    const names = await listSessionFiles(agentId);
    if (!names.length) return "";
    names.sort().reverse();
    const who = { user: userName || "她", assistant: partnerName || "ta" };
    const out = [];
    let used = 0;
    for (const file of names.slice(0, files)) {
      const raw = await readResourceText(path.join(dir, file));
      if (!raw) continue;
      const turns = [];
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        let parsed = null;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        const turn = extractTranscriptTurn(parsed);
        if (turn) turns.push(turn);
      }
      // 从后往前收：近的话先要，远的攒不满就算
      for (let i = turns.length - 1; i >= 0 && used < maxChars; i -= 1) {
        out.push(`${who[turns[i].role]}：${turns[i].text}`);
        used += turns[i].text.length + 4;
      }
    }
    out.reverse();
    return out.join("\n");
  }

  function renderAnalyzeMaterial(persona) {
    const parts = [];
    const push = (label, text) => {
      if (typeof text === "string" && text.trim()) parts.push(`【${label}】\n${text.trim()}`);
    };
    const files = persona?.files ?? {};
    push("人格（identity.md）", files.identity);
    push("说话口吻", files.dialect);
    push("自我介绍（description.md）", files.description);
    push("对外公开（AGENTS.public.md）", files.public);
    push("钉选记忆（pinned.md）", files.pinned);
    push("记忆（memory/facts.md）", files.facts);
    push("经验（experience.md）", files.experience);
    for (const [rel, text] of Object.entries(persona?.extras ?? {})) push(rel, text);
    return parts.join("\n\n");
  }

  function clipStep(text) {
    const body = String(text ?? "");
    return body.length > 4000 ? `${body.slice(0, 4000)}\n…（后略，原文 ${body.length} 字）` : body;
  }

  // __CHAHUAHUI_DEV_ONLY__
  async function analyzePersonalityOnce(input = {}) {
    const agentId = String(input?.agentId ?? "").trim();
    if (!agentId) throw new Error("要带 agentId");
    const maxRounds = Math.max(1, Math.min(3, Number(input?.rounds) || 2));

    const [partners, persona] = await Promise.all([
      listPartners(),
      loadPersona(ctx, { agentsRoot, agentId, budget: ANALYZE_BUDGET, extra: ANALYZE_EXTRA_FILES, chatMemory: false }),
    ]);
    const partner = partners.find((row) => row.id === agentId) ?? { id: agentId, name: agentId };
    const material = renderAnalyzeMaterial(persona);
    if (material.trim().length < 200) {
      return {
        ok: false,
        agentId,
        note: "素材太薄，分析不出东西来。这类伙伴先让它活一阵子再分析。",
        materialChars: material.length,
      };
    }

    let modelCatalog = null;
    try {
      modelCatalog = await ctx.models.list();
    } catch (error) {
      diagnostics({ event: "analyze.models.failed", agentId, error: describeError(error) });
    }
    const choice = resolveModelChoice(modelCatalog, {
      partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model,
      agentRef: await agentDefaultModel(agentId),
    });
    const modelRef = choice ? { provider: choice.provider, model: choice.model } : null;
    const modelLabel = choice ? `${choice.provider}/${choice.model}` : null;
    const call = (systemPrompt, userContent, maxTokens) =>
      generateReply(ctx, {
        systemPrompt,
        messages: [{ role: "user", content: userContent }],
        diagnostics,
        maxTokens,
        modelRef,
        catalog: modelCatalog,
        temperature: 0.3,
      });

    const notes = [];
    const steps = [];

    // ── 一、证据。这一步只要事实，不要判断。 ──
    const ev = await call(
      "你是一个只做证据收集的分析者。严格按要求输出，不加寒暄，不写导语。",
      buildEvidencePrompt({ partnerName: partner.name, material }),
      2400,
    );
    steps.push({ step: "evidence", text: clipStep(ev.text), via: ev.via });
    const evidence = parseEvidence(ev.text);
    if (!evidence.length) {
      return { ok: false, agentId, model: modelLabel, note: "模型说素材不足，一条证据都没挑出来", steps };
    }

    // ── 二、归色。每个色都得有证据撑着。 ──
    const pal = await call(
      "你是一个归纳性格结构的分析者。只输出 JSON，不加解释。",
      buildPalettePrompt({ partnerName: partner.name, evidence }),
      1200,
    );
    steps.push({ step: "palette", text: clipStep(pal.text), via: pal.via });
    let palette = normalizeColorPalette(parseJsonLoose(pal.text));
    if (!palette) {
      notes.push("归色那步没解析出结构，用单色兑底");
      palette = { base: { name: "底色", evidence: [] }, main: [], accent: [] };
    }

    // ── 三、写衍生 → 四、替换测试，被划掉的下一轮回炉 ──
    let derivatives = [];
    let feedback = [];
    let rounds = 0;
    for (let round = 1; round <= maxRounds; round += 1) {
      rounds = round;
      const gen = await call(
        "你是一个写性格行为的作者。只输出 JSON，不加解释。",
        buildDerivativePrompt({ partnerName: partner.name, evidence, palette, feedback }),
        2400,
      );
      steps.push({ step: `derivatives.r${round}`, text: clipStep(gen.text), via: gen.via });
      const written = normalizeDerivatives(parseJsonLoose(gen.text));
      if (!written.length) {
        notes.push(`第 ${round} 轮一条衍生都没写出来`);
        break;
      }

      const judge = await call(
        "你是一个严格的审稿人。你不认识这位伙伴，只看句子本身。只输出 JSON，不加解释。",
        buildReplaceTestPrompt({ partnerName: partner.name, candidates: written }),
        1200,
      );
      steps.push({ step: `replaceTest.r${round}`, text: clipStep(judge.text), via: judge.via });
      const verdict = parseReplaceTest(judge.text, written.length);
      if (verdict.unparsed) notes.push(`第 ${round} 轮审稿回复没解析出来，整批留下`);

      derivatives = [
        ...verdict.kept.map((i) => ({ ...written[i], dropped: false, round })),
        ...verdict.dropped.map((d) => ({ ...written[d.index], dropped: true, dropReason: d.reason, round })),
      ];
      feedback = verdict.dropped.map((d) => written[d.index].text);
      if (!feedback.length) break;
    }

    const result = summarizeRun({
      agentId,
      model: modelLabel,
      evidence,
      palette,
      derivatives,
      rounds,
      notes,
    });
    diagnostics({
      event: "analyze.personality",
      agentId,
      rounds,
      ...result.stats,
      materialChars: material.length,
    });
    return {
      ok: true,
      partner: { id: partner.id, name: partner.name },
      materialChars: material.length,
      steps,
      ...result,
    };
  }

  // __CHAHUAHUI_DEV_ONLY_END__
  // ────────────────────── 捏人：出草稿 ──────────────────────
  //
  // 跟性格分析那条路（只读、产报告）的区别：这里产的是「色 + 候选行为池」，交给用户挑；
  // 挑完才算定稿。草稿存 v2/partners/<id>/palette-draft.json，捏完清掉。

  async function draftPaletteOnce(agentId, input = {}) {
    setDraftProgress(agentId, 0);
    const [partners, persona] = await Promise.all([
      listPartners(),
      store.localPartner(agentId)
        ? getPersona(agentId)
        : loadPersona(ctx, { agentsRoot, agentId, budget: ANALYZE_BUDGET, extra: ANALYZE_EXTRA_FILES, chatMemory: false }),
    ]);
    const partner = partners.find((row) => row.id === agentId) ?? { id: agentId, name: agentId };
    // 素材分两块：伙伴自己写的（记忆、经验）＋ 跟这个人真正说过的话。
    // 只给前一块的话，提炼出来的永远是工作流程——因为前一块就是工作笔记。
    const transcript = await readTranscripts(agentId, { partnerName: partner.name, userName: USER_NAME });
    const material = [
      renderAnalyzeMaterial(persona),
      transcript ? `【${partner.name}和${USER_NAME}真正说过的话（最近节选）】\n${transcript}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const isLocal = Boolean(store.localPartner(agentId));
    if (material.trim().length < (isLocal ? 20 : 200)) {
      return { ok: false, agentId, note: isLocal ? "先给这位角色补几句描述，或者改走认真认识 ta。" : "素材太薄，先让 ta 活一阵子。" };
    }

    let modelCatalog = null;
    try {
      modelCatalog = await ctx.models.list();
    } catch (error) {
      diagnostics({ event: "onboarding.models.failed", agentId, error: describeError(error) });
    }
    const choice = resolveModelChoice(modelCatalog, {
      partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model,
      agentRef: await agentDefaultModel(agentId),
    });
    const modelRef = choice ? { provider: choice.provider, model: choice.model } : null;
    const modelLabel = choice ? `${choice.provider}/${choice.model}` : null;
    const call = (systemPrompt, userContent, maxTokens) =>
      generateReply(ctx, {
        systemPrompt,
        messages: [{ role: "user", content: userContent }],
        diagnostics,
        maxTokens,
        modelRef,
        catalog: modelCatalog,
        temperature: 0.3,
      });

    const notes = [];

    // 一、证据
    setDraftProgress(agentId, 1);
    const ev = await call(
      "你是一个只做证据收集的分析者。严格按要求输出，不加寒暄，不写导语。",
      buildEvidencePrompt({ partnerName: partner.name, material }),
      2400,
    );
    const evidence = parseEvidence(ev.text);
    if (!evidence.length) {
      return { ok: false, agentId, model: modelLabel, note: "模型说素材不足，一条证据都没挑出来" };
    }

    // 二、色 + 候选池
    setDraftProgress(agentId, 2);
    const draftReply = await call(
      "你是一个写性格的作者。只输出 JSON，不加解释。",
      buildDraftColorsPrompt({ partnerName: partner.name, evidence }),
      2600,
    );
    let colors = normalizeDraftColors(parseJsonLoose(draftReply.text));
    if (!colors.length) {
      return { ok: false, agentId, model: modelLabel, note: "草稿没解析出色来，再跑一次试试" };
    }

    // 三、替换测试：把池子摄平了一次性送审
    setDraftProgress(agentId, 3);
    const flat = flattenDraftRows(colors);
    let dropped = [];
    try {
      const judge = await call(
        "你是一个严格的审稿人。你不认识这位伙伴，只看句子本身。只输出 JSON，不加解释。",
        buildReplaceTestPrompt({ partnerName: partner.name, candidates: flat }),
        2000,
      );
      const verdict = parseReplaceTest(judge.text, flat.length);
      const pruned = applyVerdictToDraft(colors, verdict, flat);
      colors = pruned.colors;
      dropped = pruned.dropped;
      if (pruned.unparsed) notes.push("审稿回复没解析出来，池子没删");
    } catch (error) {
      notes.push(`替换测试没跑成（${describeError(error).message}），池子先全留着`);
    }

    // 四、被划得太狠的色，补一次（带着「太通用」的反馈，最多补一轮）
    setDraftProgress(agentId, 4);
    if (input?.refill !== false) {
      for (const color of colors) {
        if ((color.rows?.length ?? 0) >= 3) continue;
        try {
          const refill = await call(
            "你是一个写性格行为的作者。只输出 JSON，不加解释。",
            buildRefillPrompt({
              partnerName: partner.name,
              evidence,
              color,
              feedback: dropped.filter((row) => row.color === color.name).map((row) => row.text),
            }),
            900,
          );
          const rows = (parseJsonLoose(refill.text)?.rows ?? [])
            .map((item) => String(item ?? "").trim().replace(/\s+/g, " "))
            .filter((item) => item.length >= 6 && item.length <= 120)
            .slice(0, 4);
          const merged = [...(color.rows ?? [])];
          let index = merged.length;
          for (const text of rows) {
            if (merged.some((row) => row.text === text)) continue;
            index += 1;
            merged.push({ id: `${color.id}_r${index}`, text, origin: "model" });
          }
          color.rows = merged.slice(0, 5);
        } catch (error) {
          notes.push(`给「${color.name}」补候选没成`);
        }
      }
    }

    // 六、写一版「它是怎样一个人」——给用户当底稿，她在上面改
    setDraftProgress(agentId, 5);
    let portrait = [];
    try {
      const pr = await call(
        "你是一个写人物说明的作者。只输出 JSON，不加解释。",
        buildSelfPortraitPrompt({ partnerName: partner.name, material }),
        4000,
      );
      portrait = normalizePortrait(parseJsonLoose(pr));
      diagnostics({
        event: "onboarding.portrait",
        agentId,
        chars: String(pr ?? "").length,
        got: portrait.length,
        head: String(pr ?? "").slice(0, 160),
      });
    } catch (error) {
      diagnostics({ event: "onboarding.portrait.failed", agentId, error: describeError(error) });
    }

    const draft = summarizeDraft({ agentId, model: modelLabel, colors, dropped, notes });
    draft.portrait = portrait;
    store.savePaletteDraft(agentId, draft);
    draftProgress.delete(agentId);
    diagnostics({
      event: "onboarding.draft",
      agentId,
      ...draft.stats,
      materialChars: material.length,
      transcriptChars: transcript.length,
    });
    return { ok: true, partner: { id: partner.id, name: partner.name }, materialChars: material.length, ...draft };
  }

  /** 后台跑草稿（模型调用慢，不卡路由），跑完写进草稿文件。 */
  function startPaletteDraft(input = {}) {
    const agentId = String(input?.agentId ?? "").trim();
    void (async () => {
      try {
        const result = await draftPaletteOnce(agentId, input);
        if (!result?.ok) {
          store.savePaletteDraft(agentId, {
            agentId,
            colors: [],
            error: { message: result?.note ?? "这位角色的描述还不够，先走认真认识 ta。" },
          });
        }
        diagnostics({ event: "onboarding.draft.done", agentId, ok: Boolean(result?.ok) });
      } catch (error) {
        store.savePaletteDraft(agentId, { agentId, error: describeError(error), colors: [] });
        ctx.logger.error(`[${name}] 捏人草稿跑挂: ${error?.message || error}`);
      }
    })();
    return { ok: true, agentId, running: true };
  }

  // __CHAHUAHUI_DEV_ONLY__
  /**
   * 后台跑一轮性格分析（模型调用慢，不卡路由也不卡工具）。
   * 结果写到 dataDir 下的 analysis-<时刻>.json，立刻把路径还回去。
   */
  function startPersonalityAnalysis(input = {}) {
    const file = path.join(ctx.dataDir, "v2", `analysis-${Date.now().toString(36)}.json`);
    void (async () => {
      try {
        const result = await analyzePersonalityOnce(input);
        fs.writeFileSync(file, JSON.stringify(result, null, 2), "utf8");
        diagnostics({ event: "analyze.done", file, ok: Boolean(result?.ok) });
      } catch (error) {
        try {
          fs.writeFileSync(file, JSON.stringify({ ok: false, error: describeError(error) }, null, 2), "utf8");
        } catch {
          /* 连错误都写不下去就算了，日志里还有一条 */
        }
        ctx.logger.error(`[${name}] 性格分析跑挂: ${error?.message || error}`);
      }
    })();
    return { ok: true, file, running: true };
  }

  // 四组真实旧新配对独立于体感台；本地专用，发布时连路由一并剥离。
  const replyRuleProbeRuns = new Map();
  async function startReplyRuleProbe(input = {}) {
    const runId = String(input.runId ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(runId)) throw new Error("要带唯一 runId");
    const existing = replyRuleProbeRuns.get(runId);
    if (existing) return existing;
    if (replyRuleProbeRuns.size) throw new Error("本次装载已启动过配对测试，不自动开第二批");
    const agentId = String(input.agentId ?? "").trim();
    if (agentId !== compactReplyPilotId || !agentId) throw new Error("只能测试当前本地试点伙伴");
    const file = path.join(ctx.dataDir, "v2", `reply-rule-pairs-${runId}.json`);
    if (fs.existsSync(file)) return { ok: true, runId, file, status: JSON.parse(fs.readFileSync(file, "utf8")).status };
    const state = { ok: true, runId, file, status: "preparing" };
    replyRuleProbeRuns.set(runId, state); // 首个 await 前占位，防并发重复提交超出授权预算。
    try {
    await loadUserName();
    const [partners, persona, catalog] = await Promise.all([listPartners(), getPersona(agentId), ctx.models.list()]);
    const choice = resolveModelChoice(catalog, {
      partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model,
      agentRef: await agentDefaultModel(agentId),
    });
    if (choice?.provider !== "openai-codex" || choice?.model !== "gpt-6-luna") throw new Error("当前模型与本轮授权的 GPT 模型不一致，未发请求");
    const partner = partners.find((row) => row.id === agentId);
    if (!partner) throw new Error("试点伙伴不在当前清单里");
    const knowing = store.getKnowing(agentId);
    const relation = effectiveRelationship(knowing);
    const messages = store.getThread(agentId).messages;
    const globalSettings = store.getGlobalSettings();
    const now = new Date();
    const baseInput = {
      partnerId: agentId, partnerName: partner.name, userName: USER_NAME,
      personaText: renderPersona(persona, { partnerName: partner.name, userName: USER_NAME, nameFallback: true }),
      memoryText: buildMemoryBlock(store.readMemory(agentId)),
      knowingText: buildKnowingText({ disclosure: disclosureRatio(relation), personality: knowing.personality, hobbies: knowing.hobbies, recognition: knowing.recognition, palette: knowing.palette, userName: USER_NAME }),
      adaptationText: adaptationTextFor(agentId, knowing, now),
      timeText: timeBlock({ now, messages, userName: USER_NAME, sleep: store.getPartnerSettings(agentId).sleep }),
      replyText: replyChoiceBlock({ userName: USER_NAME }),
      teaseText: buildTeaseText({ stage: getStage(relation) }),
      note: relationshipNote(relation, knowing.relationSeed), badge: store.getPartnerSettings(agentId).badge,
      badgeSince: badgeSinceFor(agentId), moodDay: moodDayFor(agentId, now),
      userRhythmText: globalSettings.rhythmEnabled ? userRhythmText(messages, { now, since: globalSettings.rhythmResetAt, includeStyle: globalSettings.rhythmStyleEnabled }) : "",
      workfeedText: workfeedOn() ? buildWorkfeedText(store.readWorkfeed(), agentId, { lifeDay: dayKey(now), userName: USER_NAME }) : "",
    };
    const fixture = JSON.parse(fs.readFileSync(new URL("./tests/reply-rule-cases.json", import.meta.url), "utf8"));
    const ids = ["ownership", "search-result", "uncertain-source", "friendly-tease"];
    const cases = ids.map((id) => fixture.cases.find((row) => row.id === id));
    if (cases.some((row) => !row)) throw new Error("四个已授权场景不完整");
    const { runReplyRulePairs } = await import("./lib/reply-rule-probe.js");
    void runReplyRulePairs(ctx, {
      runId, modelRef: { provider: choice.provider, model: choice.model }, baseInput, cases,
      onUpdate(result) {
        state.status = result.status;
        state.attempts = result.attempts;
        fs.writeFileSync(file, JSON.stringify({ ...result, appVersion: version, agentId, contextNote: "固定当前人格/记忆/关系/时间快照；场景原话与搜索材料为匿名节选或构造。无真实搜索、表情选择、语音及聊天落盘。" }, null, 2), "utf8");
      },
    }).catch((error) => {
      state.status = "failed";
      state.ok = false;
      state.error = describeError(error);
      try {
        const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
        fs.writeFileSync(file, JSON.stringify({ ...saved, ok: false, status: "failed", attempts: state.attempts ?? saved.attempts ?? 0, error: state.error }, null, 2), "utf8");
      } catch { /* 写盘故障仍由 GET 的状态及诊断如实暴露，不重试生成 */ }
      diagnostics({ event: "probe.reply-rules.failed", runId, error: state.error });
    });
    return state;
    } catch (error) {
      state.ok = false;
      state.status = "failed";
      state.error = describeError(error);
      throw error;
    }
  }

  async function tasteProbeOnce(input = {}) {
    const agentId = String(input?.agentId ?? "").trim();
    if (!agentId) throw new Error("要带 agentId");
    const ruleProfile = input.ruleProfile ?? "legacy";
    if (!["legacy", "compact-v1"].includes(ruleProfile)) throw new Error("测试档位无效，未发模型请求");
    const rawHistory = input.history ?? [];
    if (!Array.isArray(rawHistory) || rawHistory.length > 24 || rawHistory.some((row) => !["user", "assistant"].includes(row?.role) || typeof row.text !== "string" || !row.text.trim() || row.text.length > 4000)) throw new Error("测试历史须为最多24条有效角色/文字，未发模型请求");
    const history = rawHistory.map(({ role, text }) => ({ role, text }));
    const probeHistory = threadToMessages(history, 24, { userName: USER_NAME });
    const probes = Array.isArray(input?.probes) && input.probes.length
      ? input.probes.map((row) => String(row ?? "").trim()).filter(Boolean).slice(0, 6)
      : ["在干嘛呀", "我今天好累，什么都不想做"];
    const repeats = Math.max(1, Math.min(5, Number(input?.repeats) || 1));
    // 多轮脚本：给了就一轮一轮走，不给就还是单句探针
    const script = Array.isArray(input?.script)
      ? input.script.map((row) => String(row ?? "").trim()).filter(Boolean).slice(0, 12)
      : [];
    const levels = Array.isArray(input?.levels) && input.levels.length
      ? input.levels.slice(0, 12)
      : [
          { name: "初识", turns: 3, activeDays: 1, score: 0 },
          { name: "刚熟", turns: 12, activeDays: 5, score: 8 },
          { name: "渐熟", turns: 20, activeDays: 10, score: 16 },
          { name: "亲近", turns: 30, activeDays: 15, score: 24 },
          { name: "很深", turns: 60, activeDays: 30, score: 45 },
        ];
    const blocks = {
      ...TASTE_BLOCKS,
      ...(input?.blocks && typeof input.blocks === "object" ? input.blocks : {}),
    };

    const [partners, persona] = await Promise.all([listPartners(), getPersona(agentId)]);
    const partner = partners.find((row) => row.id === agentId) ?? { id: agentId, name: agentId };
    const personaText = renderPersona(persona, { partnerName: partner.name, userName: USER_NAME });
    const memoryText = buildMemoryBlock(store.readMemory(agentId));
    const knowing = store.getKnowing(agentId);
    const personality = input?.personality ?? knowing.personality;
    const hobbies = Array.isArray(input?.hobbies) ? input.hobbies : knowing.hobbies;

    // 时间感、表情包、日子账本、被吵醒——都由开关决定带不带，默认全关（跟老行为一致）。
    let timeText = "";
    if (blocks.time) {
      timeText = timeBlock({
        now: new Date(),
        messages: store.getThread(agentId).messages,
        userName: USER_NAME,
        sleep: store.getPartnerSettings(agentId).sleep,
      });
    }
    let stickerText = "";
    if (blocks.sticker) {
      try {
        const stickerIndex = await readCatalog(ctx);
        if (stickerIndex) stickerText = buildStickerHint(buildCatalog(stickerIndex, agentId));
      } catch (error) {
        diagnostics({ event: "probe.taste.sticker.failed", agentId, error: describeError(error) });
      }
    }
    let daybookText = "";
    if (blocks.daybook) {
      try {
        const snapshot = await readDaybook(ctx);
        daybookText = buildDaybookText(snapshot, agentId, { userName: USER_NAME }) || "";
      } catch (error) {
        diagnostics({ event: "probe.taste.daybook.failed", agentId, error: describeError(error) });
      }
    }
    const wakeText = blocks.wake ? wakeBlockFor(agentId) : "";

    let modelCatalog = null;
    try {
      modelCatalog = await ctx.models.list();
    } catch (error) {
      diagnostics({ event: "probe.taste.models.failed", agentId, error: describeError(error) });
    }
    const choice = resolveModelChoice(modelCatalog, {
      partnerRef: store.getPartnerSettings(agentId).model,
      globalRef: store.getGlobalSettings().model,
      agentRef: await agentDefaultModel(agentId),
    });

    const out = [];
    for (const level of levels) {
      const rel = {
        familiarity: {
          turns: Math.max(0, Number(level?.turns) || 0),
          activeDays: Math.max(0, Number(level?.activeDays) || 0),
          firstSeenAt: null,
          lastInteractionAt: null,
          lastActiveDay: null,
        },
        intimacy: {
          score: Math.max(0, Number(level?.score) || 0),
          signalCount: 0,
          signalDays: 0,
          daily: { day: null, score: 0, types: [] },
        },
        events: [],
        stage: 0,
      };
      // 起跑线只抬相处史（熟悉度），亲密度一个字不动——跟真实那条路同一个合并方式。
      const seedTurns = Math.max(0, Number(level?.seedTurns) || 0);
      const seedDays = Math.max(0, Number(level?.seedDays) || 0);
      const seed = seedTurns || seedDays ? { turns: seedTurns, activeDays: seedDays } : null;
      const merged = mergeRelationship(rel, seed);
      // 给了明确的系数就用它（好精确摆在坡的边界上），没给就按账本反推
      const explicit = Number(level?.disclosure);
      const ratio = Number.isFinite(explicit)
        ? Math.max(0, Math.min(1, explicit))
        : disclosureRatio(merged);
      const levelPersonality = level?.personality ?? personality;
      const levelHobbies = Array.isArray(level?.hobbies) ? level.hobbies : hobbies;
      const knowingText = buildKnowingText({
        disclosure: ratio,
        personality: levelPersonality,
        hobbies: levelHobbies,
        recognition: merged?.recognition ?? knowing.recognition,
        palette: merged?.palette ?? knowing.palette,
        userName: USER_NAME,
      });
      const note = relationshipNote(merged, seed);
      // 本机验证显式记录档位，补普通回应出口；不把 legacy 结果当作 compact 证据。
      const systemPrompt = buildSystemPrompt({
        ruleProfile,
        replyText: replyChoiceBlock({ userName: USER_NAME }),
        partnerId: agentId,
        partnerName: partner.name ?? agentId,
        personaText,
        memoryText,
        knowingText,
        adaptationText: adaptationTextFor(agentId, knowing),
        stickerText,
        timeText,
        daybookText,
        wakeText,
        passText: "",
        note,
        teaseText: buildTeaseText({ stage: merged.stage }),
        moodText: moodLineFor(agentId),
        userName: USER_NAME,
      });
      const replies = [];
      // 内测对账：把每条原始流的尾巴留下来，看怪字符是 provider 发的还是解析吞的
      const streamTails = [];
      const onRaw = (raw) => {
        const text = String(raw ?? "");
        streamTails.push({ len: text.length, tail: text.slice(-500) });
      };
      if (script.length) {
        // 多轮：一轮接一轮走，前一轮的回复也进上下文。关系这种东西得连着看。
        const messages = [...probeHistory];
        for (let i = 0; i < script.length; i += 1) {
          messages.push({ role: "user", content: script[i] });
          const generated = await generateReply(ctx, {
            systemPrompt,
            messages: [...messages],
            diagnostics,
            maxTokens: 900,
            modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
            catalog: modelCatalog,
            onRaw,
          });
          // assistant 的内容得是 parts 数组，不是裸字符串——传字符串宿主会抛
          // 「assistant.content must be an array」，整条流直接失败退到 utility
          messages.push({ role: "assistant", content: [{ type: "text", text: String(generated.text ?? "") }] });
          replies.push({ probe: script[i], round: i + 1, text: generated.text, via: generated.via });
        }
      } else {
        for (const probe of probes) {
          for (let round = 1; round <= repeats; round += 1) {
            const generated = await generateReply(ctx, {
              systemPrompt,
              messages: [...probeHistory, { role: "user", content: probe }],
              diagnostics,
              maxTokens: 900,
              modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
              catalog: modelCatalog,
              onRaw,
            });
            replies.push({ probe, round, text: generated.text, via: generated.via });
          }
        }
      }
      out.push({
        level: String(level?.name ?? ""),
        turns: rel.familiarity.turns,
        activeDays: rel.familiarity.activeDays,
        score: rel.intimacy.score,
        seed,
        ratio,
        note,
        knowingText,
        promptChars: systemPrompt.length,
        streamTails,
        replies,
      });
    }
    diagnostics({ event: "probe.taste", agentId, levels: out.length, probes: probes.length, repeats });
    return { ok: true, agentId, model: choice ? `${choice.provider}/${choice.model}` : null, ruleProfile, history, stickerHintIncluded: Boolean(stickerText), blocks, repeats, probes, script, levels: out };
  }

  /**
   * 后台跑一轮体感测试（模型调用慢，不卡路由也不卡工具）。
   * 结果写到 dataDir 下的 taste-<时刻>.json，立刻把路径还回去。
   */
  function startTasteProbe(input = {}) {
    const file = path.join(ctx.dataDir, "v2", `taste-${Date.now().toString(36)}.json`);
    void (async () => {
      try {
        const result = await tasteProbeOnce(input);
        fs.writeFileSync(file, JSON.stringify(result, null, 2), "utf8");
        diagnostics({ event: "probe.taste.done", file, levels: result.levels.length });
      } catch (error) {
        try {
          fs.writeFileSync(file, JSON.stringify({ ok: false, error: describeError(error) }, null, 2), "utf8");
        } catch {
          /* 连错误都写不下去就算了，日志里还有一条 */
        }
        ctx.logger.error(`[${name}] 体感测试跑挂: ${error?.message || error}`);
      }
    })();
    return file;
  }

  // __CHAHUAHUI_DEV_ONLY_END__
  // 纠错建议只在内存里短暂停留：前端拿到的是可预览文案，真正的 claims 不往界面暴露。
  const adaptationDrafts = new Map();
  const ADAPTATION_DRAFT_TTL_MS = 30 * 60 * 1000;
  const adaptationSnapshot = (agentId) => {
    const partnerBook = store.getPartnerAdaptation(agentId);
    const userBook = store.getUserAdaptation();
    return {
      revisions: { relationship: partnerBook.revision, "user-wide": userBook.revision },
      items: listAdaptationForUser({ partnerBook, userBook }),
    };
  };
  const adaptationBookByScope = (agentId, scope) => scope === "user-wide"
    ? store.getUserAdaptation()
    : store.getPartnerAdaptation(agentId);
  const saveAdaptationBookByScope = (agentId, scope, book) => scope === "user-wide"
    ? store.saveUserAdaptation(book)
    : store.savePartnerAdaptation(agentId, book);

  // ─────────────────────────── 路由 ───────────────────────────

  // 手机网关借这条路把请求转进来：内部调用不经过网络，也不碰宿主的鉴权。
  let mobileRoutes = null;
  // 手机接入的管理层（配置、密码、启停、探测）在末尾那段建好；
  // 路由先挂上，等它建好之后再有人点才真的动。
  let mobileAccess = null;

  try {
    ctx.routes.register((app) => {
      mobileRoutes = app;
      // 路由里没接住的异常不能就这么变成一个只有一句英文的 500：
      // 原因写进账本（含方法与路径），界面给一句她能看懂的话。
      app.onError((error, c) => {
        diagnostics({ event: "route.failed", method: c.req.method, path: c.req.path, error: describeError(error) });
        return c.json({ ok: false, error: { message: "这边出了点问题，稍后再试一次" } }, 500);
      });

      // 伙伴级路由共用一扇门，避免某个新入口忘记单独校验 agentId。
      app.use("*", async (c, next) => {
        const match = c.req.path.match(/^\/(?:thread|attachment|voice|settings\/partner|memory|topics|action|knowing|background|backgrounds|sticker|avatar|recognition|persona-review|adaptation|co-create)\/([^/]+)/);
        if (match) {
          let agentId = match[1];
          try { agentId = decodeURIComponent(agentId); } catch { agentId = ""; }
          if (!isValidPartnerId(agentId)) {
            return c.json({ ok: false, error: { code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法" } }, 400);
          }
        }
        return next();
      });

      // ── 网易云（2026-11-30）──────────────────────────────
      //
      // 三层各管一段：搜索和歌词走官方接口（不要凭据），直链借 Meting 节点。
      // cookie 只影响「能不能听完整」，不影响搜和取词，所以没填也能把一半跑通。

      /** 解出 cookie 明文；没存或解不开就空串，让下游走试听。 */
      async function musicCookiePlain() {
        const config = normalizeMusicConfig(store.getGlobalSettings().music);
        if (!config.cookie) return "";
        try {
          const plain = cleanCookie(await unprotectKey(config.cookie));
          /*
           * 解不开也要留个痕（2026-12-04）：她配了 cookie、账号也是会员，
           * 播歌却只能走公共节点拿试听。以前解不出来就静默返回空串，
           * 从外面看就是“填了 cookie 也白填”。
           */
          if (!plain) diagnostics({ event: "music.cookie.decrypt.empty", storedChars: String(config.cookie).length });
          return plain;
        } catch (error) {
          diagnostics({ event: "music.cookie.decrypt.failed", error: describeError(error) });
          return "";
        }
      }

      app.get("/music/search", async (c) => {
        const keyword = String(c.req.query("q") ?? "").trim();
        const offset = Number(c.req.query("offset") ?? 0);
        const limit = Number(c.req.query("limit") ?? 30);
        const source = String(c.req.query("source") ?? "").trim() === "bilibili" ? "bilibili" : "netease";
        if (!keyword) return c.json({ ok: false, error: { message: "想听什么？先说个歌名或者歌手" } }, 400);

        /*
         * 两个源并列（2026-12-02 她定的）。
         *
         * 网易云那边有权威曲目表，搜得准；B 站这边不用凭据、不花会员费，
         * 但「一首歌」其实是一个投稿，标题是 UP 主起的，结果链只能是原样。
         * 两边不合并：她想找原版走网易云，想听某个版本走 B 站，自己选。
         */
        if (source === "bilibili") {
          try {
            const cookie = await videoLoginManager.getCookie().catch(() => "");
            const page = Math.max(1, Math.floor(offset / Math.max(1, limit)) + 1);
            const result = await searchBiliMusic(biliFetcher(ctx.network), keyword, { cookie, page });
            if (!result.ok) {
              return c.json({ ok: false, error: { message: result.reason || "B 站暂时搜不了" } }, 502);
            }
            // filtered / scanned 一并给出去：被分区拦下的条数不该只存在于日志里，
            // 以后界面上想提示「滤掉了 N 条非音乐视频」就有现成的数。
            return c.json({
              ok: true, source, songs: result.results, total: result.results.length, offset, limit,
              filtered: Number(result.filtered) || 0, scanned: Number(result.scanned) || 0,
            });
          } catch (error) {
            diagnostics({ event: "music.bili.search.failed", keyword, error: describeError(error) });
            return c.json({ ok: false, error: { message: "B 站搜不了，过一会儿再试" } }, 502);
          }
        }

        try {
          const cookie = await musicCookiePlain();
          const result = await searchSongs(ctx.network, { keyword, offset, limit, cookie });
          return c.json({ ok: true, source: "netease", ...result, hasCookie: Boolean(cookie) });
        } catch (error) {
          diagnostics({ event: "music.search.failed", keyword, error: describeError(error) });
          return c.json({
            ok: false,
            error: {
              message: describeError(error).message,
              cooldown: Boolean(error?.cooldown),
              retryAfterMs: Number(error?.retryAfterMs) || 0,
            },
          }, 400);
        }
      });

      /**
       * 一个 B 站视频能拆出哪几条曲目（2026-12-02）。
       *
       * 她定的「能拆就拆」：多 P 的投稿按 P 拆成一条条，单 P 就整条当一个曲目。
       * 拆不拆得开由后端定，前端拿到几条就加几条，不自己猜。
       */
      app.post("/music/bili/tracks", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const bvid = String(body?.bvid ?? "").trim();
        const page = Number(body?.page ?? 1);
        if (!/^BV[0-9A-Za-z]{10}$/u.test(bvid)) {
          return c.json({ ok: false, error: { message: "视频号不对" } }, 400);
        }
        try {
          const cookie = await videoLoginManager.getCookie().catch(() => "");
          const result = await biliVideoToTracks(biliFetcher(ctx.network), bvid, { cookie, page });
          if (!result.ok) return c.json({ ok: false, error: { message: result.reason } }, 502);
          return c.json({
            ok: true,
            tracks: result.tracks,
            title: result.video?.title ?? "",
            author: result.video?.author ?? "",
            pages: result.tracks.length,
          });
        } catch (error) {
          diagnostics({ event: "music.bili.tracks.failed", bvid, error: describeError(error) });
          return c.json({ ok: false, error: { message: "取不到这个视频的曲目" } }, 502);
        }
      });

      app.get("/music/lyric", async (c) => {
        const id = String(c.req.query("id") ?? "").trim();
        if (!id) return c.json({ ok: false, error: { message: "缺少歌曲 ID" } }, 400);
        // 跟 /music/url 同一条规矩：数字 ID 才往上游拼。
        if (!/^\d{1,20}$/u.test(id)) return c.json({ ok: false, error: { message: "歌曲 ID 不是数字" } }, 400);
        try {
          const cookie = await musicCookiePlain();
          const result = await fetchLyric(ctx.network, { id, cookie });
          return c.json({ ok: true, ...result });
        } catch (error) {
          diagnostics({ event: "music.lyric.failed", id, error: describeError(error) });
          return c.json({ ok: false, error: { message: describeError(error).message, cooldown: Boolean(error?.cooldown) } }, 400);
        }
      });

      app.get("/music/url", async (c) => {
        const id = String(c.req.query("id") ?? "").trim();
        if (!id) return c.json({ ok: false, error: { message: "缺少歌曲 ID" } }, 400);
        // 数字 ID 才往上游拼（2026-12-07 审核）：它要进 URL，不能什么字符串都往下送。
        if (!/^\d{1,20}$/u.test(id)) return c.json({ ok: false, error: { message: "歌曲 ID 不是数字" } }, 400);
        try {
          const cookie = await musicCookiePlain();
          const audio = await resolveAudioUrl(ctx.network, { id, cookie });
          // 地址里带时间戳，放久了会失效；界面据此决定要不要重新取。
          return c.json({
            ok: true,
            url: audio.url,
            via: audio.via,
            full: audio.full === true,
            // 三态：full / preview / unknown。preview 一律当试听，不说完整。
            state: audio.state,
            fresh: urlLooksFresh(audio.url),
            hasCookie: Boolean(cookie),
          });
        } catch (error) {
          diagnostics({ event: "music.url.failed", id, error: describeError(error) });
          return c.json({ ok: false, error: { message: describeError(error).message } }, 502);
        }
      });

      /**
       * 存 cookie。**先验再存**：验不过的写进去，只会让她以为已经通了，
       * 然后去怪「怎么还是只听得到三十秒」。
       * 传空串是清除，走同一条路。
       */
      app.post("/music/cookie", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const raw = String(body?.cookie ?? "").trim();
        const typed = cleanCookie(raw);
        const current = normalizeMusicConfig(store.getGlobalSettings().music);

        if (raw && !typed) return c.json({ ok: false, error: { message: "这行只有配置名，没有网易云登录凭据" } }, 400);
        if (!raw) {
          store.setGlobalSettings({
            music: { ...current, cookie: "", status: "", nickname: "", checkedAt: null, lastError: null },
          });
          diagnostics({ event: "music.cookie.cleared" });
          return c.json({ ok: true, music: globalSettingsView().music });
        }

        try {
          const account = await fetchAccount(ctx.network, { cookie: typed });
          if (!account.ok) {
            const message = account.reason || "这串 cookie 网易云没认";
            diagnostics({ event: "music.cookie.rejected", detail: account.detail || "", cookieLen: typed.length });
            store.setGlobalSettings({
              music: { ...current, lastError: message.slice(0, 300) },
            });
            return c.json({ ok: false, error: { message } }, 400);
          }
          const stored = await protectKey(typed);
          // 加不住就不存（2026-12-07 审核）：以前写的是 stored || typed，
          // 加密锁不可用时会静静把明文落盘，页面还回一句「存好了」。
          if (!stored) {
            const enc = encryptionStatus();
            diagnostics({ event: "music.cookie.encrypt.failed", reason: enc.reason || null });
            return c.json({ ok: false, error: { message: `这条 cookie 没能安全存下来（${enc.reason || "加密用不上"}），先别保存` } }, 400);
          }
          store.setGlobalSettings({
            music: {
              ...current,
              cookie: stored,
              status: "verified",
              nickname: account.nickname,
              checkedAt: new Date().toISOString(),
              lastError: null,
            },
          });
          diagnostics({ event: "music.cookie.saved", nickname: account.nickname });
          return c.json({ ok: true, music: globalSettingsView().music });
        } catch (error) {
          const cooldown = Boolean(error?.cooldown);
          const message = cooldown ? "网易云暂时限制验证，请稍后再试" : "这次没能验证网易云登录，原凭据仍保留";
          store.setGlobalSettings({ music: { ...current, lastError: message } });
          diagnostics({ event: "music.cookie.failed", reason: cooldown ? "cooldown" : "verification-failed" });
          return c.json({ ok: false, error: { message, cooldown } }, 400);
        }
      });

      // ── 歌单（2026-11-30）──────────────────────────────
      //
      // 歌单是按人分的：agentId 空串是她的，有值是那位伙伴自己的。
      // 一起听不合并歌单——伙伴加入时按**她的**列表从头放，这是她定的规矩。

      /**
       * 她发起邀请时往会话里落一条（2026-12-03）。
       *
       * 以前她那边只在面板上闪一句三秒的提示，翻回聊天什么都找不到。
       * 现在和 ta 邀她一样挂一张卡，只是这张写的是「等 ta 回话」。
       */
      function appendUserInvite(agentId, { listId = "", listName = "", track, inviteId = "" } = {}) {
        if (!agentId || !track?.id) return false;
        const ok = appendMusicInvite(agentId, { by: "user", track, listId, listName, inviteId });
        if (ok) diagnostics({ event: "music.together.invite.user", agentId, trackId: String(track.id), inviteId: String(inviteId ?? "") });
        else diagnostics({ event: "music.together.invite.user.failed", agentId, trackId: String(track?.id ?? "") });
        return ok;
      }

      app.get("/music/lists", async (c) => {
        const lists = musicLists.all();
        /*
         * 切到某位伙伴时顺手在后台把 ta 那份歌单弄出来。不 await：
         * 逐首核对要几十秒，不能让她为了看个歌单卡在这儿。
         *
         * 2026-12-03：前端不一定带得到 agentId。她点开听歌面板时 current 可能还是空，
         * 于是这条链一次都没被触发过，ta 的歌单自然一直是 0 首。
         * 没传的时候退一步，取最近有动静的那位。
         */
        let who = String(c.req.query("agentId") ?? "").trim();
        let whoFrom = who ? "query" : "";
        if (!who) {
          try {
            const dir = path.join(ctx.dataDir, "v2", "threads");
            const rows = fs.readdirSync(dir)
              .filter((name) => name.endsWith(".json"))
              .map((name) => ({ id: name.slice(0, -".json".length), at: fs.statSync(path.join(dir, name)).mtimeMs }))
              .sort((a, b) => b.at - a.at);
            who = rows[0]?.id ?? "";
            whoFrom = "latest-thread";
          } catch { who = ""; }
        }
        diagnostics({ event: "music.lists.who", who, from: whoFrom });
        if (who) kickMusicTaste(who);
        /*
         * 旧邀请补登（2026-12-03）：改版之前点的邀请只存在播放账上，没有落消息，
         * 她那边看到「等 ta 回话」却在聊天里找不到那张卡。
         * 只要账上还是 invited/by=user 且没有对应消息，就补一条，不用她重新邀一次。
         */
        try {
          const pending = musicPlayback.get()?.together;
          if (pending && pending.state === "invited" && pending.by === "user" && pending.agentId) {
            const trackId = String(pending.trackId ?? "");
            const logged = store.getThread(pending.agentId).messages.some((m) =>
              m.kind === "music-invite" && m.musicInvite?.by === "user"
              && (pending.inviteId ? m.musicInvite.inviteId === pending.inviteId : String(m.musicInvite?.track?.id ?? "") === trackId));
            if (!logged && trackId) {
              const list = pending.listId ? musicLists.get(pending.listId) : null;
              const track = list?.tracks?.find((one) => String(one.id) === trackId) ?? null;
              appendUserInvite(pending.agentId, { listId: pending.listId, listName: list?.name ?? "", track, inviteId: pending.inviteId });
            }
          }
        } catch { /* 补不上就算了，不能把读歌单搞挂 */ }
        // 留一行账：前端说「加了但看不见」的时候，先分清楚是没读到还是没画出来。
        diagnostics({
          event: "music.lists.read",
          lists: lists.length,
          tracks: lists.reduce((sum, one) => sum + one.tracks.length, 0),
        });
        // 读的时候顺手把过期的邀请作掉，面板不会一直写着「等 ta 回话」。
        return c.json({ ok: true, lists, playback: expireStaleTogether() });
      });

      app.post("/music/lists", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        try {
          const list = musicLists.create({
            agentId: String(body?.agentId ?? ""),
            name: String(body?.name ?? ""),
          });
          return c.json({ ok: true, list });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error).message } }, Number(error?.code) || 400);
        }
      });

      app.post("/music/lists/:id/tracks", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const result = musicLists.addTrack(c.req.param("id"), body?.track);
        if (!result) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
        return c.json({ ok: true, added: result.added, list: result.list });
      });

      app.post("/music/lists/:id/remove-track", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const result = musicLists.removeTrack(c.req.param("id"), body?.trackId);
        if (!result) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
        return c.json({ ok: true, removed: result.removed, list: result.list });
      });

      /** 她拖着把歌单里的歌重新排序（2026-12-03）。传整串 id 进去，返回排好的那张。 */
      app.post("/music/lists/:id/reorder", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const list = musicLists.reorder(c.req.param("id"), body?.trackIds);
        if (!list) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
        return c.json({ ok: true, list });
      });

      app.post("/music/lists/:id/rename", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        try {
          const list = musicLists.rename(c.req.param("id"), body?.name);
          if (!list) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
          return c.json({ ok: true, list });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error).message } }, Number(error?.code) || 400);
        }
      });

      app.post("/music/lists/:id/delete", (c) => {
        try {
          const ok = musicLists.remove(c.req.param("id"));
          if (!ok) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
          return c.json({ ok: true });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error).message } }, Number(error?.code) || 400);
        }
      });

      // ── 队列（2026-12-01）──────────────────────────────      //
      // 歌单是仓库，队列是「现在要放的顺序」。三个动作分清楚：
      //   play  从歌单里这一首开始，它后面的一起跟上
      //   now   只放这一首（搜索结果「马上听」）
      //   add   排到队尾，不动正在放的
      // 三个动作都顺手把 playback 的当前曲目记一行，伙伴才知道她换了歌。

      const noteCurrent = (queue) => {
        if (!queue?.current) return;
        const nextId = String(queue.current.id);
        /*
         * 她换歌，一起听那一场也跟着走（2026-12-03）。
         * 她邀的是「现在这首」，不是当时那首；不跟，卡片和注入会一直指着旧歌，
         * 她换了半天，ta 那边还以为在听最开始那首。
         */
        const together = musicPlayback.get()?.together;
        const follows = together && String(together.trackId ?? "") !== nextId && (
          (together.by === "user" && (together.state === "invited" || together.state === "joined"))
          // 她放歌时那一问（asked）：她换了歌，问的是不是也跟着变（2026-12-14 晚）。
          || together.state === "asked"
        );
        musicPlayback.set({
          listId: queue.source.listId,
          index: queue.index,
          trackId: nextId,
          progress: 0,
          lyricsLine: "",
          lyricsAt: 0,
          ...(follows ? { together: { ...together, trackId: nextId, listId: String(queue.source.listId ?? "") } } : {}),
        });
        // 今天这首第几遍了（2026-12-03）：退场门槛靠这个账说话，不靠它当天的心情。
        try { musicPlays.note(nextId, dayKey(new Date())); } catch { /* 记不上就不挡播放 */ }
      };

      app.get("/music/queue", (c) => {
        const current = expireStaleTogether();
        // 旧版本漏下来的 ta 队列，在面板读队列这条运行路径上顺手修掉（2026-12-05）。
        const repaired = repairLeakedPartnerQueue();
        return c.json({
          ok: true,
          queue: repaired?.queue ?? musicQueue.get(),
          playback: repaired?.playback ?? current,
          userBadge: effectiveUserBadge(),
          ...(repaired ? { repaired: true } : {}),
        });
      });

      app.post("/music/queue/play", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const list = musicLists.get(body?.listId);
        if (!list) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
        // 随机播放时洗一轮（2026-12-03）：当前这首放第一，剩下打乱，一轮里不重复。
        const queue = musicQueue.fromList(list, body?.trackId, { shuffle: body?.shuffle === true });
        if (!queue) return c.json({ ok: false, error: { message: "这个歌单里没有能放的歌" } }, 400);
        noteCurrent(queue);
        diagnostics({ event: "music.queue.play", listId: list.id, size: queue.tracks.length, shuffle: queue.shuffle === true });
        return c.json({ ok: true, queue, track: queue.current });
      });

      app.post("/music/queue/now", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const queue = musicQueue.playOne(body?.track);
        if (!queue) return c.json({ ok: false, error: { message: "这首歌的信息不完整，放不了" } }, 400);
        noteCurrent(queue);
        diagnostics({ event: "music.queue.now", id: queue.current.id });
        return c.json({ ok: true, queue, track: queue.current });
      });

      app.post("/music/queue/step", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        // index 给了就是「直接跳到这首」（随机播放用），否则按 delta 前后挪。
        const queue = Number.isFinite(Number(body?.index))
          ? musicQueue.setIndex(Number(body.index))
          : musicQueue.step(body?.delta);
        if (!queue) return c.json({ ok: false, error: { message: "队列还是空的" } }, 400);
        noteCurrent(queue);
        return c.json({ ok: true, queue, track: queue.current });
      });

      /**
       * 开播某一首。
       *
       * 只管元信息和歌词，**不在这里取音频地址**。
       * 音频走 /music/stream 同源代理，原因写在那条路由头上。
       */
      app.get("/music/play", async (c) => {
        const listId = String(c.req.query("listId") ?? "");
        const rawIndex = Number(c.req.query("index") ?? 0);
        const list = musicLists.get(listId);
        if (!list) return c.json({ ok: false, error: { message: "没找到这个歌单" } }, 404);
        if (!list.tracks.length) return c.json({ ok: false, error: { message: "这个歌单还是空的" } }, 404);

        const last = list.tracks.length - 1;
        const index = Math.max(0, Math.min(last, Number.isFinite(rawIndex) ? Math.floor(rawIndex) : 0));
        const track = list.tracks[index];
        if (!track) return c.json({ ok: false, error: { message: "这一首不在了" } }, 404);

        try {
          const cookie = await musicCookiePlain();
          // 歌词拿不到不影响放歌。B 站那一路没有歌词接口，直接空着，不去白跑一趟。
          const lyric = isBiliTrackId(track.id)
            ? { lyric: "", translation: "", roma: "" }
            : await fetchLyric(ctx.network, { id: track.id, cookie })
              .catch(() => ({ lyric: "", translation: "", roma: "" }));

          musicPlayback.set({
            listId: list.id,
            index,
            trackId: track.id,
            durationMs: track.durationMs,
            progress: 0,
            lyricsLine: "",
            lyricsAt: 0,
          });

          return c.json({ ok: true, track, index, total: list.tracks.length, lyric, hasCookie: Boolean(cookie) });
        } catch (error) {
          diagnostics({ event: "music.play.failed", id: track.id, error: describeError(error) });
          return c.json({ ok: false, error: { message: describeError(error).message } }, 502);
        }
      });

      /**
       * 音频同源代理。
       *
       * 为甚么不直接让 <audio> 去啃外部地址（2026-11-30 实机）：
       *   · 页面在 iframe 里，外部媒体会被 CSP 的 media-src 拦；
       *   · 节点给的是 302 跨域跳转，浏览器不该跟的直接不跟，
       *     表现出来就是 AbortError / NotSupportedError。
       * 这两条都不是“换个地址”能绕过的。语音那条路一直是同源吐字节的，
       * 音乐照办——浏览器拿到的就是自己源的东西，不存在跨域这一说。
       *
       * **不落磁盘缓存**（2026-11-30 改）：那一层缓存是按歌曲 ID 存的，
       * 不分登录态——A 账号缓存的片段（或完整）会被 B 账号直接拿去用，
       * 谁登录谁都说不清。现在每次现取现吐，旧文件留在原处不动。
       */
      const serveMusicRange = registerMusicRange(app, {
        network: ctx.network,
        readCookie: musicCookiePlain,
        credentialRevision: () => normalizeMusicConfig(store.getGlobalSettings().music).cookie,
        diagnostics,
        cache: musicCache,
        // B 站那一路（2026-12-02）：现取直链、带 Referer、不落盘。
        bili: {
          isTrackId: isBiliTrackId,
          parse: parseBiliTrackId,
          resolve: resolveBiliAudioUrl,
          // 这里不读 Cookie：媒体域名不认登录态，带过去只是把凭据往外送。
          readCookie: async () => "",
        },
      });
      app.get("/music/stream", async (c) => {
        const playbackId = c.req.query("playbackId");
        if (playbackId) return serveMusicRange(c, playbackId);
        const id = String(c.req.query("id") ?? "").trim();
        if (!/^\d{1,20}$/u.test(id)) return c.json({ ok: false, error: { message: "歌曲 ID 不对" } }, 400);

        let state = "unknown";

        let bytes = null;
        try {
          const cookie = await musicCookiePlain();
          const audio = await resolveAudioUrl(ctx.network, { id, cookie });
          // 先把候选链记下来：官方到底排没排进来、发没发 cookie，一看就知。
          // reasons 只放非敏感的原因码，不放地址也不放 cookie。
          diagnostics({
            event: "music.stream.candidates",
            id,
            hasCookie: Boolean(cookie),
            via: audio.candidates.map((one) => `${one.via}${one.full ? "*" : ""}`).join(","),
            reasons: (audio.reasons ?? []).map((one) => one.code),
          });
          let usedVia = "";

          // 官方地址排在最前；它不行才试节点。到底行不行，由这一步说了算。
          for (const candidate of audio.candidates) {
            let failure = "fetch-failed";
            try {
              const response = await ctx.network.fetch(candidate.url, {
                method: "GET",
                headers: { "User-Agent": "Mozilla/5.0", Referer: "https://music.163.com" },
                timeoutMs: 45000,
                maxResponseBytes: 20 * 1024 * 1024,
              });
              const status = Number(response?.status) || 0;
              if (status !== 200 || response?.ok === false) {
                failure = `http-${status || "error"}`;
                throw new Error(failure);
              }
              const buffer = Buffer.from(await response.arrayBuffer());
              /*
               * 验一下拿回来的到底是音频：上游被拒时回的是一张 HTML 错误页，
               * 浏览器一样能建 blob，播出来变成「不支持的格式」——
               * 看着像播放器坏了，其实是服务器没给歌。这种假成功不能放过去。
               */
              const check = inspectAudioBytes(buffer, response?.headers);
              if (!check.ok) {
                failure = check.reason;
                throw new Error(failure);
              }
              bytes = buffer;
              usedVia = candidate.via;
              state = candidate.state === "full" && buffer.length !== candidate.size ? "unknown" : candidate.state;
              break;
            } catch {
              diagnostics({
                event: "music.stream.candidate.failed",
                id,
                via: candidate.via,
                code: failure,
              });
            }
          }

          if (!bytes) throw new Error("可用音源没有返回可播放的音频");

          diagnostics({
            event: "music.stream.ready",
            id,
            via: usedVia,
            state,
            bytes: bytes.length,
          });
        } catch (error) {
          const reason = error?.cooldown ? "cooldown" : "no-playable-audio";
          diagnostics({ event: "music.stream.failed", id, reason });
          const message = error?.cooldown ? "网易云暂时限制请求，请稍后再试" : "可用音源没有返回可播放的音频";
          return c.json({ ok: false, error: { message } }, 502);
        }

        return c.body(bytes, 200, {
          "content-type": "audio/mpeg",
          /*
           * no-store，不给浏览器缓存（2026-11-30 实机踩到）：
           * 上一版写的是 max-age=86400，于是那版三十秒片段被浏览器记了一整天，
           * 后来怎么点都不再问后端，日志里一次新请求都没有。
           */
          "cache-control": "no-store",
          /*
           * 不宣称支持 Range：这条路由是整段吐字节，前端拿 blob 自己播，
           * 并没有按请求头做分段回放。写了 accept-ranges 只会让人以为可以拖进度。
           */
          // 1 = 上游标非试听且长度相符；0 = 试听；无该头 = 未知。
          ...(state === "unknown" ? {} : { "x-music-full": state === "full" ? "1" : "0" }),
        });
      });

      /**
       * 前端报进度。伙伴要知道「听到第几句」全靠这条，
       * 所以它接受得很宽，只要是个对象就存，不因为某一格脏了就把整次丢掉。
       */
      /**
   * 她点的播放上报。
   *
   * 以前面板说什么就是什么。现在伙伴也能直接切歌，面板手里可能还握着旧那首，
   * 它每两秒报一次就会把 ta 的切歌盖回去（两个方向盘抢着打）。
   * 所以以队列为准：报上来的那首跟队列对不上，就不拿它去改当前曲目，
   * 并把队列一起回给面板，让它自己跟着换。
   */
      app.post("/music/playback", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const said = String(body?.trackId ?? "").trim();
        /*
         * 以队列为准（2026-12-03）：伙伴现在也能直接切歌，面板手里可能还握着旧那首，
         * 它每两秒报一次就会把 ta 的切歌盖回去。两个方向盘抢着打，谁都觉得自己在开。
         * 报上来的那首跟队列对不上，就不拿它改当前曲目，并把队列一起回给面板。
         */
        const queueNow = musicQueue.get();
        const nowPlaying = String(queueNow?.current?.id ?? "");
        if (said && nowPlaying && said !== nowPlaying) {
          return c.json({ ok: true, stale: true, playback: musicPlayback.get(), queue: queueNow, userBadge: effectiveUserBadge() });
        }
        const next = musicPlayback.set(body && typeof body === "object" ? body : {});
        /*
         * 换了一首新歌就记一笔（2026-12-04）。
         * 同一首反复上报不刷新时间（外面那个 saw 自己会判），
         * 不然它永远停在前 20 秒，那句“我也喜欢”就永远说不出口。
         */
        if (queueNow?.current?.id) musicDropby.saw(queueNow.current);
        return c.json({ ok: true, playback: next, userBadge: effectiveUserBadge() });
      });

      /**
       * 一起听的开与散（2026-12-02 改成双向）。
       *
       * 规矩：「谁发起就听谁的歌单」，两边都能随时切、随时退。
       *   她发起 → 放的是她正在放的那张队列（她自己选的歌单）
       *   ta 发起 → 放的是 ta 自己歌单里的某一首；她点「来听」才把队列换过去
       *
       * 所以这个接口有两条回来的路：一条是 ta 回她的邀请（走工具，不走这里），
       * 一条是她回 ta 的邀请，就是这里的 accept / decline。
       */
      app.post("/music/together", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const action = String(body?.action ?? "");
        const agentId = String(body?.agentId ?? "").trim();
        // 先把过期邀请作掉，再判活跃：过期那场不算挡路，也不许被接受。
        const current = expireStaleTogether();

        if (action === "end") {
          const restored = restoreSessionQueueIfNeeded(current.together);
          const next = musicPlayback.set({ together: null });
          return c.json({
            ok: true,
            playback: restored?.playback ?? next,
            userBadge: effectiveUserBadge(),
            ...(restored ? { queue: restored.queue, restored: restored.restored } : {}),
          });
        }

        if (!agentId) return c.json({ ok: false, error: { message: "先说跟谁一起听" } }, 400);

        /*
         * 散场不分发起人（2026-12-04）。
         *
         * 来处：她邀了一场一起听，中途重载 App 改代码，ta 那边断了，面板上却还挂着「和 ta 一起听」。
         * 她点「不听了」退不掉——那一场是她发起的（by=user），被下面那条「等她回话」挡了 409，
         * 于是一场散不掉的会只能看着。
         *
         * 所以 leave 提到所有守卫前头：只要这场是她和这位伙伴的，谁开的一按就散。
         * 幂等：已经散过的再点一下也回成功，不报「没有待回的邀请」。
         */
        if (action === "leave") {
          // 不是这一场的人（或已经散过）：只回现状，绝不动她的队列。
          if (!current.together || current.together.agentId !== agentId) {
            return c.json({ ok: true, playback: current, idle: true, userBadge: effectiveUserBadge() });
          }
          const session = current.together;
          const next = musicPlayback.set({
            together: { ...session, state: "declined", reply: String(body?.reply ?? "").slice(0, 200) },
          });
          /*
           * 只有真在一起听过、且队列还是 ta 那一份时才还队列（2026-12-05）。
           * 还没接下的 invited、她发起的一场、或她中途切回自己的歌——都不动。
           */
          const restored = restoreSessionQueueIfNeeded(session);
          return c.json({
            ok: true,
            playback: restored?.playback ?? next,
            userBadge: effectiveUserBadge(),
            ...(restored ? { queue: restored.queue, restored: restored.restored } : {}),
          });
        }

        if (action === "invite") {
          /*
           * 邀的是「此刻在放的那首」（2026-12-04 她定的）：不挑歌单、不挑歌，
           * 也不拿歌单第一首顶。服务器只认记录下来的当前队列/在放的那首；
           * 她这边点的是哪首由前端报上来，但权威是服务器这份账。
           */
          const live = current.together;
          if (live && ["invited", "joined", "asked"].includes(live.state)) {
            return c.json({ ok: false, error: { message: "现在正有一个一起听在进行或等回话，先结束它再邀" } }, 409);
          }
          const listening = herListeningNow();
          const queueNow = musicQueue.get();
          const track = queueNow.current;
          const expectedTrack = String(body?.trackId ?? "").trim();
          if (!listening.playing || !track || listening.trackId !== String(track.id)
            || (expectedTrack && expectedTrack !== String(track.id))) {
            return c.json({ ok: false, error: { message: "这会儿的歌曲还没对上，等放起来再邀" } }, 409);
          }
          const listId = String(queueNow.source?.listId ?? "");
          const listName = String(queueNow.source?.name ?? "");
          const inviteId = makeTogetherInviteId();
          const next = musicPlayback.set({
            together: {
              agentId,
              state: "invited",
              since: new Date().toISOString(),
              reply: "",
              by: "user",
              listId,
              trackId: String(track.id),
              inviteId,
            },
          });
          const message = appendUserInvite(agentId, { listId, listName, track, inviteId });
          if (!message) {
            musicPlayback.set({ together: live ?? null });
            return c.json({ ok: false, error: { message: "这条邀请没发进聊天，等会儿再试一下" } }, 409);
          }
          // 点邀请本身就是一次来信，沿用 ta 的作息与回复排期，不用另发一句催。
          if (!hasReplyInFlight(agentId)) {
            const now = new Date();
            const settings = store.getPartnerSettings(agentId);
            const plan = planReply({ phone: settings.phone, now, sleep: sleepWindows(settings.sleep, now) });
            store.setPartnerSettings(agentId, { phone: plan.phone });
            scheduleReply(agentId, { plan, messageId: message.id });
          }
          // 队列不动：她这会儿放什么，邀的就是什么。
          return c.json({ ok: true, playback: next, queue: musicQueue.get(), userBadge: effectiveUserBadge() });
        }

        if (action === "accept" || action === "join" || action === "decline") {
          const together = current.together;
          const expectedId = String(body?.expectInviteId ?? "");
          const expectedTrack = String(body?.expectTrackId ?? "");
          if (!together || together.agentId !== agentId) {
            return c.json({ ok: false, error: { message: expectedId || expectedTrack ? "这条邀请已经过去了" : "这会儿没有待回的邀请" } }, 409);
          }
          /*
           * 旧卡对暗号（2026-12-04）：界面把手上的 inviteId 一起发来，服务器核对是不是同一场。
           * 对不上就是旧卡，不许拿它去接新的一场（哪怕歌名一样）。
           * 旧数据没有 inviteId，退回 since；连 since 都没有就只认「trackId 精确等于当前这场」。
           */
          const identity = togetherInviteId(together);
          const sameInvite = together.inviteId
            ? expectedId === identity
            : expectedId ? expectedId === identity : Boolean(expectedTrack && expectedTrack === together.trackId);
          if (!sameInvite) {
            return c.json({ ok: false, error: { message: "这条邀请已经过去了" } }, 409);
          }
          // 只有确认是同一场，才判断这条邀请该由谁答。
          if (together.by !== "partner") {
            return c.json({ ok: false, error: { message: "这一场是你在邀 ta，等 ta 回话" } }, 409);
          }
          // 已经接过了：幂等回成功，不重复切队列。
          if (together.state === "joined") {
            return c.json({ ok: true, playback: current, queue: musicQueue.get(), already: true, userBadge: effectiveUserBadge() });
          }
          /*
           * ta 问「我也能一起听吗」，她点了「一起听」（2026-12-14）。
           * 这一场跟倒过来的邀不同：她本来就在放着，所以她点头之后队列、进度一动不动，
           * 只把这一场认下来。拒绝也不换队列，只是把这场作掉。
           */
          if (together.state === "asked") {
            if (action === "decline") {
              const next = musicPlayback.set({ together: { ...together, state: "declined", reply: String(body?.reply ?? "").slice(0, 200) } });
              patchTogetherAskResult(agentId, together, "declined");
              return c.json({ ok: true, playback: next, userBadge: effectiveUserBadge() });
            }
            const next = musicPlayback.set({ together: { ...together, state: "joined", joinedAt: new Date().toISOString() } });
            patchTogetherAskResult(agentId, together, "joined");
            return c.json({ ok: true, playback: next, queue: musicQueue.get(), joined: true, userBadge: effectiveUserBadge() });
          }
          if (together.state !== "invited") {
            return c.json({ ok: false, error: { message: "这一场已经结束了" } }, 409);
          }

          if (action === "decline") {
            const next = musicPlayback.set({
              together: { ...together, state: "declined", reply: String(body?.reply ?? "").slice(0, 200) },
            });
            return c.json({ ok: true, playback: next, userBadge: effectiveUserBadge() });
          }

          /*
           * 接受：放的就是当初冻结的那首，从记录的那份歌单里精确找回。
           * 找不到就说清楚、不落 joined——不拿歌单第一首顶，也不悄悄换成别的。
           */
          const list = together.listId ? musicLists.get(together.listId) : null;
          const inList = list ? (list.tracks ?? []).find((one) => String(one.id) === String(together.trackId)) : null;
          if (!inList) {
            return c.json({ ok: false, error: { message: "当初邀的那首已经找不到了，接不了" } }, 409);
          }
          /*
           * 接管前先把她自己的队列和进度拍下来（2026-12-05）：这一步之后队列就换成 ta 那份了，
           * 散场时要按这张快照原样还回去。空队列不写快照——没有旧东西可还，也不凭空造进度。
           */
          captureSoloSnapshot({ musicQueue, musicPlayback, solo: musicSolo });
          const queue = musicQueue.fromList(list, inList.id);
          const next = musicPlayback.set({
            together: { ...together, state: "joined", joinedAt: new Date().toISOString() },
            playing: true,
            listId: list.id,
            index: queue.index,
            trackId: inList.id,
            progress: 0,
            lyricsLine: "",
            lyricsAt: 0,
          });
          return c.json({ ok: true, playback: next, queue, track: queue.current, userBadge: effectiveUserBadge() });
        }

        return c.json({ ok: false, error: { message: "不认识这个动作" } }, 400);
      });

      // 设置页「用量」那页。读数只走宿主账本，拿不到就说拿不到——
      // 空列表不能画成一排零，那会让她以为这段时间真的没花过。
      app.get("/usage", async (c) => {
        const days = Number(c.req.query("days") ?? "7");
        try {
          return c.json({ ok: true, ...(await collectUsage(ctx, { days, diagnostics })) });
        } catch (error) {
          diagnostics({ event: "usage.stats.failed", days, error: describeError(error) });
          const denied = /permission|capability|grant|authority|授权|权限/iu.test(String(error?.message ?? ""));
          return c.json({
            ok: false,
            error: {
              message: denied
                ? "还没拿到读用量的权限。去 Hana 应用管理里审阅茶话会的「读取用量」，放行后这一页才有数。"
                : "这段用量没取回来，过一会儿再试一次。",
            },
          }, denied ? 403 : 502);
        }
      });

      app.get("/partners", async (c) => {
        try {
          const rows = await listPartners();
          const globalSettings = store.getGlobalSettings();
          // 一次性把「谁能直接看图」算好：她配的聊天模型本身收图，就不该再被识图模型卡着。
          let visionCatalog = null;
          try { visionCatalog = await ctx.models.list(); } catch { /* 读不到就都按没有原生识图算 */ }
          const nativeVisionIds = new Set();
          if (visionCatalog) {
            for (const row of rows) {
              const choice = resolveModelChoice(visionCatalog, {
                partnerRef: store.getPartnerSettings(row.id).model,
                globalRef: globalSettings.model,
                agentRef: await agentDefaultModel(row.id),
              });
              if (catalogRowSupportsImage(visionCatalog, choice)) nativeVisionIds.add(row.id);
            }
          }
          const partners = rows.map((row) => {
            // 只看不改（未读、最后一条、徽章）：别为每轮轮询把整本聊天账深拷贝一遍。
            const thread = store.peekThread(row.id);
            const settings = store.getPartnerSettings(row.id);
            // 徽章算法抽成 partnerBadgeFor（手机那两条读路径用同一份），行为不变：
            // 她自己设过的先用她的，否则按睡眠/忙/未读/手机在不在手/最近聊过做兜底。
            const playing = partnerPlayingFor(row.id);
            const { badge, unread, lastMessage: last } = partnerBadgeFor(row.id, { thread, settings, playing });
            const vision = globalVisionConfig(globalSettings.vision);
            return {
              ...row,
              unread,
              badge,
              badgeText: badgeText(badge),
              // 背景元数据跟着轮询下发：她在设置页换完图，聊天窗最迟一轮就自己跟上
              background: settings.background,
              // ta 这会儿在听什么（2026-12-04）：聊天标题旁那一块靠它。分别听，不是一起听。
              playing,
              imageCapability: {
                // 两条路都算数：自己的聊天模型能看图，或者配好的识图模型测过了。
                allowed: Boolean((vision.model && vision.status === "verified") || nativeVisionIds.has(row.id)),
                native: nativeVisionIds.has(row.id),
                // 辅助识图只有全局这一份（2026-11-25）：source 恒为 global。
                source: vision.source,
                status: vision.status,
                error: vision.error,
                // 全局还没配：明说「要配」，别让页面猜是不是伙伴自己那份顶上了。
                configured: Boolean(vision.model),
                needsSetup: !vision.model,
              },
              lastMessage: last
                ? { text: String(last.text ?? "").slice(0, 60), at: last.at, role: last.role }
                : null,
              // 伙伴各自的生活城市（2026-11-24）：生效的那份 + 她自己覆盖过哪些字段。
              lifeCity: { ...effectiveCityFor(row.id), override: partnerCityOverride(settings) },
              // 来电铃声（2026-12-14 晚）：实际该响哪一段。她挑过的按她挑的，没挑过按这位自动。
              callRingtone: pickRingtone(settings.callRingtone, row.id),
              // 挑过没有：设置页要用它区分「自动」和「显式挑的」
              callRingtoneCustom: Boolean(normalizeRingtone(settings.callRingtone)),
            };
          });
          return c.json({
            ok: true,
            partners,
            totalUnread: partners.reduce((sum, row) => sum + row.unread, 0),
            lastPartnerId: store.getLastPartner(),
            // 账本读到坏文件时 store 会把坏的挪走留档：这里捼一句，让界面能告诉她
            dataWarning: store.getCorruptNotice(),
            // 聊天窗要用的外观开关（跟轮询走，她在设置里改完最迟一轮就生效）
            messageAvatars: Boolean(globalSettings.messageAvatars),
            // 她自己挂的状态（2026-12-17）：消息头像角上的小角标靠它画。
            // 听歌时系统自动摊「听歌中」/「一起听」，这里给的是自动顶上去之后的最终结果（2026-12-18）。
            userBadge: effectiveUserBadge(),
            messageRefine: Boolean(globalSettings.messageRefine),
            // 等待回复时用哪套动效：dots（三个点，原来的）/ cup（杯中有话）
            typingIndicator: globalSettings.typingIndicator === "cup" ? "cup" : "dots",
            // 聊天气泡的装扮：「我」这一侧。伙伴那一侧不在这里——
            // 它跟着人跟人走，由 /thread/:agentId 单独给（partnerSkin）。
            bubbleSkin: globalSettings.bubbleSkin,
            partnerSkins: PARTNER_SKIN_IDS,
            // 投喂菜单：食物固定，情绪符号跟着设置换皮肤。
            feedEmotionTheme: normalizeFeedEmotionTheme(globalSettings.feedEmotionTheme),
            feedFoods: FEED_FOODS,
            feedMoods: FEED_MOODS,
            // 聊天窗那条淡字前面的表情：跟叫法表同源，不在前端另拄一份
            actionStyles: ACTION_STYLES.map((s) => ({ id: s.id, emoji: s.emoji })),
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/adaptation/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        try {
          return c.json({ ok: true, ...adaptationSnapshot(agentId) });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error) } }, 500);
        }
      });

      /**
       * 伙伴现在那一侧的气泡装扮（只读）。
       *
       * 设置页拿它写一句「ta 现在戴着 xx」，别让人以为那侧也能自己设。
       * 只返回名字，不带心情数值——心情日盘是不给用户看的（见 lib/mood-daily.js）。
       */
      app.get("/bubble-skin/partner/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        try {
          const skin = partnerSkinFor(agentId);
          const meta = skin ? BUBBLE_SKINS.find((row) => row.id === skin) : null;
          // skin 为 null 只表示「还没定」：没结算过心情，或者今天的心情还没人认领。
          return c.json({ ok: true, skin: skin ?? null, label: meta?.label ?? null });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error) } }, 500);
        }
      });

      app.post("/adaptation/:agentId/revoke", async (c) => {
        const agentId = c.req.param("agentId");
        const body = await c.req.json().catch(() => null);
        const scope = body?.scope === "user-wide" ? "user-wide" : body?.scope === "relationship" ? "relationship" : "";
        const guideId = String(body?.guideId ?? "").trim();
        const expectedRevision = Math.max(0, Math.floor(Number(body?.expectedRevision) || 0));
        if (!scope || !guideId) return c.json({ ok: false, error: { message: "要忘掉的理解不完整" } }, 400);
        const current = adaptationBookByScope(agentId, scope);
        if (current.revision !== expectedRevision) return c.json({ ok: false, error: { code: "ADAPTATION_STALE", message: "这份理解刚有变化，刷新后再试" } }, 409);
        const revoked = revokeAdaptationGuide(current, guideId, new Date());
        if (!revoked.ok) return c.json({ ok: false, error: { message: "这条理解已经不在当前列表里了" } }, 404);
        saveAdaptationBookByScope(agentId, scope, revoked.book);
        diagnostics({ event: "adaptation.user-revoked", agentId, scope, guideId });
        return c.json({ ok: true, ...adaptationSnapshot(agentId) });
      });

      app.post("/adaptation/:agentId/suggest", async (c) => {
        const agentId = c.req.param("agentId");
        const body = await c.req.json().catch(() => null);
        const scope = body?.scope === "user-wide" ? "user-wide" : body?.scope === "relationship" ? "relationship" : "";
        const guideId = String(body?.guideId ?? "").trim();
        const instruction = String(body?.instruction ?? "").trim().slice(0, 800);
        const conversation = Array.isArray(body?.conversation) ? body.conversation.slice(-8) : [];
        if (!scope || !guideId || !instruction) return c.json({ ok: false, error: { message: "先说说这条理解想怎么改" } }, 400);
        const current = adaptationBookByScope(agentId, scope);
        const guide = current.guides.find((row) => row.id === guideId && row.status === "active" && row.scope === scope);
        if (!guide) return c.json({ ok: false, error: { code: "ADAPTATION_STALE", message: "这条理解刚有变化，刷新后再聊" } }, 409);
        let partnerName = "";
        try { partnerName = (await listAllPartners()).find((row) => row.id === agentId)?.name ?? ""; } catch { /* 名字拿不到不挡纠错 */ }
        const spec = buildAdaptationCorrectionSpec({ guide, instruction, conversation, partnerName });
        try {
          const raw = await askCheap(spec.systemPrompt, spec.userText, 500);
          const parsed = parseAdaptationCorrection(raw, { guide, userInstruction: instruction });
          if (!parsed.ok) return c.json({ ok: false, error: { message: "这次建议没有守住原来的边界，换种说法再试试" } }, 422);
          const draftId = `ad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          adaptationDrafts.set(draftId, { agentId, scope, guideId, baseRevision: current.revision, proposal: parsed.proposal, createdAt: Date.now() });
          return c.json({ ok: true, draftId, before: guide.meaning, after: parsed.proposal.meaning, kind: parsed.proposal.kind, scope });
        } catch (error) {
          diagnostics({ event: "adaptation.correction-suggest.failed", agentId, scope, guideId, error: describeError(error) });
          return c.json({ ok: false, error: { message: "这次建议没生成出来，刚才聊的内容还在，可以再试" } }, 502);
        }
      });

      app.post("/adaptation/:agentId/apply", async (c) => {
        const agentId = c.req.param("agentId");
        const body = await c.req.json().catch(() => null);
        const draftId = String(body?.draftId ?? "").trim();
        const draft = adaptationDrafts.get(draftId);
        if (!draft || draft.agentId !== agentId || Date.now() - draft.createdAt > ADAPTATION_DRAFT_TTL_MS) {
          return c.json({ ok: false, error: { code: "ADAPTATION_DRAFT_EXPIRED", message: "这份建议已经过期，聊天内容还在，重新生成一次就好" } }, 409);
        }
        const current = adaptationBookByScope(agentId, draft.scope);
        const applied = applyAdaptationCorrection(current, { guideId: draft.guideId, baseRevision: draft.baseRevision, proposal: draft.proposal, now: new Date() });
        if (!applied.ok) {
          const stale = applied.reason === "stale" || applied.reason === "not-found";
          return c.json({ ok: false, error: { code: stale ? "ADAPTATION_STALE" : "ADAPTATION_INVALID", message: stale ? "这份理解刚有变化，当前建议没有写入；刷新后再生成一次" : "这份建议不能安全应用，原内容没有改变" } }, 409);
        }
        saveAdaptationBookByScope(agentId, draft.scope, applied.book);
        adaptationDrafts.delete(draftId);
        diagnostics({ event: "adaptation.correction-applied", agentId, scope: draft.scope, guideId: draft.guideId, replacementId: applied.guide.id });
        return c.json({ ok: true, ...adaptationSnapshot(agentId) });
      });

      app.get("/thread/:agentId/draft", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        try {
          return c.json({ ok: true, draft: store.getComposerDraft(agentId) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/thread/:agentId/draft", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        let body = null;
        try { body = await c.req.json(); } catch { body = null; }
        try {
          const draft = normalizeComposerDraft(body?.draft ?? null, { strict: true });
          const saved = store.saveComposerDraft(agentId, draft);
          return c.json({ ok: true, draft: saved });
        } catch (error) {
          return c.json({ ok: false, error: { code: "DRAFT_INVALID", message: String(error?.message || "草稿保存不了") } }, 400);
        }
      });

      app.get("/thread/:agentId", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          // 轮询每几秒就来拿一页：只读视图不深拷贝整本，只把要发出去的那一页拷一份。
          const thread = store.peekThread(agentId);
          const persona = await getPersona(agentId);
          store.setLastPartner(agentId);
          // 硬撤回的占位要说这位伙伴自己的名字，不写死某个人。
          // 名字拿不到（伙伴已移出、清单读不出来）就退回中性文案，不因此让整条线程拉不动。
          let recallLabel = "对方撤回了一条消息";
          if (thread.messages.some((message) => message?.role === "assistant" && message.recalled && message.recallMode === "hard")) {
            try {
              const partners = await listPartners();
              const hit = partners.find((row) => row.id === agentId);
              if (hit?.name) recallLabel = `${hit.name}撤回了一条消息`;
            } catch { /* 拿不到名字就用中性文案 */ }
          }
          // 这里不再盖章「已读」：拉一次记录不等于她看过（轮询也走这条路，
          // 窗口开着而人不在的时候，会把没看过的消息全标成已读）。
          // 真看过由前端在「可见且有焦点」时显式上报，见下面的 /read。
          // 分页：不带 limit 时保持原样，整本一次给（旧前端和别的调用方不用改）。
          // limit 只给最近一页，before 用 seq 当游标往前翻；total 让前端自己算还有没有更早的。
          const query = (name) => (typeof c.req.query === "function" ? c.req.query(name) : undefined);
          const limitRaw = Number(query("limit"));
          // 上限对齐单本聊天账的容量：再多要也只能拿到这么多
          const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 2000) : 0;
          const beforeRaw = Number(query("before"));
          const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? Math.floor(beforeRaw) : 0;
          const visible = thread.messages.filter((message) =>
            !message?.recalled || message.recallMode !== "hard" || message.role === "assistant"
          );
          const scoped = before ? visible.filter((message) => Number(message.seq) < before) : visible;
          const page = structuredClone(limit ? scoped.slice(-limit) : scoped);
          const hasMore = page.length > 0
            && visible.some((message) => Number(message.seq) < Number(page[0].seq));
          return c.json({
            ok: true,
            agentId,
            total: visible.length,
            hasMore,
            messages: page.map((message) => {
              if (message?.role === "assistant" && message.recalled && message.recallMode === "hard") {
                return { ...message, text: recallLabel, bubbles: null, attachment: null, voice: null, kind: "recalled" };
              }
              if (message?.role !== "user") return message;
              const active = [...turns.values()].find((turn) => turn.agentId === agentId && turn.userMessageId === message.id);
              const verdict = recallEligibility(message, {
                processing: Boolean(active && ["pending", "generating", "ready"].includes(active.status)),
                delivering: deliveringReplies.has(agentId),
              });
              return { ...message, recall: verdict };
            }),
            pref: store.getPref(agentId),
            persona: { readAt: persona.readAt, errors: persona.errors },
            // 伙伴那一侧的气泡：ta 自己挑的，跟人跟人走，一天最多翻一次。
            // null 表示还没定（没结算过心情 / 心情没对应皮肤），界面就不挂这枚属性。
            partnerSkin: partnerSkinFor(agentId),
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/thread/:agentId/read", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          let body = null;
          try { body = await c.req.json(); } catch { body = null; }
          const throughId = typeof body?.throughId === "string" ? body.throughId.trim() : null;
          const result = store.markRead(agentId, throughId ? { throughId } : {});
          diagnostics({ event: "thread.read", agentId, changed: result.changed, throughId: result.readThroughId });
          return c.json({ ok: true, ...result, unread: store.unreadCount(agentId) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/thread/:agentId/feed/:messageId", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        let body = null;
        try { body = await c.req.json(); } catch { body = null; }
        const emoji = String(body?.emoji ?? "").trim();
        if (!FEED_EMOJIS.includes(emoji)) {
          return c.json({ ok: false, error: { message: "这个投喂还不在小菜单里" } }, 400);
        }
        const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
        if (!message || message.role !== "assistant" || message.recalled) {
          return c.json({ ok: false, error: { message: "只能给伙伴还在的消息投喂" } }, 404);
        }
        /*
         * 片号（2026-12-05）：界面右键的是「看得见的某一片」，下标按消息原始 bubbles 记，
         * 不按选中文本、不按长得一样的文本猜。老调用不带片号，只进总账，行为跟以前一样。
         * 片号必须真的落在这条消息的片里——否则界面会喂到一个不存在的片上。
         */
        let pieceIndex = null;
        if (body?.pieceIndex !== undefined && body?.pieceIndex !== null && String(body?.pieceIndex ?? "") !== "") {
          const rawIndex = body.pieceIndex;
          // 只收数字或纯数字串；true / 1.5 / "1.5" 这类一律不当片号。
          const wanted = typeof rawIndex === "number"
            ? rawIndex
            : (/^\d+$/u.test(String(rawIndex).trim()) ? Number(String(rawIndex).trim()) : Number.NaN);
          const bubbles = Array.isArray(message.bubbles) ? message.bubbles : [];
          const max = bubbles.length ? bubbles.length - 1 : 0; // 单文本/语音回退到第 0 片
          if (!Number.isInteger(wanted) || wanted < 0 || wanted > max) {
            return c.json({ ok: false, error: { message: "这一片不在这条消息里" } }, 400);
          }
          pieceIndex = wanted;
        }
        // 同一款回应是开关：再点一下取消，不再叠成「×2」复数。
        const toggled = pieceIndex !== null
          ? toggleFeedForPiece(message.feed, message.feedByPiece, pieceIndex, emoji)
          : toggleFeed(message.feed, emoji);
        const nextFeed = toggled.feed;
        const patch = { feed: nextFeed };
        if (pieceIndex !== null) {
          patch.feedByPiece = toggled.pieces;
        } else if (toggled.action === "removed" && message.feedByPiece) {
          // 老调用不带片号：取消时把分片里的同一款也清掉，别留下没总账的旧挂件。
          patch.feedByPiece = removeEmojiFromPieces(message.feedByPiece, emoji);
        }
        const updated = store.patchMessage(agentId, messageId, patch);
        store.markRead(agentId, { throughId: messageId });
        if (toggled.action === "added") {
          const now = new Date();
          const negative = isNegativeFeedEmoji(emoji);
          let stack = false;
          if (negative) {
            // 被轻踩之后怎么反应（2026-12-17）：气质标签 + 熟悉到哪一步 → 当场质问 / 阴阳怪气 / 憋着下次多踩几个。
            const knowing = store.getKnowing(agentId);
            const relationship = effectiveRelationship(knowing);
            const tags = [
              ...(knowing?.personality?.surface?.tags ?? []),
              ...(knowing?.personality?.inner?.tags ?? []),
            ];
            const plan = planFeedBack({ tags, stage: getStage(relationship) });
            const partnerSettings = store.getPartnerSettings(agentId);
            const state = store.getProactiveState(agentId);
            const fresh = Number.isFinite(Date.parse(String(message?.at ?? "")))
              && now.getTime() - Date.parse(String(message.at)) <= FEED_BACK_FRESH_MS;
            const sleeping = dozingNow(now, partnerSettings.sleep).dozing
              || quietNow(now, store.getGlobalSettings().quiet, sleepWindows(partnerSettings.sleep, now)).sleeping;
            const gate = gateFeed({ state: state.feedBackSent ?? null, now, maxPerDay: FEED_BACK_MAX_PER_DAY, minGapMs: FEED_BACK_MIN_GAP_MS });
            const canSpeak = plan !== "hold" && fresh && !sleeping && gate.ok
              && !hasReplyInFlight(agentId) && !autonomousLanes.has(agentId) && !focusCompanion.active();
            if (canSpeak) {
              const pending = normalizeFeedBackPending({
                kind: plan,
                at: now.toISOString(),
                messageId: message?.id ?? messageId,
                emoji,
                label: feedEmojiLabel(emoji),
                messageText: message?.text ?? "",
              });
              if (pending) {
                store.setProactiveState(agentId, { feedBackPending: pending });
                diagnostics({ event: "feed.back.scheduled", agentId, kind: plan, messageId, emoji });
              } else stack = true;
            } else {
              stack = true;
              if (plan !== "hold") {
                diagnostics({
                  event: "feed.back.hold", agentId, want: plan,
                  reason: !fresh ? "stale-message" : sleeping ? "sleeping" : !gate.ok ? gate.reason : "busy",
                });
              }
            }
          }
          const momentum = noteFeedMomentum(emoji, now, { stack });
          if (momentum) {
            store.setProactiveState(agentId, { partnerFeedMomentum: momentum });
            diagnostics({ event: "feed.momentum", agentId, tilt: momentum.tilt, emoji, stack });
          }
        } else if (toggled.action === "removed") {
          // 轻踩取消掉了：还排着的那句当场发作也撤掉。
          if (store.getProactiveState(agentId).feedBackPending) store.setProactiveState(agentId, { feedBackPending: null });
        }
        diagnostics({
          event: "thread.feed", agentId, messageId, emoji,
          pieceIndex, action: toggled.action,
          count: nextFeed.items.find((row) => row.emoji === emoji)?.count ?? 0,
        });
        return c.json({
          ok: true,
          message: updated,
          feed: nextFeed,
          action: toggled.action,
          ...(pieceIndex !== null ? { feedByPiece: normalizeFeedByPiece(updated?.feedByPiece) } : {}),
        });
      });

      // ── 待办确认：她说「我做完了」攒下来的窗，点一下才真的落笔 ──
      app.get("/todos/proposals", (c) => {
        try {
          return c.json({ ok: true, items: store.getTodoProposals() });
        } catch (error) {
          diagnostics({ event: "todo-proposals.read.failed", error: describeError(error) });
          return c.json({ ok: false, error: { code: "PROPOSALS_READ_FAILED", message: "待确认的窗没能读出来" } }, 500);
        }
      });

      app.post("/todos/proposals/:key/confirm", async (c) => {
        const key = String(c.req.param("key") ?? "").trim();
        try {
          const list = store.getTodoProposals();
          const found = list.find((row) => row.key === key);
          if (!found) {
            return c.json({ ok: false, error: { code: "PROPOSAL_GONE", message: "这条确认已经不在了（过了一天，或者你刚处理过）" } }, 404);
          }
          const result = await confirmProposal(ctx, found, { diagnostics });
          if (!result.ok) {
            // 没划掉就不假装成功：窗留在原地让她再点一次，硬规则里那条。
            return c.json({
              ok: false,
              reason: result.reason,
              error: { code: "CONFIRM_FAILED", message: "这次没记上，窗还给你留着，再点一次试试" },
            }, 200);
          }
          store.setTodoProposals(list.filter((row) => row.key !== key));
          return c.json({ ok: true, todo: result.todo, alreadyDone: result.alreadyDone, items: store.getTodoProposals() });
        } catch (error) {
          diagnostics({ event: "todo-proposals.confirm.failed", key, error: describeError(error) });
          return c.json({ ok: false, error: { code: "CONFIRM_FAILED", message: "这次没记上，窗还给你留着，再点一次试试" } }, 200);
        }
      });

      app.post("/todos/proposals/:key/dismiss", (c) => {
        const key = String(c.req.param("key") ?? "").trim();
        try {
          const list = store.getTodoProposals();
          const kept = list.filter((row) => row.key !== key);
          // 「先不用」不是出错：她不想记，那就真的不记，窗收走，账本照旧。
          return c.json({ ok: true, items: key ? store.setTodoProposals(kept) : kept });
        } catch (error) {
          diagnostics({ event: "todo-proposals.dismiss.failed", key, error: describeError(error) });
          return c.json({ ok: false, error: { code: "DISMISS_FAILED", message: "这条窗暂时收不掉，再点一次" } }, 500);
        }
      });

      app.get("/favorites", (c) => {
        return c.json({ ok: true, items: store.listFavorites() });
      });

      app.post("/thread/:agentId/favorite/:messageId", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
        if (!message || message.role !== "assistant" || message.recalled) {
          return c.json({ ok: false, error: { message: "只能收藏伙伴还在的消息" } }, 404);
        }
        const existing = store.listFavorites().find((row) => row.agentId === agentId && row.messageId === messageId);
        if (existing) {
          store.removeFavorite(existing.id);
          diagnostics({ event: "favorite.removed", agentId, messageId });
          return c.json({ ok: true, favorite: false, id: existing.id });
        }
        const partners = await listPartners().catch(() => []);
        const partner = partners.find((row) => row.id === agentId);
        const saved = store.saveFavorite({
          agentId,
          partnerName: partner?.name ?? agentId,
          messageId,
          kind: message.voice ? "voice" : "text",
          text: String(message.text ?? ""),
          at: message.at ?? null,
          voice: message.voice ? { ...message.voice } : null,
        });
        diagnostics({ event: "favorite.saved", agentId, messageId, kind: saved.kind });
        return c.json({ ok: true, favorite: true, item: saved });
      });

      app.delete("/favorites/:favoriteId", (c) => {
        const favoriteId = String(c.req.param("favoriteId") ?? "").trim();
        if (!store.removeFavorite(favoriteId)) return c.json({ ok: false, error: { message: "这条收藏已经不在了" } }, 404);
        diagnostics({ event: "favorite.removed", favoriteId });
        return c.json({ ok: true });
      });

      app.get("/favorites/:favoriteId/voice", (c) => {
        const favorite = store.getFavorite(c.req.param("favoriteId"));
        if (!favorite || favorite.kind !== "voice" || !favorite.voice) {
          return c.json({ ok: false, error: { message: "这条收藏不是语音" } }, 404);
        }
        const format = favorite.voice.format === "mp3" ? "mp3" : "wav";
        const file = voiceFile(favorite.agentId, favorite.messageId, format);
        if (!file || !fs.existsSync(file)) return c.json({ ok: false, error: { message: "这条收藏的语音文件不在了" } }, 404);
        return c.body(fs.readFileSync(file), 200, {
          "content-type": format === "mp3" ? "audio/mpeg" : "audio/wav",
          "cache-control": "private, max-age=3600",
        });
      });

      app.post("/thread/:agentId/clear", (c) => {
        const agentId = c.req.param("agentId");
        threadGenerations.set(agentId, threadGeneration(agentId) + 1);
        replyComposer.cancel(agentId);
        cancelScheduledReply(agentId);
        for (const [key, generation] of voiceGenerations) {
          if (generation.agentId === agentId) voiceGenerations.delete(key);
        }
        store.clearThread(agentId);
        diagnostics({ event: "thread.cleared", agentId });
        return c.json({ ok: true });
      });

      app.post("/memory/:agentId/reset", (c) => {
        const agentId = c.req.param("agentId");
        threadGenerations.set(agentId, threadGeneration(agentId) + 1);
        replyComposer.cancel(agentId);
        cancelScheduledReply(agentId);
        cancelPendingActionReply(agentId);
        for (const [key, generation] of voiceGenerations) {
          if (generation.agentId === agentId) voiceGenerations.delete(key);
        }
        store.resetPartnerMemory(agentId);
        try {
          // 前面的 store 调用会先过 requirePartnerId，非法 id 到这里已经走不下来了；
          // 但删除这层不靠调用顺序保平安：自己再校验一次，非法值直接不删。
          if (isValidPartnerId(agentId)) fs.rmSync(path.join(voiceDir, agentId), { recursive: true, force: true });
        } catch (error) {
          diagnostics({ event: "partner.reset.voice-cleanup.failed", agentId, error: describeError(error) });
        }
        diagnostics({ event: "partner.reset", agentId });
        return c.json({ ok: true });
      });

      app.post("/thread/:agentId/refine/:messageId/edit", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        if (!store.getGlobalSettings().messageRefine) return c.json({ ok: false, error: { message: "回复修整入口还没打开" } }, 403);
        let body;
        try { body = await c.req.json(); } catch { return c.json({ ok: false, error: { message: "修改内容没读懂" } }, 400); }
        const text = String(body?.text ?? "").trim().slice(0, 4000);
        const thread = store.getThread(agentId);
        const message = thread.messages.find((row) => row.id === messageId);
        const lastAssistant = thread.messages.findLast((row) => row.role === "assistant" && !row.recalled);
        if (!message || message.role !== "assistant") return c.json({ ok: false, error: { message: "只能调整伙伴的回复" } }, 404);
        if (lastAssistant?.id !== messageId) return c.json({ ok: false, error: { message: "只能调整最后一条伙伴回复" } }, 409);
        // 乐观并发：expectedText 是她打开编辑框时看到的那句原文。
        // 比对与下面的 patch 在同一段同步代码里（中间没有 await），
        // 所以另一端先改过就到此为止，不会把她没看过的句子盖掉。
        const expected = body?.expectedText;
        if (expected !== undefined && expected !== null) {
          if (typeof expected !== "string") {
            return c.json({ ok: false, error: { code: "EDIT_CONFLICT", message: "打开编辑时的那句原文不对" } }, 400);
          }
          if (String(message.text ?? "") !== expected) {
            return c.json({ ok: false, error: { code: "EDIT_CONFLICT", message: "这条回复已经在另一端改过了，请刷新后再编辑" } }, 409);
          }
        }
        if (!text) return c.json({ ok: false, error: { message: "回复不能改成空白" } }, 400);
        const updated = store.patchMessage(agentId, messageId, {
          text,
          bubbles: [text],
          voice: null,
          editedAt: new Date().toISOString(),
          userRefined: true,
        });
        diagnostics({ event: "message.refined", agentId, messageId, mode: "edit" });
        return c.json({ ok: true, message: updated });
      });

      app.post("/thread/:agentId/refine/:messageId/regenerate", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        if (!store.getGlobalSettings().messageRefine) return c.json({ ok: false, error: { message: "回复修整入口还没打开" } }, 403);
        const thread = store.getThread(agentId);
        const index = thread.messages.findIndex((row) => row.id === messageId);
        const message = index >= 0 ? thread.messages[index] : null;
        const lastAssistant = thread.messages.findLast((row) => row.role === "assistant" && !row.recalled);
        if (!message || message.role !== "assistant" || !isSpeechMessage(message) || lastAssistant?.id !== messageId) {
          return c.json({ ok: false, error: { message: "只能重新生成最后一条伙伴回复" } }, 409);
        }
        const repliedTo = thread.messages.slice(0, index).findLast((row) => row.role === "user" && !row.recalled && isSpeechMessage(row))?.id ?? null;
        // 生成期间她可能又发了新消息（或者清了聊天），那这次重做的结果就不该再往上贴。
        const gen = threadGeneration(agentId);
        const made = await composeReply(agentId, {
          repliedTo,
          excludeMessageId: messageId,
          replaceMessageId: messageId,
          isCurrent: () => threadGeneration(agentId) === gen
            && store.getThread(agentId).messages.findLast((row) => row.role === "assistant" && !row.recalled)?.id === messageId,
        });
        if (!made.ok) {
          const stale = made.reason === "stale";
          return c.json({ ok: false, error: { message: stale ? "这条回复已经不是最后一条了，刷新看看再重做" : "这次没生成出新的回复" } }, 409);
        }
        diagnostics({ event: "message.refined", agentId, messageId, mode: "regenerate" });
        return c.json({ ok: true, messageId, bubbles: made.bubbles });
      });

      app.delete("/thread/:agentId/refine/:messageId", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        const startedAt = Date.now();
        if (!store.getGlobalSettings().messageRefine) return c.json({ ok: false, error: { message: "回复修整入口还没打开" } }, 403);

        try {
          const result = await queueMemoryJob(agentId, async () => {
            const thread = store.getThread(agentId);
            const index = thread.messages.findIndex((row) => row.id === messageId);
            const message = index >= 0 ? thread.messages[index] : null;
            if (!message) {
              return { ok: false, status: 404, message: "这条已经不在聊天记录里了" };
            }
            // 戳一戳：只清聊天账，不碰记忆，也不要求“必须是最后一条”（它不进上下文）。
            if (["poke", "action"].includes(message.kind)) {
              const removedAction = store.removeActionMessage(agentId, messageId);
              if (!removedAction) return { ok: false, status: 409, message: "这条已经变了，刷新看看再删" };
              diagnostics({ event: "action.deleted", agentId, messageId, from: removedAction.role === "user" ? "user" : "partner" });
              return { ok: true, action: true, messageId };
            }
            if (message.role !== "assistant") {
              return { ok: false, status: 404, message: "这条伙伴回复已经不在聊天记录里了" };
            }
            const latest = thread.messages.findLast((row) => row.role === "assistant" && !row.recalled);
            if (latest?.id !== messageId) {
              return { ok: false, status: 409, message: "只能删除最后一轮伙伴回复，刷新看看再删" };
            }
            const activeTurnStatuses = new Set(["pending", "generating"]);
            const inFlight = pendingReplies.has(agentId)
              || deliveringReplies.has(agentId)
              || autonomousLanes.has(agentId)
              || [...turns.values()].some((turn) => turn.agentId === agentId && activeTurnStatuses.has(turn.status));
            if (inFlight) return { ok: false, status: 409, message: "伙伴正在处理消息，等这轮结束后再删哈" };

            const removed = store.removeAssistantReply(agentId, messageId);
            if (!removed) return { ok: false, status: 409, message: "这条回复已经变了，刷新看看再删" };

            const favoriteCount = store.removeFavoritesByMessage(agentId, messageId);
            let voiceCleanupFailed = false;
            let topicAngleCount = 0;
            if (removed.message.topicId) {
              const cleaned = removeTopicAngleByMessage(store.getTopicBook(agentId), removed.message.topicId, messageId, removed.message.at);
              topicAngleCount = cleaned.removed;
              if (topicAngleCount) store.saveTopicBook(agentId, cleaned.book);
            }
            for (const format of ["wav", "mp3"]) {
              const file = voiceFile(agentId, messageId, format);
              try { if (file) fs.rmSync(file, { force: true }); }
              catch (error) {
                voiceCleanupFailed = true;
                diagnostics({ event: "message.delete.voice-cleanup.failed", agentId, messageId, error: describeError(error) });
              }
            }
            if (removed.memoryCleanup.profileCleared) store.setPartnerSettings(agentId, { profileRefreshedAt: null });
            const pending = store.getPendingReply(agentId);
            if (removed.repliedTo && (pending?.triggerMessageId ?? pending?.messageId) === removed.repliedTo) store.clearPendingReplyIf(agentId, removed.repliedTo);
            diagnostics({ event: "message.deleted", agentId, messageId, restoredUnread: removed.restoredUnread, favoriteCount, topicAngleCount });
            return { ok: true, repliedTo: removed.repliedTo, restoredUnread: removed.restoredUnread, favoriteCount, voiceCleanupFailed, memoryCleanup: removed.memoryCleanup };
          });

          if (!result) return c.json({ ok: false, error: { message: "删除没有完成，刷新后再试一次" } }, 500);
          if (!result.ok) return c.json({ ok: false, error: { message: result.message } }, result.status);

          // 戳一戳删完就完了：没有记忆要重建，也没有未读要重排。
          if (result.action) return c.json({ ok: true, messageId, action: true });

          // 旧摘要先在 removeAssistantReply 里清走，剩下的重建延后排（后台慢活不堵她下一次操作）。
          threadRebuild.schedule(agentId, { ledgerDay: result.memoryCleanup.ledgerDay });
          // 删掉的最后一轮回复没了，她那句话就退回“还没被看到”。照正常节奏重走一遍：
          // ta按手机在不在手、睡没睡那套慢慢摸到它，再决定接还是只表示看到了。
          // 所以这不是“删了就重发”，是这轮从头来。
          if (result.restoredUnread && result.repliedTo && !hasReplyInFlight(agentId)) {
            const settings = store.getPartnerSettings(agentId);
            const plan = planReply({ phone: settings.phone, now: new Date(), sleep: settings.sleep });
            store.setPartnerSettings(agentId, { phone: plan.phone });
            scheduleReply(agentId, { plan, messageId: result.repliedTo });
            diagnostics({ event: "message.delete.requeued", agentId, triggerMessageId: result.repliedTo, mode: plan.mode });
          }
          const elapsedMs = Date.now() - startedAt;
          if (elapsedMs > 5000) diagnostics({ event: "message.delete.slow", agentId, messageId, elapsedMs });
          return c.json({ ok: true, messageId, repliedTo: result.repliedTo, restoredUnread: result.restoredUnread, favoriteCount: result.favoriteCount, voiceCleanupFailed: result.voiceCleanupFailed });
        } catch (error) {
          // 不让它变成一个只有英文一句的 500：把她能看懂的话给出去，原因留在账本里。
          diagnostics({ event: "message.delete.failed", agentId, messageId, elapsedMs: Date.now() - startedAt, error: describeError(error) });
          return c.json({ ok: false, error: { message: "删除没有完成，稍后再试一次" } }, 500);
        }
      });

      app.post("/thread/:agentId/retract/:messageId", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
        if (!message) return c.json({ ok: false, error: { message: "这条消息已经不在聊天记录里了" } }, 404);
        const active = [...turns.values()].find((turn) => turn.agentId === agentId && turn.userMessageId === messageId);
        const verdict = recallEligibility(message, {
          processing: Boolean(active && ["pending", "generating", "ready"].includes(active.status)),
          delivering: deliveringReplies.has(agentId),
        });
        if (!verdict.ok) {
          const messages = {
            expired: "这条消息已经发出去一阵了，不能撤回",
            processing: "ta已经开始看这条消息了，现在撤回会把上下文扯断",
            replying: "ta已经在接这条消息了，现在撤回会把上下文扯断",
            "not-user": "只能撤回自己发出的消息",
          };
          return c.json({ ok: false, error: { message: messages[verdict.reason] ?? "这条消息现在不能撤回" } }, 409);
        }
        let result;
        if (verdict.read) {
          result = store.patchMessage(agentId, messageId, {
            kind: "recalled",
            text: "你撤回了一条消息",
            bubbles: null,
            recalled: true,
            recalledAt: new Date().toISOString(),
            // 撤回的消息上不该还挂着她递的小东西
            partnerFeed: null,
          });
        } else {
          result = store.patchMessage(agentId, messageId, {
            text: "你撤回了一条消息",
            bubbles: null,
            recalled: true,
            recallMode: "hard",
            recalledAt: new Date().toISOString(),
            partnerFeed: null,
          });
          const knowing = store.getKnowing(agentId);
          const relationship = retractRelationshipSource(knowing.relationship, messageId);
          const hobbies = knowing.hobbies.filter((hobby) => !hobby.sourceIds?.includes(messageId));
          if (relationship || hobbies.length !== knowing.hobbies.length) {
            store.saveKnowing(agentId, { ...knowing, ...(relationship ? { relationship } : {}), hobbies });
          }
          store.removeFactsBySource(agentId, messageId);
          if (store.getPendingReply(agentId) && shouldCancelScheduledReply(store.getThread(agentId).messages)) {
            cancelScheduledReply(agentId);
          }
        }
        store.revokePartnerGuidesBySource(agentId, messageId);
        store.revokeUserGuidesBySource(messageId);
        const pending = store.getPendingReply(agentId);
        if ((pending?.triggerMessageId ?? pending?.messageId) === messageId) cancelScheduledReply(agentId);
        for (const [key, generation] of voiceGenerations) {
          if (generation.agentId === agentId && generation.triggerMessageId === messageId) voiceGenerations.delete(key);
        }
        diagnostics({ event: "message.retracted", agentId, messageId, read: verdict.read });
        return c.json({ ok: true, mode: verdict.read ? "placeholder" : "removed", message: result, expiresAt: verdict.expiresAt });
      });

      app.get("/attachment/:agentId/:id", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法" } }, 400);
        // 还没发出去的私藏稿子：常规附件这条路读不到。它只在两处露面——发出去之后当旧图，或者当表情气泡。
        if (isPendingShareDraft(agentId, String(c.req.param("id") ?? ""))) {
          return c.json({ ok: false, error: { message: "图片不存在" } }, 404);
        }
        const attachment = readAttachment(c.req.param("id"), agentId);
        if (!attachment) return c.json({ ok: false, error: { message: "图片不存在" } }, 404);
        return c.body(attachment.data, 200, {
          "content-type": attachment.mimeType,
          "cache-control": "private, max-age=31536000, immutable",
        });
      });

      app.post("/voice/test", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const submittedConfig = normalizeVoiceModelConfig(body?.modelConfig);
          if (submittedConfig.apiKey === "********") {
            submittedConfig.apiKey = activeVoiceModel(store.getGlobalSettings()).apiKey || "";
          }
          const result = await synthesizeVoice(ctx, {
            text: String(body?.text || "你好呀，这是茶话会的语音试听。" ).slice(0, 120),
            voiceId: String(body?.voiceId || "female-shaonv"),
            modelConfig: submittedConfig,
          });
          return c.body(result.audio, 200, {
            "content-type": result.format === "mp3" ? "audio/mpeg" : "audio/wav",
            "cache-control": "no-store",
            "x-chahuahui-voice-model": result.model || "",
          });
        } catch (error) {
          return c.json({ ok: false, error: { message: String(error?.message ?? error).slice(0, 240) } }, 400);
        }
      });

      const imageReferenceOperations = registerImageReferenceRoutes(app, {
        references: imageReferences, view: imagePartnerView, getPersona, listPartners, bus: ctx.bus,
        generate: options => {
          const choice = normalizeImageModelPatch(store.getGlobalSettings().imageModel);
          return generateViaHost(ctx, { ...options, provider: choice.provider || undefined, model: choice.model || undefined });
        },
      });

      // 生图：列出宿主里能用哪几家的哪个模型。不给密钥，只用已登录的账号。
      app.get("/image/models", async (c) => {
        try {
          const data = await listHostImageProviders(ctx);
          const providers = Object.values(data?.providers ?? {}).map((row) => ({
            id: String(row?.providerId ?? ""),
            name: String(row?.displayName ?? row?.providerId ?? ""),
            hasCredentials: row?.hasCredentials !== false,
            models: (Array.isArray(row?.models) ? row.models : []).map((m) => ({
              id: String(m?.id ?? ""),
              name: String(m?.displayName ?? m?.name ?? m?.id ?? ""),
            })),
          }));
          return c.json({ ok: true, providers, selection: data?.selection ?? null });
        } catch (error) {
          return c.json({ ok: false, error: { message: String(error?.message ?? error).slice(0, 300) } }, 400);
        }
      });

      // 生图跑一次真请求，只回图片本身，不写聊天也不落盘。
      // 设置页拿到它就能直接显示一张缩略图，比任何“连接正常”的字都硬。
      app.post("/image/test", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const choice = normalizeImageModelPatch(body?.modelConfig);
          const startedAt = Date.now();
          const result = await generateViaHost(ctx, {
            prompt: String(body?.prompt || "一只橘猫坐在纸箱里，窗边自然光").slice(0, 300),
            ratio: "1:1",
            quality: "auto",
            provider: choice.provider || undefined,
            model: choice.model || undefined,
          });
          const mime = mimeOfImageBytes(result.bytes);
          return c.json({
            ok: true,
            image: `data:${mime};base64,${result.bytes.toString("base64")}`,
            ms: Date.now() - startedAt,
            provider: result.provider,
            model: result.model,
            extraFiles: Math.max(0, Number(result.count) - 1),
          });
        } catch (error) {
          return c.json({ ok: false, error: { message: String(error?.message ?? error).slice(0, 300) } }, 400);
        }
      });

      app.post("/voice/:agentId/:messageId/played", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
        if (!message?.voice || message.voice.status !== "ready") {
          return c.json({ ok: false, error: { message: "这条语音还没准备好" } }, 404);
        }
        const playedAt = message.voice.playedAt || new Date().toISOString();
        const updated = store.patchMessage(agentId, messageId, { voice: { ...message.voice, playedAt } });
        diagnostics({ event: "voice.played", agentId, messageId });
        return c.json({ ok: true, playedAt, message: updated });
      });

      app.get("/voice/:agentId/:messageId", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const messageId = String(c.req.param("messageId") ?? "").trim();
        const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
        // 她的录音是 webm/ogg，伙伴合成的是 mp3/wav：按消息上写的格式取文件，不一律当 wav（2026-12-07）。
        const declared = String(message?.voice?.format ?? "").toLowerCase();
        const format = VOICE_CONTENT_TYPE.has(declared) ? declared : "wav";
        const file = voiceFile(agentId, messageId, format);
        if (!file || !message?.voice || message.voice.status !== "ready" || !fs.existsSync(file)) {
          return c.json({ ok: false, error: { message: "这条语音还没准备好" } }, 404);
        }
        if (!Number.isFinite(message.voice.durationMs) || message.voice.durationMs <= 0) {
          const durationMs = audioDurationMs(fs.readFileSync(file), format);
          if (durationMs) store.patchMessage(agentId, messageId, { voice: { ...message.voice, durationMs } });
        }
        return c.body(fs.readFileSync(file), 200, {
          "content-type": VOICE_CONTENT_TYPE.get(format) ?? "audio/wav",
          "cache-control": "private, max-age=31536000, immutable",
          "accept-ranges": "bytes",
        });
      });

      // ── 打电话（2026-12-07；2026-12-12 拆成听、想、说三段）──────────
      //
      // 宿主只给一次性转写和一次性合成，没有真流式（查到真流式之前先按这个降级走）。
      // 所以一句话分三段：① /call/listen 收她那截录音，转成字就先回，拿 turnId 认这一轮；
      // ② /call/reply 只让模型接一句，出了字就回；③ /call/speak 只把已经生成的那句合成成声音。
      // 三段共用一个 turnId：已算好的再来一次就把结果还回去，并发重复的直接 409，
      // 不会把模型和合成白跑第二遍；挂断之后的回包一律不算数。
      // 通话本身不往聊天里落字，正常挂断了才把两边真的收到的话存成一份通话记录。
      const callSessions = new Map();
      const endedCalls = new Map(); // 最近的回执即可；旧请求即使被淘汰也不会再次落库。
      const CALL_IDLE_MS = 15 * 60_000;
      // 拨号：她点了电话之后，先记一条“正在响”，接不接由判定决定（2026-12-14）。
      // 响的时间是她等的那几秒，过时就算这通没打通，不留下任何会话。
      const callDials = new Map();
      const CALL_DIAL_TTL_MS = 60_000;
      /** 同一阵里的连拨：一分钟内又拨一次，那边更容易接。 */
      const callRedials = new Map();
      const CALL_TRANSCRIPT_TURNS = 60;
      // 只留最近几轮给后两段认领：认不回的轮次说明界面已经错过了，别一直挂着录音。
      const CALL_PENDING_TURNS = 8;

      // 关页时结束请求可能没送达。复用已有巡检归档，不在十几分钟后补发过时的邀请。
      archiveIdleCalls = () => {
        for (const session of callSessions.values()) {
          if (Date.now() - session.at <= CALL_IDLE_MS) continue;
          try { archiveCall(session, session.at); }
          catch { diagnostics({ event: 'call.archive.failed', agentId: session.agentId }); }
        }
      };

      function callSessionOf(agentId, callId) {
        const key = String(callId ?? "");
        const session = callSessions.get(key) ?? null;
        if (!session || session.agentId !== agentId) return null;
        if (Date.now() - session.at > CALL_IDLE_MS) {
          archiveCall(session, session.at);
          return null;
        }
        return session;
      }

      function callJsonError(c, status, code, message, extra = null) {
        return c.json({ ok: false, error: { code, message, ...(extra ?? {}) } }, status);
      }

      /** 这场还活着没有：编号都没给是请求写错了，找不到则是已经结束或过期。 */
      function callLiveSessionOf(agentId, callId) {
        if (!String(callId ?? "").trim()) return { error: "no-call", session: null };
        const session = callSessionOf(agentId, callId);
        return session ? { error: null, session } : { error: "ended", session: null };
      }

      /** 后两段共用的认领：这场归这个伙伴、这一轮归这一场、都还没过期。 */
      function callStageOf(agentId, callId, turnId) {
        const live = callLiveSessionOf(agentId, callId);
        if (live.error) return { ...live, turn: null };
        const id = String(turnId ?? "").trim();
        if (!id) return { error: "no-turn", session: live.session, turn: null };
        const turn = live.session.pending.get(id) ?? null;
        return turn
          ? { error: null, session: live.session, turn }
          : { error: "unknown-turn", session: live.session, turn: null };
      }

      /** 三个阶段的错误回包统一从这里出，界面按 code 分：结束了、认不回、正在跑。 */
      function callStageError(c, error) {
        if (!error) return null;
        if (error === "no-call") return callJsonError(c, 400, "CALL_ID_MISSING", "缺少这场电话的编号");
        if (error === "no-turn") return callJsonError(c, 400, "CALL_TURN_MISSING", "缺少这一轮的编号");
        if (error === "unknown-turn") return callJsonError(c, 409, "CALL_TURN_UNKNOWN", "这一轮已经过去了");
        return callJsonError(c, 409, "CALL_ENDED", "这一场电话已经结束了");
      }

      /**
       * 递给模型的一条历史：形状照 app-contract 来——
       * 她说的给字符串，ta 自己说过的给 parts 数组。
       *
       * 宿主只收这个形状（2026-12-12 14:07 现场：两次 models.stream.failed
       * 都是「assistant.content must be an array.」，紧跟着 call.reply.failed，
       * 那句回复压根没轮到合成——这里按字符串递了 ta 的历史，整条流当场被打回）。
       */
      function callHistoryMessage(role, text) {
        const body = String(text ?? "");
        return role === "assistant"
          ? { role: "assistant", content: [{ type: "text", text: body }] }
          : { role: "user", content: body };
      }

      /** 电话里的那一句：只要口语、短、不分条，不描述画面也不发链接。 */
      async function draftCallReply(agentId, session) {
        const knowing = store.getKnowing(agentId);
        const mood = store.getPartnerMood(agentId);
        const [persona, catalog, agentRef, partnerRows] = await Promise.all([
          getPersona(agentId), ctx.models.list(), agentDefaultModel(agentId), listPartners().catch(() => []),
        ]);
        const partnerName = (partnerRows ?? []).find((row) => row.id === agentId)?.name || agentId;
        const choice = resolveModelChoice(catalog, {
          partnerRef: store.getPartnerSettings(agentId).model,
          globalRef: store.getGlobalSettings().model,
          agentRef,
        });
        const recent = store.getThread(agentId).messages
          .filter((row) => !row.recalled && row.role && String(row.text ?? "").trim() && ["user", "assistant"].includes(row.role))
          .slice(-8)
          .map((row) => callHistoryMessage(row.role, String(row.text).slice(0, 800)));
        const said = session.turns.slice(-12)
          .map((row) => callHistoryMessage(row.role === "assistant" ? "assistant" : "user", row.text));
        const result = await generateReply(ctx, {
          systemPrompt: [
            renderPersona(persona, { userName: USER_NAME, nameFallback: true }),
            relationshipNote(effectiveRelationship(knowing), knowing.relationSeed),
            callSceneNote({ partnerName, userName: USER_NAME, initiatedBy: session.initiatedBy, note: session.note }),
            TRANSCRIPT_TOLERANCE_TEXT,
            "像真的在讲电话：口语、短句，一到两句，最多六十个字；不分条、不写旁白或动作、不描述画面、不发链接、不念表情。",
            "听不清或不知道该说什么，就照实问一句，别硬接。",
            "电话里不能发一起听卡，也不要凭自己想法在挂断后补一张邀请。只有她在这通电话里明确开口要你邀她一起听歌、而你也答应了，才在道别那一轮句末加 [[INVITE_AFTER_CALL]]；没聊到听歌、只是闲聊别的事（壁纸、家务、今天忙什么），一律不加。她只是聊到某首歌、约改天、或者她说她来邀你，也不加。约定具体曲目就用《歌名》写清楚，没约定曲目才会邀你此刻正在放的；想取消约定用 [[CANCEL_INVITE]]。可以和挂断标记连用，别提前说已发。",
            callHangupGuidance({ personality: knowing.personality, relationship: effectiveRelationship(knowing), mood }),
          ].filter(Boolean).join("\n\n"),
          messages: [...recent, ...said],
          catalog,
          modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
          diagnostics,
          maxTokens: 300,
          retryDelaysMs: [],
          allowUtilityFallback: false,
          usageTag: { agentId, kind: "chat" },
        });
        const action = readCallAction(stripTimeHeader(String(result.text ?? '').trim()));
        const replyText = cleanVoice(action.text, 'voice').trim().slice(0, 200);
        return { ...action, replyText };
      }

      /**
       * 她现在有没有一通挂着（2026-12-13）。
       *
       * 前端拉消息时顺便问一句：悬浮条按这个出现，三分钟一过就自己散，
       * 同时落一笔没接（只落一次，两人抢着拉不会重复写）。
       */
      app.get("/call/invite", (c) => {
        // 不带 agentId：挂着的那一通可能来自任何一位伙伴，界面自己核是谁。
        if (store.getGlobalSettings().callInviteEnabled !== true) return c.json({ ok: true, invite: null });
        expireCallInvite();
        const pending = callInviteBook.pending();
        if (!pending) return c.json({ ok: true, invite: null });
          return c.json({ ok: true, invite: {
          agentId: pending.agentId,
          token: pending.token,
          at: pending.at,
          expiresAt: pending.expiresAt,
          note: String(pending.note ?? ""),
          // 铃声（2026-12-14 晚）：手机端照它响，跟桌面同一段。
          ringtone: pickRingtone(store.getPartnerSettings(pending.agentId).callRingtone, pending.agentId),
        } });
      });

      /**
       * 接听或挂断（2026-12-13）。
       *
       * 接听就开一场，开场白由 ta 自己先说一句（不再是那句固定的「我在听」）；
       * 挂断只落一笔账，铃声在前端当场停。
       */
      app.post("/call/invite/answer", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const token = String(body?.token ?? "");
        const action = body?.action === "reject" ? "reject" : "accept";
        if (!isValidPartnerId(agentId)) return callJsonError(c, 400, "INVALID_PARTNER_ID", "伙伴 ID 不合法");
        const pending = callInviteBook.pending();
        // 已经过期、已经接过、或者不是这一位的：一律当过去，不重新造一通。
        if (!pending || pending.token !== token || pending.agentId !== agentId) {
          return callJsonError(c, 409, "CALL_INVITE_GONE", "这通电话已经过去了");
        }
        if (action === "reject") {
          callInviteBook.settle(token, "rejected");
          appendCallInviteResult(agentId, { token, state: "rejected" });
          diagnostics({ event: "call.invite.rejected", agentId });
          return c.json({ ok: true, accepted: false });
        }
        const globalSettings = store.getGlobalSettings();
        const partnerSettings = store.getPartnerSettings(agentId);
        const voiceId = effectivePartnerVoice(partnerSettings, globalSettings)?.voiceId ?? "";
        // 原话现在挂在账本上（聊天里不再落中间态）：settle 之前取出来。
        const pendingRow = callInviteBook.pending();
        const note = String(pendingRow?.token === token ? pendingRow.note : "").trim();
        const callId = `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const session = {
          agentId, callId, startedAt: new Date().toISOString(), at: Date.now(), voiceId,
          initiatedBy: "partner", note,
          turns: [], pending: new Map(), listening: false,
        };
        callSessions.set(callId, session);
        callInviteBook.settle(token, "accepted");
        // 旧账里可能还留着那条「想给你打个电话」（2026-12-14 之前落的）：顺手改成已接通。
        const row = store.getThread(agentId).messages.find((m) => m?.callInvite?.token === token) ?? null;
        if (row) {
          try {
            store.patchMessage(agentId, row.id, { callInvite: { ...row.callInvite, state: "accepted", at: new Date().toISOString() } });
          } catch { /* 记不上不影响这一通 */ }
        }
        const phase = (() => {
          const hour = new Date().getHours();
          return hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午" : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
        })();
        let opening = "";
        try {
          // 开场白得接得上由头，不能只“喂”一声：把最近聊过的几句一起递进去。
          let recentLines = [];
          try {
            recentLines = [...store.peekThread(agentId).messages]
              .filter((row) => !row.recalled && !row.kind && (row.role === "user" || row.role === "assistant") && String(row.text ?? "").trim())
              .slice(-6)
              .map((row) => `${row.role === "user" ? "她" : "你"}：${String(row.text).replace(/\s+/gu, " ").trim().slice(0, 120)}`);
          } catch { recentLines = []; }
          opening = await askCheap(
            "你在给她打电话，她刚接起来。说第一句：口语，短，一句，二十字以内；不写旁白、不描述动作、不发链接。接着你拨出去时想说的开口；想听声音或者好久没聊的，就顺口带点自己在做的事或问她一句，别只顾着打招呼、也别一接通就说「没别的事」把话头丢回给她。",
            `现在是${phase}。${note ? `你拨出去时想说的是：「${note}」。` : ""}${recentLines.length ? `你们之前聊过的（旧在前）：\n${recentLines.join("\n")}\n` : ""}她接起来了，你说什么？`,
            120,
          );
        } catch { opening = ""; }
        const greeting = stripTimeHeader(cleanVoice(String(opening ?? ""), "voice")).trim().slice(0, 80) || "喂，是我。";
        // 开场白也存成一个回合（2026-12-14 晚）：前端拿 greetingTurnId 去 /call/speak 合成、播完才落字幕，
        // 不再是一接起来就凭空挂一行没声音的字。
        const greetingTurnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const greetingAt = new Date().toISOString();
        session.turns.push({ role: "assistant", text: greeting, at: greetingAt });
        session.pending.set(greetingTurnId, {
          id: greetingTurnId, at: greetingAt, transcript: "", durationMs: 0,
          replyText: greeting, audio: null, replying: false, speaking: false,
        });
        diagnostics({ event: "call.invite.accepted", agentId, callId });
        return c.json({ ok: true, accepted: true, callId, greeting, greetingTurnId });
      });

      /**
       * 她拨出去，先响着（2026-12-14）。
       *
       * 原来那颗电话是秒接，点下去那边立刻「接通了」。现在先问一句「ta 这会儿会不会接」：
       * 睡着、手上忙、刚认识、心情低落，都会让这一通变慢或者干脆接不起来。
       * 这里不建会话：没接通的电话不该在内存里留一场空的。
       */
      app.post("/call/dial", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { message: "伙伴 ID 不合法" } }, 400);
        const now = new Date();
        for (const [id, row] of callDials) if (now.getTime() - row.at > CALL_DIAL_TTL_MS) callDials.delete(id);

        const settings = store.getPartnerSettings(agentId);
        const knowing = store.getKnowing(agentId);
        const busy = workBusyLevel(workBusy, { at: now.getTime() });
        const sleeping = Boolean(sleepWindows(settings.sleep, now)?.sleeping);
        const lastUser = [...store.getThread(agentId).messages].reverse().find((m) => m?.role === "user" && !m.recalled) ?? null;
        const gapMinutes = lastUser?.at ? (now.getTime() - Date.parse(lastUser.at)) / 60000 : null;
        const previous = callRedials.get(agentId);
        const redialCount = previous && now.getTime() - previous.at < 60_000 ? previous.count : 0;

        const plan = planIncomingCall({
          now,
          relationship: effectiveRelationship(knowing),
          personality: knowing.personality,
          mood: store.getPartnerMood(agentId),
          busy,
          sleeping,
          lastTalkMinutes: Number.isFinite(gapMinutes) ? gapMinutes : null,
          redialCount,
        });
        callRedials.set(agentId, { at: now.getTime(), count: redialCount + 1 });

        if (!plan.answer) {
          diagnostics({ event: "call.dial.missed", agentId, reason: plan.reason, busy, sleeping, refuse: plan.refuse === true });
          return c.json({
            ok: true, dialId: null, willAnswer: false, refuse: plan.refuse === true,
            answerAfterMs: plan.afterMs, reason: plan.reason, line: dialMissLine(plan.reason),
          });
        }
        const dialId = `dial_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        callDials.set(dialId, { agentId, at: now.getTime(), busy, sleeping });
        diagnostics({ event: "call.dial.ringing", agentId, afterMs: plan.afterMs, busy, sleeping, redial: redialCount });
        return c.json({
          ok: true, dialId, willAnswer: true, refuse: false,
          answerAfterMs: plan.afterMs, reason: plan.reason, line: "",
        });
      });

      /**
       * 响够了，那边接起来（2026-12-14）。
       *
       * 建会话这一步挪到这里：只有真接通的电话才在内存里留一场。
       * 开场白也从固定那句换成 ta 自己现编——深夜被吵醒和刚聊完是两种语气。
       */
      app.post("/call/answer", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const dialId = String(body?.dialId ?? "");
        const dial = callDials.get(dialId) ?? null;
        if (!dial || dial.agentId !== agentId) return callJsonError(c, 409, "DIAL_GONE", "这通电话已经过去了");
        callDials.delete(dialId);
        const globalSettings = store.getGlobalSettings();
        const partnerSettings = store.getPartnerSettings(agentId);
        const voiceId = effectivePartnerVoice(partnerSettings, globalSettings)?.voiceId ?? "";
        const callId = `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const session = {
          agentId, callId, startedAt: new Date().toISOString(), at: Date.now(), voiceId,
          initiatedBy: "user",
          turns: [], pending: new Map(), listening: false,
        };
        callSessions.set(callId, session);
        const lastUser = [...store.getThread(agentId).messages].reverse().find((m) => m?.role === "user" && !m.recalled) ?? null;
        const gapMinutes = lastUser?.at ? (Date.now() - Date.parse(lastUser.at)) / 60000 : null;
        const spec = callAnswerSpec({
          lastTalkMinutes: Number.isFinite(gapMinutes) ? gapMinutes : null,
          busy: dial.busy,
          sleeping: dial.sleeping,
        });
        let opening = "";
        try {
          opening = await askCheap(spec.systemPrompt, spec.userText, 120);
        } catch { opening = ""; }
        const greeting = stripTimeHeader(cleanVoice(String(opening ?? ""), "voice")).trim().slice(0, 80) || "喂。";
        // 开场白存成回合（2026-12-14 晚）：前端拿它去合成语音，播完了才落进聊天流。
        const greetingTurnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const greetingAt = new Date().toISOString();
        session.turns.push({ role: "assistant", text: greeting, at: greetingAt });
        session.pending.set(greetingTurnId, {
          id: greetingTurnId, at: greetingAt, transcript: "", durationMs: 0,
          replyText: greeting, audio: null, replying: false, speaking: false,
        });
        diagnostics({ event: "call.answered", agentId, callId, busy: dial.busy, sleeping: dial.sleeping });
        return c.json({ ok: true, callId, greeting, greetingTurnId });
      });

      // 直连接通（老入口，测试和兜底用）：桌面已改走 /call/dial + /call/answer 两段。
      app.post("/call/start", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { message: "伙伴 ID 不合法" } }, 400);
        const globalSettings = store.getGlobalSettings();
        const partnerSettings = store.getPartnerSettings(agentId);
        const voiceId = effectivePartnerVoice(partnerSettings, globalSettings)?.voiceId ?? "";
        const callId = `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        callSessions.set(callId, {
          agentId, callId, startedAt: new Date().toISOString(), at: Date.now(), voiceId,
          initiatedBy: "user",
          turns: [], pending: new Map(), listening: false,
        });
        diagnostics({ event: "call.started", agentId, callId });
        return c.json({ ok: true, callId, greeting: "接通了，我在听，你说吧" });
      });

      /**
       * 转写能选哪些模型（2026-12-12）。
       *
       * 首选宿主那本媒体供应商账（capability=speech_recognition）——那里才是真正能转写的模型；
       * 宿主没给这扇门、或没授权，就退一步从聊天模型目录里挑名字像转写的；
       * 两边都空就返回空单，让设置页改手填——不编一份假清单糊弄她。
       */
      app.get("/voice-transcript/models", async (c) => {
        const out = { ok: true, source: "host", models: [], reason: "" };
        try {
          const result = await ctx.bus.request("provider:media-providers", { capability: "speech_recognition" }, { timeout: 20_000 });
          const providers = result?.providers && typeof result.providers === "object" ? result.providers : {};
          for (const [providerId, entry] of Object.entries(providers)) {
            const models = Array.isArray(entry?.models) ? entry.models : [];
            const providerLabel = String(entry?.provider?.label ?? entry?.provider?.name ?? providerId);
            for (const model of models) {
              const id = String(model?.id ?? model?.model ?? "").trim();
              if (!id) continue;
              out.models.push({
                provider: providerId,
                model: id,
                providerLabel,
                label: String(model?.displayName ?? model?.name ?? id),
              });
            }
          }
        } catch (error) {
          out.reason = describeError(error);
        }
        if (!out.models.length) {
          out.source = "chat";
          try {
            const catalog = await ctx.models.list();
            const rows = Array.isArray(catalog) ? catalog : (catalog?.models ?? []);
            for (const row of rows) {
              const name = String(row?.model ?? row?.id ?? "").trim();
              if (!name || !/whisper|transcri|asr|speech|audio/iu.test(name)) continue;
              out.models.push({
                provider: String(row?.provider ?? ""),
                model: name,
                providerLabel: String(row?.providerLabel ?? row?.provider ?? ""),
                label: String(row?.name ?? name),
              });
            }
          } catch (error) {
            out.reason = out.reason || describeError(error);
          }
        }
        return c.json(out);
      });

      /**
       * 测一下转写这条路通不通（2026-12-12）。
       *
       * 用 0.5 秒静音 WAV：只验地址、Key、模型接不接音频，不验效果，也不耗她的语音额度。
       * 判定分两层：配置类错误（没配、鉴权、连不上）算没通；
       * 其余失败都当成「链路到了，只是这段静音没东西可转」，因为没有任何一句话会因为静音而变得配置错误。
       */
      app.post("/voice-transcript/test", async (c) => {
        const config = normalizeTranscriptConfig(store.getGlobalSettings().voiceTranscript);
        const wav = silentProbeWav(0.5, 8000);
        let result;
        if (config.source === "custom") {
          result = await transcribeWithCustomEndpoint({
            fetchImpl: typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null,
            config,
            bytes: wav,
            format: "wav",
            language: config.language,
          });
        } else {
          const dir = path.join(ctx.dataDir, "v2", "probe");
          const file = path.join(dir, `asr_${Date.now().toString(36)}.wav`);
          try {
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(file, wav);
            result = await transcribeUserVoice(ctx, file, {
              providerId: config.provider,
              modelId: config.model,
              language: config.language,
              timeoutMs: 60_000,
            });
          } finally {
            try { fs.rmSync(file, { force: true }); } catch { /* 探针文件，删不掉不影响结果 */ }
          }
        }
        const raw = `${result?.error ?? ""} ${result?.message ?? ""} ${result?.reason ?? ""}`;
        const kind = classifyTranscriptFailure(raw);
        const configProblem = /not.?configured|没配好|missing-key|没给转写这扇门|not-configured/iu.test(raw) || kind === "auth";
        // blocked 也算没通：宿主拦下域名这事，不能报成“链路到了”（2026-12-12）。
        const reachable = Boolean(result?.ok)
          || (!configProblem && kind !== "network" && kind !== "blocked" && result?.reason !== "not-configured");
        return c.json({
          ok: true,
          reachable,
          kind,
          text: String(result?.text ?? ""),
          reason: String(result?.reason ?? ""),
          detail: String(result?.error ?? result?.message ?? "").slice(0, 300),
          provider: String(result?.providerId ?? config.provider ?? ""),
          model: String(result?.modelId ?? config.model ?? config.modelName ?? ""),
        });
      });

      /**
       * 她的一段语音交给谁转成字（2026-12-12）。
       *
       * 她在设置里指了自定义接口，就走那条（本地模型也走它）；
       * 没指就交给宿主，能带 provider/model 就一并带上，没带就落到系统默认。
       * 自定义那条没通时不偷偷回退：她说用哪条就是哪条，出错就报错，
       * 否则她配了个坏地址也会看起来一切正常，问题埋在别处。
       */
      async function transcribeHerVoice(hostCtx, filePath, bytes, format) {
        const config = normalizeTranscriptConfig(store.getGlobalSettings().voiceTranscript);
        let result;
        if (config.source === "custom") {
          let data = bytes;
          if (!data) {
            try { data = fs.readFileSync(filePath); } catch { data = null; }
          }
          result = await transcribeWithCustomEndpoint({
            fetchImpl: typeof hostCtx?.network?.fetch === "function" ? hostCtx.network.fetch.bind(hostCtx.network) : null,
            config,
            bytes: data,
            format,
            language: config.language,
          });
          if (!result.ok) {
            diagnostics({
              event: "voice.transcribe.custom.failed",
              reason: result.reason,
              kind: classifyTranscriptFailure(`${result.error ?? ""} ${result.message ?? ""}`),
            });
          }
        } else {
          result = await transcribeUserVoice(hostCtx, filePath, {
            providerId: config.provider,
            modelId: config.model,
            language: config.language,
          });
        }
        if (result?.ok) {
          const tidy = tidyTranscript(result.text);
          if (tidy) return { ...result, text: tidy };
        }
        return result;
      }

      // 第一段：收她的录音，只听这一件事。转成字就回，不在这里接话也不合成。
      app.post("/call/listen", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const callId = String(body?.callId ?? "");
        const live = callLiveSessionOf(agentId, callId);
        const rejected = callStageError(c, live.error);
        if (rejected) return rejected;
        const session = live.session;
        if (session.listening) return callJsonError(c, 409, "CALL_BUSY", "上一句还在听");
        const normalized = normalizeUserVoice(body?.voice);
        if (!normalized.ok) return callJsonError(c, 400, "VOICE_REJECTED", normalized.message);
        const dir = path.join(ctx.dataDir, "v2", "call");
        const tempPath = path.join(dir, `${callId.replace(/[^A-Za-z0-9_-]/g, "")}_${Date.now().toString(36)}.${normalized.format}`);
        session.listening = true;
        let asr;
        try {
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(tempPath, normalized.bytes);
          asr = await transcribeHerVoice(ctx, tempPath, normalized.bytes, normalized.format);
        } catch (error) {
          asr = { ok: false, reason: "write-failed", message: "这句没录上", error: describeError(error) };
        } finally {
          try { fs.rmSync(tempPath, { force: true }); } catch { /* 临时文件，删不掉不影响这一轮 */ }
          session.listening = false;
        }
        if (!asr?.ok) {
          diagnostics({ event: "call.transcribe.failed", agentId, reason: asr?.reason ?? "unknown" });
          return callJsonError(c, 422, "VOICE_UNHEARD", asr?.message ?? "这句没听清", { reason: asr?.reason ?? "unknown" });
        }
        // 转写这几秒里她可能已经挂了：算到已经结束的那场就不落字、也不建这一轮。
        if (callSessions.get(callId) !== session) return callStageError(c, "ended");
        const turnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const at = new Date().toISOString();
        // 只有真的听到的话才进记录：没听清、没接上、没合成的都不算。
        if (withdrawsInvite(asr.text)) session.invite = null;
        session.turns.push({ role: "user", text: asr.text, at, durationMs: asr.durationMs || normalized.durationMs });
        session.pending.set(turnId, {
          id: turnId, at, transcript: asr.text, durationMs: asr.durationMs || normalized.durationMs,
          replyText: "", audio: null, replying: false, speaking: false,
        });
        while (session.pending.size > CALL_PENDING_TURNS) session.pending.delete(session.pending.keys().next().value);
        session.at = Date.now();
        diagnostics({ event: "call.listened", agentId, callId, turnId });
        return c.json({ ok: true, transcript: asr.text, turnId });
      });

      // 第二段：只让模型接一句。不合成、也不把结果写成回包以外的形式。
      app.post("/call/reply", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const callId = String(body?.callId ?? "");
        const stage = callStageOf(agentId, callId, body?.turnId);
        const rejected = callStageError(c, stage.error);
        if (rejected) return rejected;
        const { session, turn } = stage;
        // 已经生成过：同一个 turnId 再来一次就把那句还回去，不再跑一次模型。
        if (turn.replyText) return c.json({ ok: true, replyText: turn.replyText, hangup: turn.hangup === true, repeated: true });
        if (turn.replying) return callJsonError(c, 409, "CALL_BUSY", "这句已经在接了");
        turn.replying = true;
        let replyText = "";
        try {
          const draft = await draftCallReply(agentId, session);
          replyText = draft.replyText;
          turn.hangup = draft.hangup;
          turn.action = draft;
        } catch (error) {
          diagnostics({ event: "call.reply.failed", agentId, error: describeError(error) });
        } finally {
          turn.replying = false;
        }
        // 等模型的这几秒里她可能已经挂了：这一轮就不算，也不往已经归档的那场里塞话。
        if (callSessions.get(callId) !== session) {
          diagnostics({ event: "call.reply.orphaned", agentId, callId, turnId: turn.id });
          return callStageError(c, "ended");
        }
        if (!replyText) return callJsonError(c, 503, "CALL_REPLY_EMPTY", "这轮没接上话");
        if (session.turns.at(-1)?.role === 'user' && session.turns.at(-1)?.text === turn.transcript) {
          const next = nextInvite(session.invite ?? null, turn.transcript, turn.action);
          if (next && next !== session.invite && asksMusicInvite(turn.transcript)) {
            next.replaceInviteId = pendingPartnerInvite(expireStaleTogether()?.together, agentId);
          }
          session.invite = next;
        }
        session.turns.push({ role: "assistant", text: replyText, at: new Date().toISOString() });
        turn.replyText = replyText;
        session.at = Date.now();
        return c.json({ ok: true, replyText, hangup: turn.hangup });
      });

      /**
       * 手机上说的那一句（2026-12-14）。
       *
       * 手机页面走的是 http 局域网地址，不是安全上下文，getUserMedia 直接被浏览器拒，
       * 手机上开不了麦。所以她在手机里接了电话就用打字代替声音：这一句照样进 turns
       * 和 pending，后面的 reply / speak 跟录音那一套完全同一条路，不另造一套通话。
       */
      app.post("/call/say", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const callId = String(body?.callId ?? "");
        const live = callLiveSessionOf(agentId, callId);
        const rejected = callStageError(c, live.error);
        if (rejected) return rejected;
        const session = live.session;
        const text = String(body?.text ?? "").replace(/\s+/gu, " ").trim().slice(0, 300);
        if (!text) return callJsonError(c, 400, "SAY_EMPTY", "这一句是空的");
        const turnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const at = new Date().toISOString();
        // 打字来的那句也算真的说过：跟录音转写落同一种账，挂断后通话记录里能看到。
        if (withdrawsInvite(text)) session.invite = null;
        session.turns.push({ role: "user", text, at, durationMs: 0 });
        session.pending.set(turnId, {
          id: turnId, at, transcript: text, durationMs: 0,
          replyText: "", audio: null, replying: false, speaking: false,
        });
        while (session.pending.size > CALL_PENDING_TURNS) session.pending.delete(session.pending.keys().next().value);
        session.at = Date.now();
        diagnostics({ event: "call.said", agentId, callId, turnId });
        return c.json({ ok: true, transcript: text, turnId });
      });

      // 第三段：只把已经生成好的那句合成成声音，音色沿用接通时定下的那个。
      app.post("/call/speak", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const callId = String(body?.callId ?? "");
        const stage = callStageOf(agentId, callId, body?.turnId);
        const rejected = callStageError(c, stage.error);
        if (rejected) return rejected;
        const { session, turn } = stage;
        // 已经合过的再要一次就还同一段，不重跑 TTS。
        if (turn.audio) return c.json({ ok: true, audio: turn.audio, repeated: true });
        if (!turn.replyText) return callJsonError(c, 409, "CALL_REPLY_MISSING", "还没有要念的那一句");
        if (turn.speaking) return callJsonError(c, 409, "CALL_BUSY", "这句已经在念了");
        turn.speaking = true;
        let audio = null;
        try {
          const settings = store.getGlobalSettings();
          const spoken = await synthesizeVoice(ctx, {
            text: turn.replyText,
            voiceId: session.voiceId,
            modelConfig: settings.voiceModel,
            delivery: settings.voiceDelivery !== false,
          });
          audio = {
            data: spoken.audio.toString("base64"),
            format: spoken.format,
            mimeType: spoken.format === "mp3" ? "audio/mpeg" : "audio/wav",
            durationMs: spoken.durationMs,
          };
        } catch (error) {
          // 声音没合成出来也要让她看到字：这一轮照旧算说完了，只是没声（界面上有兜底）。
          diagnostics({ event: "call.voice.failed", agentId, error: describeError(error) });
        } finally {
          turn.speaking = false;
        }
        // 合成这两秒里她挂了就别再给：声音不该在挂断之后才响。
        if (callSessions.get(callId) !== session) {
          diagnostics({ event: "call.voice.orphaned", agentId, callId, turnId: turn.id });
          return callStageError(c, "ended");
        }
        turn.audio = audio;
        session.at = Date.now();
        return c.json({ ok: true, audio });
      });

      function archiveCall(session, endedAt = Date.now()) {
        const { agentId, callId } = session;
        if (!session.turns.length) {
          callSessions.delete(callId);
          diagnostics({ event: 'call.ended.empty', agentId, callId });
          return null;
        }
        const durationMs = Math.max(0, endedAt - Date.parse(session.startedAt));
        const minutes = Math.floor(durationMs / 60_000);
        const seconds = Math.floor((durationMs % 60_000) / 1000);
        const stored = store.appendMessage(agentId, {
          role: "assistant",
          text: `通话 ${minutes ? `${minutes} 分 ` : ""}${seconds} 秒`,
          kind: "call",
          call: {
            startedAt: session.startedAt,
            endedAt: new Date(endedAt).toISOString(),
            durationMs,
            initiatedBy: session.initiatedBy || "",
            turns: session.turns.slice(0, CALL_TRANSCRIPT_TURNS),
          },
          proactive: true,
          form: "word",
          proactiveKind: "call",
          proactiveExpression: "call",
        });
        // 写入成功后再释放；若存储失败，原场次还在，前端可以用同一编号重试。
        if (!stored) throw new Error('通话记录保存失败');
        callSessions.delete(callId);
        endedCalls.set(callId, { agentId, messageId: stored.id });
        if (endedCalls.size > 100) endedCalls.delete(endedCalls.keys().next().value);
        diagnostics({ event: 'call.ended', agentId, callId, turns: session.turns.length, durationMs });
        return stored;
      }

      app.post("/call/end", async (c) => {
        const body = await c.req.json().catch(() => ({}));
        const agentId = String(body?.agentId ?? "").trim();
        const callId = String(body?.callId ?? "");
        const session = callSessions.get(callId) ?? null;
        // 先认人再删：别的伙伴来挂电话，不能把她的这一场抹了。
        if (session && session.agentId !== agentId) {
          diagnostics({ event: "call.end.rejected", agentId, callId });
          return callJsonError(c, 403, "CALL_FORBIDDEN", "这一场不是这位伙伴的电话");
        }
        if (!session) {
          const prior = endedCalls.get(callId);
          return c.json(prior && prior.agentId === agentId
            ? { ok: true, saved: true, messageId: prior.messageId, repeated: true }
            : { ok: true, saved: false });
        }
        const expired = Date.now() - session.at > CALL_IDLE_MS;
        const stored = archiveCall(session, expired ? session.at : Date.now());
        if (!stored) return c.json({ ok: true, saved: false });
        if (session.invite && !expired) {
          const result = await issueMusicInvite(agentId, session.invite.title, '', session.invite.replaceInviteId).catch(() => ({ isError: true }));
          diagnostics({ event: 'music.together.after-call', agentId, ok: !result.isError });
          if (result.isError) {
            const reason = String(result.text ?? '');
            const note = /唯一确定/u.test(reason) ? '我没在自己的歌单里找到能确定的那一版，先不乱邀了。'
              : /没在放歌/u.test(reason) ? '我这边还没放歌，刚才说的邀请没发出去。'
              : /她正放/u.test(reason) ? '你那边正放着歌，我没另发邀请。'
              : /已经邀过/u.test(reason) ? '上一张邀请卡还在等你点，我没重复发。'
              : '刚才说好的一起听邀请没发出去。';
            store.appendMessage(agentId, { role: 'assistant', text: note, proactive: true });
          }
        }
        return c.json({ ok: true, saved: true, messageId: stored.id });
      });

      app.post("/turns", async (c) => {
        let body;
        try {
          body = await c.req.json();
        } catch {
          return c.json({ ok: false, error: { message: "invalid-json" } }, 400);
        }
        const agentId = String(body?.agentId ?? "").trim();
        let text = String(body?.text ?? "").trim();
        const stickerId = String(body?.stickerId ?? "").trim();
        const rawQuote = body?.quote && typeof body.quote === "object" ? body.quote : null;
        const quote = rawQuote && String(rawQuote.text ?? "").trim()
          ? { messageId: String(rawQuote.messageId ?? "").trim(), text: String(rawQuote.text).trim().slice(0, 4000) }
          : null;
        const clientMessageId = String(body?.clientMessageId ?? "").trim();
        const imageInput = body?.image && typeof body.image === "object" ? body.image : null;
        // 她的语音条（2026-12-07）：界面那边是能放的一段录音，账本这边是转写出来的那句话。
        const voiceInput = body?.voice && typeof body.voice === "object" ? body.voice : null;
        // 回复是伙伴自己的慢节奏，不能占住她的发送门；正在处理时的新消息会并入下一轮。
        const isSticker = Boolean(stickerId);
        const isImage = Boolean(imageInput);
        const isVoice = Boolean(voiceInput);
        if (!isValidPartnerId(agentId)) {
          return c.json({ ok: false, error: { code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法" } }, 400);
        }
        if (clientMessageId && !/^[a-zA-Z0-9_-]{8,100}$/.test(clientMessageId)) {
          return c.json({ ok: false, error: { message: "消息编号不合法" } }, 400);
        }
        if (clientMessageId) {
          const existing = store.getThread(agentId).messages.find((message) => message?.role === "user" && message.clientMessageId === clientMessageId);
          if (existing) return c.json({ ok: true, messageId: existing.id, duplicate: true });
        }
        if (text.length > 12000) {
          return c.json({ ok: false, error: { code: "MESSAGE_TOO_LONG", message: "一条消息最多 12000 字" } }, 413);
        }
        if (!text && !isSticker && !isImage && !isVoice) {
          return c.json({ ok: false, error: { message: "消息内容不能为空" } }, 400);
        }
        // 先听再落：听不清就不往聊天里拉一条空白话，把原因带回让她重说。
        let userVoice = null;
        if (isVoice) {
          const normalized = normalizeUserVoice(voiceInput);
          if (!normalized.ok) {
            return c.json({ ok: false, error: { code: "VOICE_REJECTED", message: normalized.message } }, 400);
          }
          // 文件先落在临时编号上：转写要一个宿主的本地路径，而真消息编号得等落盘之后才有。
          const tempPath = voiceFile(agentId, `m_voice_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, normalized.format);
          try {
            fs.mkdirSync(path.dirname(tempPath), { recursive: true });
            fs.writeFileSync(tempPath, normalized.bytes);
          } catch {
            return c.json({ ok: false, error: { code: "VOICE_WRITE_FAILED", message: "这条语音没存下来" } }, 500);
          }
          const asr = await transcribeHerVoice(ctx, tempPath, normalized.bytes, normalized.format);
          if (!asr.ok) {
            try { fs.rmSync(tempPath, { force: true }); } catch { /* 删不掉就留给清理账 */ }
            diagnostics({ event: "voice.transcribe.failed", agentId, reason: asr.reason, error: asr.error ?? null });
            return c.json({ ok: false, error: { code: "VOICE_UNHEARD", message: asr.message ?? "这句没听清", reason: asr.reason } }, 422);
          }
          diagnostics({ event: "voice.transcribe", agentId, chars: asr.text.length, ms: asr.durationMs || normalized.durationMs });
          text = asr.text;
          userVoice = { tempPath, format: normalized.format, durationMs: asr.durationMs || normalized.durationMs, transcript: asr.text };
        }
        let attachment = null;
        let visionNote = "";
        let visionVia = "";
        let visionNotice = null;
        if (isImage) {
          const vision = globalVision();
          // 存图和识图分两步，失败的处理完全不同：
          // 存不下是真的收不了（图片太大、格式不对），这时候回错误、整条不落；
          // 存下了却没看清（图在，ta 这会儿看不见），消息照落、气泡照摆，只欠 ta 一句交代。
          try {
            attachment = saveAttachment({ ...imageInput, agentId });
          } catch (error) {
            return c.json({ ok: false, error: { code: "ATTACHMENT_REJECTED", message: error?.message || "这张图暂时收不下" } }, 400);
          }
          // 先问一句：这位伙伴自己的聊天模型能不能直接吃图。
          // 能就不劳识图模型转述了——它看得比转述准，还少一次调用。
          // GIF 不走这条路：动图要转成多帧，聊天侧只接一张静图。
          const nativeVision = attachment.mimeType !== "image/gif" && await chatModelSeesImages(agentId);
          if (attachment.description) {
            // 同一张图又发了一次：说明早就写好了，不再花一次识图钱。
            visionNote = attachment.description;
            visionVia = attachment.describedVia ?? "";
          } else if (nativeVision) {
            // 图直接给 ta 自己看；描述在后台补，不挡这一轮回复。
            attachment.nativeVision = true;
            backfillDescriptionLater(agentId, attachment.id, text);
          } else if (!vision.model || vision.status !== "verified") {
            // 没配好识图：图还是收下、消息还是落，只交代一句“这回没看清”。
            // 直接拦回去的话，她连图都留不下，以后配好了也补不回来。
            visionNotice = { code: "MODEL_UNAVAILABLE", kind: "unknown",
              text: visionUnavailableNotice("unknown", (await listPartners().catch(() => [])).find((row) => row.id === agentId)?.name ?? "") };
          } else {
            try {
              const described = await describeImageWithFallback(vision.model, attachment, text, { appearance: await visionIdentityHint(agentId) });
              visionNote = described.note;
              visionVia = described.via;
              // 标题 + 描述绑到附件上：往后靠时间和内容找图靠的就是这两样。
              const split = splitVisionNote(described.note);
              const saved = recordAttachmentDescription(attachment.id, { ...split, via: described.via });
              if (saved) Object.assign(attachment, saved);
            } catch (error) {
              const kind = classifyVisionFailure(error);
              diagnostics({ event: "vision.failed", agentId, attachmentId: attachment.id, kind, error: describeError(error) });
              const partnerRow = (await listPartners().catch(() => [])).find((row) => row.id === agentId);
              visionNotice = { code: "MODEL_UNAVAILABLE", kind, text: visionUnavailableNotice(kind, partnerRow?.name ?? "") };
            }
          }
        }
        let stickerSignalText = "";
        if (isSticker) {
          const own = readOwnSticker(ctx.dataDir, stickerId);
          if (own) {
            const corrected = store.readMemory(agentId).stickerCorrections.find(row => row.id === (own.row.sourceId || stickerId));
            stickerSignalText = stickerLabelText(correctedSticker(own.row, corrected?.meaning));
          } else {
            const stickerIndex = await readCatalog(ctx);
            const catalog = stickerIndex ? buildCatalog(stickerIndex, agentId) : null;
            if (!catalog?.byId.has(stickerId)) {
              // 复用的那张是别人还在用的原件，这次没成只能收手，不能把文件删了。
              if (attachment?.id && !attachment.reused) removeAttachment(attachment.id);
              return c.json({ ok: false, error: { message: "这张表情包当前不可用" } }, 400);
            }
            stickerSignalText = stickerLabelText(learnedStickerCatalog(agentId, catalog).byId.get(stickerId));
          }
        }
        const messageText = text || (isSticker ? "[表情]" : "[图片]");
        const userBubbles = [
          // 语音条不搭文字泡：屏幕上它是那段录音本身，字只在转写里（2026-12-07）。
          ...(isVoice ? [] : text ? [text] : (attachment && isSticker ? ["[图片]"] : [])),
          ...(isSticker ? [encodeStickerBubble(stickerId)] : []),
        ];
        const threadBeforeMessage = store.getThread(agentId);
        const directReplyToProactive = isDirectReplyToProactive(threadBeforeMessage.messages);
        // 她能在这个窗里打字，就说明前面那些话她看见过了：水位顺手补上。
        // 这跟「拉一次记录」不是一回事——那是轮询也在走的路，不能当看过。
        store.markRead(agentId);
        const stored = store.appendMessage(agentId, {
          role: "user",
          text: messageText,
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(quote ? { quote } : {}),
          ...(isSticker ? { kind: "sticker", bubbles: userBubbles } : {}),
          ...(isVoice ? { kind: "voice", bubbles: userBubbles, ...(userVoice ? { voice: { status: "ready", format: userVoice.format, durationMs: userVoice.durationMs, transcript: userVoice.transcript } } : {}) } : {}),
          ...(attachment ? { attachment: { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, ...(attachment.nativeVision ? { nativeVision: true } : {}) }, visionNote, ...(visionVia ? { visionVia } : {}) } : {}),
          ...(visionNotice ? { notice: visionNotice } : {}),
        });
        // 语音文件跟着真消息编号归位：消息上写的格式就是它的扩展名，播放接口按这个找
        // （2026-12-07）。改不动只影响这一条能不能放，不把刚收下的消息退回去。
        if (userVoice && stored?.id) {
          const finalPath = voiceFile(agentId, stored.id, userVoice.format);
          try {
            if (!finalPath) throw new Error("语音文件名不对");
            fs.mkdirSync(path.dirname(finalPath), { recursive: true });
            fs.renameSync(userVoice.tempPath, finalPath);
          } catch (error) {
            diagnostics({ event: "voice.file.move.failed", agentId, messageId: stored.id, error: describeError(error) });
            try { fs.rmSync(userVoice.tempPath, { force: true }); } catch { /* 同上 */ }
            // 文件没归位就别让消息上挂着一条放不了的语音，退成一句话。
            store.patchMessage(agentId, stored.id, { voice: null });
          }
        }
        if (isSpeechMessage(stored) && replyComposer.interrupt(agentId, stored.id)) {
          diagnostics({ event: "reply.interrupted", agentId, messageId: stored.id });
        }
        // 表情用法自动同步（默认关）：她刚纠正过某张共享表情的用法，就顺手告诉图库。
        // 后台做，不等它，也不碰回聊；失败只记一笔，本地纠正和手动入口都还在。
        void scheduleStickerUsageSync({ agentId, message: stored, history: threadBeforeMessage.messages });
        if (matchVideoStop(messageText)) {
          store.setGlobalSettings({ videoShareMaxPerDay: 0 });
          // 只记明确关闭的来源，不另设门禁；恢复仍由设置开关决定。
          store.setGlobalRuntime({ videoStop: { reason: "explicit-user-stop", agentId, messageId: stored.id, at: stored.at } });
        }
        const duringFocus = focusCompanion.active() ? await focusCompanion.userSpoke({ agentId, messageId: stored.id }) : false;
        // 明确偏好先只做本地候选预筛：普通聊天不额外叫模型，候选也必须绑定已落盘的用户消息 id。
        const adaptationHint = adaptationCandidate(messageText);
        if (adaptationHint.candidate) {
          diagnostics({ event: "adaptation.candidate", agentId, sourceMessageId: stored.id, signals: adaptationHint.signals });
          await reconcileAdaptationFromUserMessage(agentId, stored);
        }
        // 新的共同玩法由本伙伴本轮回复判断并落自己的记忆，不再自动写全局公共梗池。
        // 弱观察只看用户真实发过的多日行为；explicit 刚落账时会先把同目标观察挡住。
        observeAdaptationFromHistory(agentId);
        const responseInFlight = [...turns.values()].some((turn) => turn.agentId === agentId && ["pending", "generating"].includes(turn.status))
          || pendingReplies.has(agentId)
          || deliveringReplies.has(agentId)
          || autonomousLanes.has(agentId)
          || replyComposer.has(agentId);
        advancePartnerRelationship(agentId, messageText, stickerSignalText, stored.id);
        // 她一开口，「等回音」这件事就翻篇了：催到第几次、下次什么时候看，都不作数了。
        // 她回来了就当她一直没走，不翻旧账（真想数落她，那也是ta自己愿不愿意）。
        store.setPartnerSettings(agentId, { awaiting: null });

        // 她接着又说了一句实在的：原先排着的那句「顺口应一句」就没意义了（那句本来只是应个声），
        // 不撤的话会在她正题后面跟着冒一句客套话。连戳合并那套照旧。
        if (cancelPendingActionReply(agentId)) {
          diagnostics({ event: "action.answer.cancelled", agentId });
        }

        const receipt = { ok: true, messageId: stored.id,
          ...(stored.attachment?.id ? { attachmentId: stored.attachment.id } : {}) };
        if (duringFocus && focusCompanion.active()?.companionId === agentId) {
          // 陪读伙伴只发合并后的提醒，不再另生成一段闲聊；正常关系记账仍保留。
          cancelScheduledReply(agentId);
          return c.json({ ...receipt, mode: 'focus', recall: recallEligibility(stored) });
        }

        // 模型这会儿用不了：消息已经存下来了，这一轮不安排回复。
        // ta 没读到 → 那句「未读」就一直挂着，等 ta 自己缓过来（额度回来、网络好了）再接。
        // 这里不硬塞一个延迟重试：那时候兴许她已经睡了，或者压根没人再去点那张图。
        if (visionNotice) {
          diagnostics({ event: "turn.unavailable", agentId, messageId: stored.id, kind: visionNotice.kind });
          return c.json({ ...receipt, mode: "unavailable", notice: visionNotice, recall: recallEligibility(stored) });
        }

        // 手机在不在ta手里是ta自己的事，不看她；这里只把ta那份状态推进到现在
        const settings = store.getPartnerSettings(agentId);
        const nowDate = new Date();
        const knowingForReply = store.getKnowing(agentId);
        const partnerAdaptation = store.getPartnerAdaptation(agentId);
        const userAdaptation = store.getUserAdaptation();
        const sleepValue = directReplyToProactive ? null : settings.sleep;
        const sleepingNow = dozingNow(nowDate, sleepValue);
        const sleepPolicy = sleepingNow.dozing
          ? resolveSleepPolicy({
              relationship: effectiveRelationship(knowingForReply),
              personality: knowingForReply.personality,
              guides: [...userAdaptation.guides, ...partnerAdaptation.guides],
              context: { kind: /难过|急|重要/u.test(messageText) ? "distressed" : "normal", currentTurnId: stored.id, lifeDay: dayKey(nowDate) },
              // 她人就在电脑前（2026-11-30）：这会儿的「不叫醒」最刺人——她醒着、刚找过你，
              // 跟凌晨三点没人看手机不是一回事。把叫醒的底概率抬上去，
              // 免得第一条被叫起来、第二条又干等到下一个钟头。
              baselineWakeChance: workBusyRecentlyActive(workBusy) ? 0.4 : 0.18,
              runtime: { sameDayExceptionCount: Number(settings.wakeCount ?? 0), ...adaptationFeedbackRuntime(agentId) },
              random: Math.random,
            })
          : null;
        const plan = planReply({
          phone: settings.phone,
          now: nowDate,
          // 主动消息已经把伙伴带进醒着的聊天场景，直接回复不能再次算作吵醒。
          sleep: sleepValue,
          sleepPolicy: sleepPolicy ? { ...sleepPolicy, wakeDecision: sleepPolicy.wakeDecision?.decision ?? sleepPolicy.wakeDecision } : null,
        });
        if (sleepPolicy) {
          const evidence = adaptationEvidence(agentId, sleepPolicy.guideIds);
          plan.guideIds = evidence.guideIds;
          plan.sourceMessageIds = evidence.sourceMessageIds;
        }
        store.setPartnerSettings(agentId, { phone: plan.phone });

        if (responseInFlight) {
          // 清空/重置后的旧车道尚在退场时，新消息也得有恢复凭证。
          if (!store.getPendingReply(agentId)) scheduleReplyAt(agentId, Date.now() + 500, "queued", stored.id);
          diagnostics({ event: "turn.queued", agentId, reason: "response-in-flight", messageId: stored.id });
          return c.json({ ...receipt, mode: "queued", queued: true, recall: recallEligibility(stored) });
        }

        // 面对面（醒着、手机在手）和打盹都演实时那套——打盹只是演得慢：
        // 半天才变已读，打字也磨蹭。递出去不演的那些（手机不在手）就只记一个时刻。
        const watching = body?.watching === true;
        const live = plan.mode === "hand" || (plan.mode === "dozing" && plan.wakeDecision !== "deferred");
        if (!live || !watching) {
          scheduleReply(agentId, { plan, messageId: stored.id });
          diagnostics({ event: "turn.queued", agentId, mode: plan.mode, watching });
          return c.json({ ...receipt, mode: plan.mode, watching });
        }

        const turn = {
          id: `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          agentId,
          status: "pending",
          userMessageId: stored.id,
          mode: plan.mode,
          startedAt: Date.now(),
          threadGeneration: threadGeneration(agentId),
        };
        // 实时生成也要先留恢复凭证；关机时 readAt 可能已经落盘，但回合本身还没结束。
        const wakeNight = plan.window ? windowStartDate(nowDate, plan.window) ?? dailyKey(nowDate) : null;
        store.setPendingReply(agentId, {
          dueAt: new Date().toISOString(),
          mode: `live-${plan.mode}`,
          messageId: stored.id,
          triggerMessageId: stored.id,
          wakeOutcome: "pending",
          ...(plan.wakeDecision ? { wakeDecision: plan.wakeDecision } : {}),
          ...(plan.wakeDecision && plan.wakeDecision !== "deferred" ? {
            wakeNight,
            wakeKind: plan.kind ?? null,
            guideIds: plan.guideIds ?? [],
            sourceMessageIds: plan.sourceMessageIds ?? [],
          } : {}),
        });
        turns.set(turn.id, turn);
        void runTurn(turn);

        // 已读要等多久：睡着的时候就是ta迷迷移移摸到手机那一下（比醒着慢多了）
        let readAfterMs = plan.delayMs;
        if (plan.mode === "hand") {
          const rhythm = { ...DEFAULT_RHYTHM, ...(store.getPref(agentId).rhythm ?? {}) };
          readAfterMs = Math.round(
            rhythm.readMinMs + Math.random() * Math.max(0, rhythm.readMaxMs - rhythm.readMinMs),
          );
        }
        turn.readAfterMs = readAfterMs;

        // ta把这条看到了（她那边「未读」两个字就是这时候翻成「已读」的）：到点落一笔盘。
        // 不落盘的话，她一刷新就不知道读过没读过——只在屏幕上演一遍是不算数的。
        const readTimer = setTimeout(() => {
          // 清空聊天后的新消息不该被旧回合的定时器盖章：账已经换了一本。
          if (threadGeneration(agentId) !== turn.threadGeneration) {
            diagnostics({ event: "turn.read.skipped", agentId, messageId: turn.userMessageId, reason: "thread-changed" });
            return;
          }
          // 只盖到这轮真的读进去的那条：生成期间补进来的新话 ta 压根没看过。
          // 重新捕获过就把水位跟着新目标走，所以这里读的是 turn.readTargetId。
          const readThroughId = turn.readTargetId ?? turn.userMessageId;
          const touched = store.markUserMessagesRead(agentId, new Date().toISOString(), { throughId: readThroughId });
          diagnostics({ event: "turn.read", agentId, mode: plan.mode, touched: touched.length });
          commitWakeAtRead(agentId, {
            touchedIds: touched,
            wakeDecision: plan.wakeDecision,
            wakeNight,
            wakeKind: plan.kind ?? null,
          });
        }, readAfterMs);
        readTimer.unref?.();

        return c.json({
          ...receipt,
          turnId: turn.id,
          readAfterMs,
          mode: plan.mode,
          /* 她这一句是不是明确要了语音。要丁的话等待态从发送那一刻就走「在说」，
             不用等回复出来才切（概率触发的那一类本来也算不出来）。 */
          voiceRequested: isExplicitVoiceRequest(stored.text),
          recall: recallEligibility(stored),
        });
      });

      app.get("/turns/:turnId", (c) => {
        const turn = turns.get(c.req.param("turnId"));
        if (!turn) return c.json({ ok: false, error: { message: "turn 不存在（可能已重启）" } }, 404);
        return c.json({
          ok: true,
          turnId: turn.id,
          status: turn.status,
          readAfterMs: turn.readAfterMs ?? 0,
          items: turn.bubbles ?? null,
          replyMessageId: turn.replyMessageId ?? null,
          message: turn.message ?? null,
          via: turn.via ?? null,
          error: turn.error ?? null,
        });
      });

      app.get("/settings", async (c) => {
        try {
          await loadUserName();
          // 模型目录先拉：下面每一位伙伴的「实际用哪个」都要靠它算。
          // 拉不到就给空数组，设置页照常能开。
          let catalog = null;
          let models = [];
          let visionModels = [];
          try {
            catalog = await ctx.models.list();
            models = chatModelOptions(catalog);
            visionModels = visionModelOptions(catalog);
          } catch (error) {
            diagnostics({ event: "settings.models.failed", error: describeError(error) });
          }
          const allPartners = await listAllPartners();
          const visible = allPartners.filter((row) => !store.isPartnerHidden(row.id));
          const byId = new Map(allPartners.map((row) => [row.id, row]));
          // 隐藏名单是插件自己的账。伙伴暂时不在 Hana 活跃清单里时也要能看见并放回，名字退回编号。
          const hidden = store.hiddenPartnerIds().map((id) => byId.get(id) ?? { id, name: id, unavailable: true });
          const globalModelRef = store.getGlobalSettings().model;
          // 「实际用哪个」逐位算出来跟着回：设置页得能自己证明它跟对了人。
          // 以前这一栏不存在，界面又把未指定的说成“跟主模型走”，实际却不是（2026-09-28）。
          const partners = [];
          for (const row of visible) {
            const partnerSettings = store.getPartnerSettings(row.id);
            const agentModel = await agentDefaultModel(row.id);
            const choice = resolveModelChoice(catalog, {
              partnerRef: partnerSettings.model,
              globalRef: globalModelRef,
              agentRef: agentModel,
            });
            partners.push({
              ...row,
              unread: store.unreadCount(row.id),
              settings: partnerSettings,
              agentModel,
              effectiveModel: choice ? { provider: choice.provider, model: choice.model, source: choice.source } : null,
              // ta 那一侧的气泡：只给名字，给设置页写一句「ta 现在戴着 xx」。
              // 这是个只读字段，设置页不提供改它的入口。
              bubbleSkin: partnerSkinFor(row.id),
            });
          }
          return c.json({
            ok: true,
            global: globalSettingsView(),
            daybookInstalled: await shiguangjiInstalled(),
            // 气泡装扮的清单：设置页照着这份画预览，前端不再自己抄一套。
            bubbleSkins: BUBBLE_SKINS,
            // 分组只给设置页分段用（淡雅 / 可爱 / 花哨），不影响存哪一套。
            bubbleSkinGroups: BUBBLE_SKIN_GROUPS,
            partners,
            models,
            visionModels,
            // 模型按厂商分组：同一个模型名可能挂在好几家名下，分组标题就是厂商名。
            modelGroups: groupModelsByProvider(models),
            visionModelGroups: groupModelsByProvider(visionModels),
            imageStorage: imageStorageSummary(),
            voiceChoices: voiceChoicesForModel(store.getGlobalSettings().voiceModel),
            voiceGroups: voiceGroupsForModel(store.getGlobalSettings().voiceModel),
            voiceTiers: VOICE_TIERS,
            voicePresets: VOICE_PRESETS,
            // 来电铃声六段（2026-12-14 晚）：设置页接这份画选项，不在前端另拄一张表。
            callRingtones: RINGTONE_IDS.map((id) => ({ id, label: RINGTONE_LABELS[id] ?? id })),
            hiddenPartners: hidden.map(({ id, name, unavailable = false }) => ({ id, name, unavailable })),
            styles: ACTION_STYLES.map((s) => ({ id: s.id, label: s.label, verb: s.verb, emoji: s.emoji })),
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 地区下拉：按层给选项（省 → 市 → 区县），不把整张行政区分表推给页面。
      app.get("/settings/life-cities", (c) => c.json({ ok: true, items: lifeCityOptions() }));

      app.get("/settings/weather-regions", (c) => {
        try {
          const province = String(c.req.query("province") ?? "").trim();
          const city = String(c.req.query("city") ?? "").trim();
          const level = regionOptions({ province, city });
          return c.json({ ok: true, level: level.level, items: level.items });
        } catch (error) {
          diagnostics({ event: "settings.weather-regions.failed", error: describeError(error) });
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 试一下天气通不通：拿当前选的地方真查一次，不写缓存、不改设置。
      app.post("/settings/weather-test", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const area = body?.weatherArea && typeof body.weatherArea === "object" ? body.weatherArea : null;
          const location = String(body?.weatherLocation ?? "").trim();
          const fetcher = weatherJsonFetcher();
          const result = await probeOwnWeather({ area, location, fetcher });
          diagnostics({ event: "settings.weather-test", ok: result.ok, place: result.place ?? null, reason: result.error ?? null });
          // 失败也把原因带回去：错误按 { message } 走，页面才显示得出「哪儿断了」。
          return result.ok
            ? c.json(result)
            : c.json({ ok: false, error: { message: result.error || "查不到" } }, 400);
        } catch (error) {
          diagnostics({ event: "settings.weather-test.failed", error: describeError(error) });
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/video/status", async (c) => {
        const state = await videoLoginManager.status({ force: c.req.query("refresh") === "1" });
        return c.json({ ok: true, status: state.status, hasLogin: state.hasLogin, storage: state.storage,
          ...(state.episodeId ? { episodeId: state.episodeId } : {}) });
      });
      app.post("/video/qrcode/start", async (c) => {
        try {
          const result = await videoLoginManager.start();
          return c.json(result.ok ? result : { ok: false, error: { message: result.reason } }, result.ok ? 200 : 400);
        } catch {
          return c.json({ ok: false, error: { message: "暂时取不到B站登录二维码，请稍后重试" } }, 400);
        }
      });
      app.post("/video/qrcode/poll", async (c) => {
        try {
          const body = await c.req.json();
          if (typeof body?.id !== "string" || body.id.length > 100) throw new Error("invalid-qrcode-id");
          const result = await videoLoginManager.poll(body.id);
          return c.json(result.ok ? result : { ok: false, error: { message: result.reason } }, result.ok ? 200 : 400);
        } catch {
          return c.json({ ok: false, error: { message: "暂时无法确认扫码状态，请刷新二维码重试" } }, 400);
        }
      });

      app.post("/video/login", async (c) => {
        // 临时兼容入口：仅改本次运行内存，不覆盖或清除持久扫码凭据；不把异常中的URL/凭据回显。
        try {
          const body = await c.req.json();
          const token = typeof body?.sessdata === "string" ? body.sessdata.trim() : "";
          if (body?.persist !== false || token.length < 6 || token.length > 4096 || /[^\x21-\x7E]|;/u.test(token)) {
            return c.json({ ok: false, error: { message: "请填写SESSDATA值，仅用于本次运行" } }, 400);
          }
          const result = await videoLoginManager.loginToken(token);
          return c.json(result.ok ? result : { ok: false, error: { message: result.reason } }, result.ok ? 200 : 400);
        } catch {
          return c.json({ ok: false, error: { message: "暂时无法验证B站登录，请稍后重试" } }, 400);
        }
      });

      app.post("/partner-order", async (c) => {
        let body;
        try { body = await c.req.json(); } catch { return c.json({ ok: false, error: { message: "排序数据读不出来" } }, 400); }
        const ids = Array.isArray(body?.ids) ? body.ids.map((id) => String(id ?? "").trim()).filter(Boolean) : [];
        if (!ids.length || ids.length > 500 || new Set(ids).size !== ids.length || ids.some((id) => !isValidPartnerId(id))) {
          return c.json({ ok: false, error: { message: "伙伴顺序不合法" } }, 400);
        }
        const known = new Set((await listAllPartners()).map((row) => row.id));
        if (ids.some((id) => !known.has(id))) return c.json({ ok: false, error: { message: "列表里有不存在的伙伴" } }, 400);
        return c.json({ ok: true, partnerOrder: store.setPartnerOrder(ids) });
      });

      app.post("/settings/partner/:agentId/hide", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "缺少伙伴编号" } }, 400);
        return c.json({ ok: true, hiddenPartnerIds: store.hidePartner(agentId) });
      });

      app.post("/settings/partner/:agentId/purge", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        imageReferenceOperations.invalidate(agentId);
        const result = store.purgePartner(agentId);
        const attachments = purgePartnerAttachments(agentId);
        const stickers = pruneStickerUsage(ctx.dataDir, agentId);
        diagnostics?.({ event: "partner.purge", agentId, ...result, attachments, stickers });
        return c.json({ ok: true, purged: { ...result, attachments, stickers } });
      });

      app.post("/settings/partner/:agentId/unhide", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "缺少伙伴编号" } }, 400);
        return c.json({ ok: true, hiddenPartnerIds: store.unhidePartner(agentId) });
      });

      app.post("/images/cleanup", (c) => {
        try {
          // 纯本地删文件，不调模型：跑得再慢也不过是几个毫秒，没必要再挂 120 秒的超时。
          const result = purgeExpiredImages();
          diagnostics({ event: "images.cleanup", ...result });
          return c.json({ ok: true, ...result, storage: imageStorageSummary() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/vision/test", async (c) => {
        let body;
        try { body = await c.req.json(); } catch { return c.json({ ok: false, error: { message: "测试参数没读懂" } }, 400); }
        // 辅助识图只认全局（2026-11-25）：伙伴自己那份已经退役，不再单独配、也不再单独测。
        // 这里不留后门：带 agentId 的调用当场说清楚，不去改全局。
        if (String(body?.agentId ?? "").trim()) {
          return c.json({ ok: false, error: { message: "辅助识图配置是全局的，伙伴不再单独配；请到主设置里测" } }, 400);
        }
        const ref = normalizeModelRef(body?.model);
        if (!ref) return c.json({ ok: false, error: { message: "请先选择识图模型" } }, 400);
        const result = await testVisionModel(ref);
        const vision = normalizeVisionConfig({
          model: ref,
          status: result.ok ? "verified" : "failed",
          testedAt: new Date().toISOString(),
          error: result.ok ? null : result.error?.message,
        });
        store.setGlobalSettings({ vision });
        diagnostics({ event: "vision.test", provider: ref.provider, model: ref.model, ok: result.ok, error: result.error?.code ?? null });
        return c.json({ ok: result.ok, vision, error: result.ok ? null : result.error });
      });

      // 搜索引擎设置：引擎清单 + 每家自己的 Key。Key 加密存，页面只回「已保存」。
      app.post("/settings/search-engine", async (c) => {
        try {
          const body = await c.req.json();
          const incoming = body?.searchEnhancement && typeof body.searchEnhancement === "object" ? body.searchEnhancement : body;
          await migrateLegacySearchKey();
          const current = store.getGlobalSettings().searchEnhancement || {};
          // 两件事分开：order 是“按什么顺序试”，keyEngine 是“这把 Key 是谁的”。
          // 老页面（或老客户端）只传 engine：那就把它当顺序第一位，行为跟以前一样。
          const rawOrder = Array.isArray(incoming?.order)
            ? incoming.order
            : (incoming?.engine
              ? [incoming.engine, ...(Array.isArray(incoming.backups) ? incoming.backups : (current.order ?? []))]
              : (current.order ?? [current.engine ?? "bing"]));
          const order = normalizeSearchOrder(rawOrder);
          const engine = normalizeSearchEngine(incoming?.keyEngine ?? incoming?.engine ?? order[0]);
          const typed = typeof incoming?.apiKey === "string" ? incoming.apiKey.trim() : "";
          const plain = typed && typed !== "********" ? typed : "";
          // 加密这一步要起系统进程，可能慢；得知道它到底成没成。
          const startedAt = Date.now();
          const storedKey = plain ? await protectKey(plain) : "";
          const enc = encryptionStatus();
          diagnostics({
            event: "search.engine.save",
            received: Object.keys(body ?? {}),
            bodyType: Array.isArray(body) ? "array" : typeof body,
            engine,
            hadKey: Boolean(plain),
            stored: Boolean(storedKey),
            encrypted: storedKey ? isProtectedKey(storedKey) : false,
            storage: enc.storage || null,
            reason: enc.reason || null,
            elapsedMs: Date.now() - startedAt,
          });
          if (plain && !storedKey) {
            return c.json({ ok: false, error: { message: `这条 Key 没能安全存下来（${enc.reason || "加密用不上"}），先别保存` } }, 400);
          }
          // 写回前重新读一次：等待期间可能刚记过一笔用量，别把它盖掉。
          const fresh = store.getGlobalSettings().searchEnhancement || {};
          const keys = { ...(fresh.keys || {}) };
          if (storedKey) keys[engine] = storedKey;
          const states = { ...(fresh.states || {}) };
          const changed = Boolean(storedKey);
          if (changed) states[engine] = { status: "untested", testedAt: null, error: null };
          // 写回：order 是唯一真相，engine 跟着它走（老代码与状态映射还靠 engine 认“现在走的那家”）。
          store.setGlobalSettings({
            searchEnhancement: {
              ...fresh,
              engine: order[0],
              order,
              keys,
              states,
              usage: fresh.usage || {},
              usageByEngine: fresh.usageByEngine || {},
            },
          });
          return c.json({ ok: true, global: globalSettingsView() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      // 「测一下」：真发一次查询，把 Key 通不通、结果长什么样当场说清楚。
      app.post("/settings/search-engine/test", async (c) => {
        try {
          const body = await c.req.json();
          await migrateLegacySearchKey();
          const saved = store.getGlobalSettings().searchEnhancement || {};
          const engine = normalizeSearchEngine(body?.engine ?? saved.engine);
          const typed = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
          const usingTyped = Boolean(typed) && typed !== "********";
          const plain = usingTyped ? typed : await unprotectKey(saved.keys?.[engine] || "");
          if (!plain && engine !== "anysearch") {
            return c.json({ ok: false, error: { message: "先填上这家的 Key 再测" } }, 400);
          }
          const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
          const result = await searchWithEngine(engine, fetcher, { query: "Hana Agent 茶话会", apiKey: plain, maxResults: 3 });
          // 写回前重新读一次：等待期间聊天链路可能刚记过一笔，别把它抹掉。
          const current = store.getGlobalSettings().searchEnhancement || {};
          const patch = { ...current };
          // 测试也算一次真实请求：额度是她的，得记。真发出去了才算。
          if (result.sent) {
            patch.usage = recordSearchUsage(current.usage);
            patch.usageByEngine = { ...(current.usageByEngine || {}), [engine]: (current.usageByEngine?.[engine] ?? 0) + 1 };
          }
          // 测的是输入框里那把新 Key 时，不许改已保存配置的状态——
          // 否则页面会显示「测试通过」，而聊天其实还在用那把旧的、可能已经失效的 Key。
          if (!usingTyped) {
            const states = { ...(current.states || {}) };
            states[engine] = {
              status: result.ok ? "verified" : "failed",
              testedAt: new Date().toISOString(),
              error: result.ok ? null : `搜索服务没接上（${result.reason}）`,
            };
            patch.states = states;
          }
          store.setGlobalSettings({ searchEnhancement: patch });
          diagnostics({ event: "search.engine.test", engine, ok: result.ok, reason: result.reason ?? null, results: result.results?.length ?? 0, usedSavedKey: !usingTyped });
          if (!result.ok) {
            return c.json({ ok: false, error: { message: `没连上（${result.reason}），检查一下 Key 是不是填错了` }, global: globalSettingsView(), usedSavedKey: !usingTyped }, 400);
          }
          return c.json({ ok: true, results: result.results.length, sample: result.results[0]?.title ?? "", global: globalSettingsView(), usedSavedKey: !usingTyped });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.put("/settings/video-sharing", async (c) => {
        try {
          const patch = pickSettingsPatch(await c.req.json(), new Set(["maxPerDay", "partnerIds"]), "B站分享设置");
          const visible = (await listAllPartners()).filter((row) => !store.isPartnerHidden(row.id));
          const saved = store.setVideoSharingSettings(patch, visible.map((row) => row.id));
          return c.json({ ok: true, global: globalSettingsView(), partners: saved.partners });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      /**
       * 听音「测一下」。
       *
       * 送一段 0.5 秒静音：只验地址、Key 和「这个模型接不接音频」三件事，
       * 不验效果、不占听歌额度、不写缓存。过了才盖 verified，没过把原因留给她。
       */
      app.post("/settings/audio/test", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const saved = normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding);
          const incoming = body && typeof body === "object" ? body : {};
          const config = normalizeAudioConfig({ ...saved, ...incoming });
          const typed = String(incoming.apiKey ?? "").trim();
          const apiKey = typed && typed !== "********"
            ? typed
            : (saved.apiKey ? await unprotectKey(saved.apiKey) : "");
          if (!config.baseUrl || !config.model) return c.json({ ok: false, error: { message: "先选一个模型或者把地址和模型名填上" } }, 400);
          if (!apiKey) return c.json({ ok: false, error: { message: "还没填 Key" } }, 400);

          let result;
          try {
            const fetcher = ctx.network.fetch.bind(ctx.network);
            result = await describeAudioBytes({
              fetchImpl: fetcher,
              config: { ...config, apiKey },
              bytes: silentProbeWav(),
              mimeType: "audio/wav",
              title: "",
              duration: 0,
              timeoutMs: 60_000,
            });
          } catch (error) {
            const kind = classifyAudioFailure(error);
            const message = kind === "quota" ? "额度或余额不够"
              : kind === "auth" ? "Key 没过验证"
                : kind === "network" ? "连不上这个地址"
                  : describeError(error);
            // 失败也要落盘：她换一个 Key 之前，页面上得一直看得见上次为什么不行。
            const current = normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding);
            const keyStored = typed && typed !== "********" ? await protectKey(typed) : current.apiKey;
            store.setGlobalSettings({
              audioUnderstanding: {
                ...current, ...config, apiKey: keyStored || current.apiKey,
                status: "failed", testedAt: new Date().toISOString(), error: String(message).slice(0, 300),
              },
            });
            diagnostics({ event: "audio.test", ok: false, kind, detail: describeError(error) });
            return c.json({ ok: false, error: { message } }, 400);
          }

          const current = normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding);
          const keyStored = typed && typed !== "********" ? await protectKey(typed) : current.apiKey;
          store.setGlobalSettings({
            audioUnderstanding: {
              ...current, ...config, apiKey: keyStored || current.apiKey,
              status: "verified", testedAt: new Date().toISOString(), error: null,
            },
          });
          diagnostics({ event: "audio.test", ok: true, model: config.model, audioTokens: result.audioTokens });
          return c.json({ ok: true, global: globalSettingsView(), reply: String(result.text || "").slice(0, 200), audioTokens: result.audioTokens || 0 });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error) } }, 400);
        }
      });

      app.put("/settings/global", async (c) => {
        try {
          const body = await c.req.json();
          const wasDaybookOn = daybookOn();
          const globalPatch = normalizeGlobalSettingsPatch(body);
          if (Object.hasOwn(globalPatch, "lifeCityCode")) {
            const code = globalPatch.lifeCityCode;
            const selected = typeof code === "string" && lifeCityOptions().find(row => row.code === code);
            if (code !== null && !selected) return c.json({ ok: false, error: { message: "请从列表选一座城市" } }, 400);
            globalPatch.lifeCity = selected ? selected.city : "";
          } else if (Object.hasOwn(globalPatch, "lifeCity")) {
            globalPatch.lifeCityCode = null;
          }
          // 全局这五个字段现在只是“兼容默认”：伙伴自己设过城市的就不受它影响。
          // 所以先把每个人此刻生效的那份拍下来，改完逐位比，谁真变了才撤谁的旧东西。
          const cityTouched = PARTNER_CITY_KEYS.some((key) => Object.hasOwn(globalPatch, key));
          const beforeEffective = new Map();
          let cityPartners = [];
          if (cityTouched) {
            try {
              cityPartners = await listAllPartners();
              for (const partner of cityPartners) beforeEffective.set(partner.id, effectiveCityFor(partner.id));
            } catch (error) {
              cityPartners = [];
              diagnostics({ event: "settings.city.partners.failed", error: describeError(error) });
            }
          }
          if (globalPatch.voiceProfiles) {
            const currentProfiles = store.getGlobalSettings().voiceProfiles || {};
            for (const [id, profile] of Object.entries(globalPatch.voiceProfiles)) {
              if (profile.config?.apiKey && profile.config.apiKey !== "********") profile.config.apiKey = await protectKey(profile.config.apiKey);
              else profile.config.apiKey = currentProfiles[id]?.config?.apiKey || "";
            }
            // 系统锁用不上时退回本机锁：Key 仍然是密文，只是保护范围限于这台机器。
            const enc = encryptionStatus();
            if (enc.storage === "local" && globalPatch.voiceProfiles) {
              diagnostics({ event: "voice.key.local", reason: enc.reason });
            }
          }
          // 生图没有需要落盘的密钥：用的是宿主里已经登录好的账号，这里只存一个选用哪家的偏好。
          // 搜索 Key 不走这条通用路：它有自己专门的路由（每家一把锁、各自的加密与状态）。
          // 通用路径一旦也写这个字段，就多一条可能明文落盘的口子。
          if (globalPatch.audioUnderstanding) {
            const currentAudio = normalizeAudioConfig(store.getGlobalSettings().audioUnderstanding);
            const typedAudio = String(globalPatch.audioUnderstanding.apiKey ?? "").trim();
            if (!typedAudio || typedAudio === "********") {
              // 没填、或只看到打码占位：沿用旧值，不把占位符当 Key 存下去。
              globalPatch.audioUnderstanding.apiKey = currentAudio.apiKey || "";
            } else {
              const storedAudio = await protectKey(typedAudio);
              if (!storedAudio) return c.json({ ok: false, error: { message: "听音的 Key 没法安全保存，先别填" } }, 400);
              globalPatch.audioUnderstanding.apiKey = storedAudio;
              // 换了 Key 以前的验证也不作数：让用户重测一次，不拿旧绿灯冒充。
              if (typedAudio !== currentAudio.apiKey) {
                globalPatch.audioUnderstanding.status = "unverified";
                globalPatch.audioUnderstanding.testedAt = null;
              }
            }
          }
          // 转写那边的 Key 同理：星号当没改，真改了旧验证作废。
          if (globalPatch.voiceTranscript) {
            const currentTranscript = normalizeTranscriptConfig(store.getGlobalSettings().voiceTranscript);
            const typedTranscript = String(globalPatch.voiceTranscript.apiKey ?? "").trim();
            if (!typedTranscript || typedTranscript === "********") {
              globalPatch.voiceTranscript.apiKey = currentTranscript.apiKey || "";
            } else {
              const storedTranscript = await protectKey(typedTranscript);
              if (!storedTranscript) return c.json({ ok: false, error: { message: "转写的 Key 没法安全保存，先别填" } }, 400);
              globalPatch.voiceTranscript.apiKey = storedTranscript;
              if (typedTranscript !== currentTranscript.apiKey) {
                globalPatch.voiceTranscript.status = "unverified";
                globalPatch.voiceTranscript.testedAt = null;
              }
            }
          }
          if (globalPatch.searchEnhancement) {
            return c.json({ ok: false, error: { message: "搜索设置请用搜索那一页自己改" } }, 400);
          }
          // 网易云 cookie 走通用路时也得加密（2026-12-07 审核）：normalizeGlobalSettingsPatch
          // 只清洗形状，真值以前就这么直接落盘了。跟听音 Key 一个口径：加不住就拒存。
          if (globalPatch.music && globalPatch.music.cookie) {
            const storedCookie = normalizeMusicConfig(store.getGlobalSettings().music).cookie || "";
            const incomingCookie = globalPatch.music.cookie;
            if (incomingCookie !== storedCookie && !isProtectedKey(incomingCookie)) {
              const protectedCookie = await protectKey(incomingCookie);
              if (!protectedCookie) {
                const enc = encryptionStatus();
                return c.json({ ok: false, error: { message: `网易云 cookie 没能安全存下来（${enc.reason || "加密用不上"}），先别保存` } }, 400);
              }
              globalPatch.music.cookie = protectedCookie;
            } else {
              // 没改过（页面回显的打码当没传）、或者本来就是密文：原样留着。
              globalPatch.music.cookie = storedCookie;
            }
          }
          store.setGlobalSettings(globalPatch);
          if (cityTouched) {
            // 换城、改授权都只发生在“跟着全局走”的那些伙伴身上；自己设过的不动。
            for (const partner of cityPartners) {
              const before = beforeEffective.get(partner.id);
              if (before) applyPartnerCityChange(partner.id, before, effectiveCityFor(partner.id));
            }
            diagnostics({ event: "settings.city.applied", partners: cityPartners.length });
          }
          // 今日情境从关到开：清掉「今天已经露过」的记账。
          // 她打开就是为了让伙伴知道今天的事，不该因为同一天早先露过而当场没反应。
          if (!wasDaybookOn && daybookOn()) {
            try {
              store.clearDaybookMarks();
            } catch (error) {
              diagnostics({ event: "daybook.clear-marks.failed", error: describeError(error) });
            }
          }
          await loadUserName();
          return c.json({
            ok: true,
            global: globalSettingsView(),
            // 期限换了一档，上面那些「几张过了期」就跟着变了。每次保存都扫一遍目录没必要，
            // 只有她真改了期限才把新账带回去；不然页面上那行字和按钮上的数字还是旧尺子量的。
            ...(Object.prototype.hasOwnProperty.call(globalPatch, "imageRetentionDays") ? { imageStorage: imageStorageSummary() } : {}),
            voiceChoices: voiceChoicesForModel(store.getGlobalSettings().voiceModel),
            voiceGroups: voiceGroupsForModel(store.getGlobalSettings().voiceModel),
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.get("/settings/partner/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法" } }, 400);
        const settings = store.getPartnerSettings(agentId);
        return c.json({ ok: true, settings, city: effectiveCityFor(agentId), override: partnerCityOverride(settings) });
      });

      app.put("/settings/partner/:agentId", async (c) => {
        const agentId = c.req.param("agentId");
        if (!isValidPartnerId(agentId)) return c.json({ ok: false, error: { code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法" } }, 400);
        try {
          const body = await c.req.json();
          const patch = normalizePartnerSettingsPatch(body);
          // 城市：行政代码只认列表里有的；null ＝ 明确取消这座城市（不回退全局）。
          if (Object.hasOwn(patch, "lifeCityCode")) {
            const code = patch.lifeCityCode;
            const selected = typeof code === "string" && lifeCityOptions().find(row => row.code === code);
            if (code !== null && !selected) return c.json({ ok: false, error: { message: "请从列表选一座城市" } }, 400);
            patch.lifeCity = selected ? selected.city : "";
          } else if (Object.hasOwn(patch, "lifeCity")) {
            patch.lifeCityCode = null;
          }
          const before = effectiveCityFor(agentId);
          const settings = store.setPartnerSettings(agentId, patch);
          const after = effectiveCityFor(agentId);
          // 换城、改授权、关插画：这位伙伴的旧发现候选、旧素材与旧稿当场作废。
          // 谁的设置变了才动谁——别的伙伴一点不受影响。
          applyPartnerCityChange(agentId, before, after);
          return c.json({ ok: true, settings, city: after });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      // ── 记忆：给她看和改（设置页用，不进聊天窗） ──

      app.get("/memory/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        const memory = store.readMemory(agentId);
        const pending = store.pendingMessages(agentId);
        return c.json({
          ok: true,
          agentId,
          profile: memory.profile,
          ledger: memory.ledger,
          archive: memory.archive,
          pendingMessages: pending.length,
        });
      });

      app.put("/memory/:agentId/profile", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const body = await c.req.json();
          const saved = store.setProfile(agentId, String(body?.text ?? ""));
          return c.json({ ok: true, profile: saved.profile });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.put("/memory/:agentId/ledger", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const body = await c.req.json();
          const day = String(body?.day ?? "").trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
            return c.json({ ok: false, error: { message: "day 要写成 YYYY-MM-DD" } }, 400);
          }
          const saved = store.upsertLedger(agentId, day, String(body?.text ?? ""));
          return c.json({ ok: true, ledger: saved.ledger });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.delete("/memory/:agentId/ledger/:day", (c) => {
        const agentId = c.req.param("agentId");
        const saved = store.removeLedger(agentId, c.req.param("day"));
        return c.json({ ok: true, ledger: saved.ledger });
      });

      /** 手动催一次整理（调试和"我改过聊天记录了"时用）。 */
      app.post("/memory/:agentId/tidy", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const rolled = await queueMemoryJob(agentId, async () => maybeRollup(agentId, { force: true }));
          const profile = await queueMemoryJob(agentId, async () =>
            maybeRefreshProfile(agentId, { force: true }),
          );
          const topics = await queueMemoryJob(agentId, async () => maybeExtractTopics(agentId, { force: true }));
          return c.json({ ok: true, rolled, profile, topics });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // ── 话题本（ta搁着的话题） ──

      app.get("/topics/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        const book = upkeepTopics(agentId);
        return c.json({ ok: true, agentId, ...book });
      });

      app.post("/topics/:agentId/extract", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const result = await queueMemoryJob(agentId, async () => maybeExtractTopics(agentId, { force: true }));
          return c.json({ ok: true, result, book: store.getTopicBook(agentId) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.put("/topics/:agentId/:topicId", async (c) => {
        const agentId = c.req.param("agentId");
        const topicId = c.req.param("topicId");
        try {
          const current = store.getTopicBook(agentId);
          if (!current.topics.some((row) => row.id === topicId)) return c.json({ ok: false, error: { message: "这条话题已经不在本子里了，请刷新页面" } }, 404);
          const body = await c.req.json();
          const correction = String(body?.correction ?? "").trim();
          if (!correction) return c.json({ ok: false, error: { message: "纠正内容不能为空" } }, 400);
          const book = correctTopic(store.getTopicBook(agentId), topicId, correction);
          return c.json({ ok: true, book: store.saveTopicBook(agentId, book) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.delete("/topics/:agentId/:topicId", (c) => {
        const agentId = c.req.param("agentId");
        const topicId = c.req.param("topicId");
        const current = store.getTopicBook(agentId);
        if (!current.topics.some((row) => row.id === topicId)) return c.json({ ok: false, error: { message: "这条话题已经不在本子里了，请刷新页面" } }, 404);
        const book = dropTopic(current, topicId);
        const state = store.getProactiveState(agentId);
        store.setProactiveState(agentId, { staged: (state.staged ?? []).filter((row) => row.topicId !== topicId) });
        return c.json({ ok: true, book: store.saveTopicBook(agentId, book) });
      });

      // ── 主动那层 ──

      app.get("/proactive", async (c) => {
        try {
          const partners = (await listPartners()).map((row) => ({
            id: row.id,
            name: row.name,
            settings: store.getPartnerSettings(row.id),
            state: store.getProactiveState(row.id),
          }));
          return c.json({
            ok: true,
            // 整份设置走投影（2026-12-07 审核）：以前直接展开原始设置，
            // 网易云 cookie、语音 Key 这些都原样出服务端了。
            global: globalSettingsView(),
            globalRuntime: store.getGlobalRuntime(),
            partners,
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // __CHAHUAHUI_DEV_ONLY__
      // 内测：手动跑一次主动巡检（跳过“到没到点”这道门，静默与日上限照管）。
      // 发布前连同 /probe 一起剥掉。
      if (DEV_TOOLS) app.post("/probe/tool", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const partners = await listPartners();
          const target = partners.find((row) => row.id === body?.agentId) ?? partners[0];
          const catalog = await ctx.models.list();
          const choice = resolveModelChoice(catalog, {
            partnerRef: target ? store.getPartnerSettings(target.id).model : null,
            globalRef: store.getGlobalSettings().model,
            agentRef: target ? await agentDefaultModel(target.id) : null,
          });
          const seen = [];
          const generated = await generateReply(ctx, {
            systemPrompt: "你是这位伙伴本人，正在跟对方聊天。你有一个搜索工具 web_search。",
            messages: [{ role: "user", content: String(body?.text ?? "你去查查最近有什么科技新闻") }],
            diagnostics: (row) => { if (String(row?.event ?? "").includes("tool")) seen.push(row); },
            maxTokens: 900,
            modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
            catalog,
            usageTag: { agentId: target?.id ?? null, kind: "probe" },
            tools: [SEARCH_TOOL],
            executeTool: async (call) => {
              diagnostics({ event: "probe.tool.called", name: call.name, args: call.arguments });
              return { isError: false, text: "【搜索结果（标题与摘要，不是网页正文）】· 假的一条结果：某厂商今天发了条新消息。" };
            },
          });
          return c.json({
            ok: true,
            agentId: target?.id ?? null,
            model: choice ? { provider: choice.provider, model: choice.model, source: choice.source } : null,
            via: generated.via,
            toolCalls: generated.toolCalls ?? [],
            text: String(generated.text ?? ""),
            events: seen,
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      if (DEV_TOOLS) app.post("/proactive/tick", async (c) => {
        try {
          const body = await c.req.json().catch(() => null);
          return c.json({ ok: true, result: await runProactiveTick({ force: body?.force !== false }) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：立刻跑一次「被轻踩之后当场开口」的巡检，不必等五分钟。
      if (DEV_TOOLS) app.post("/feed-back/tick", async (c) => {
        try {
          return c.json({ ok: true, result: await runFeedBackTick() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：立刻跑一次「ta 在一起听里要不要先走」的巡检，不必等五分钟。
      if (DEV_TOOLS) app.post("/music/together/leave-tick", async (c) => {
        try {
          return c.json({ ok: true, result: await runTogetherLeaveTick() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：立刻跑一次「她放歌时搭一句」的巡检，不必等五分钟（合听那条也在这里面）。
      if (DEV_TOOLS) app.post("/music/dropby/tick", async (c) => {
        try {
          return c.json({ ok: true, result: await runMusicDropbyTick() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：立刻跑一次兴趣探索，不必等 18～36 小时的节拍。
      // 走 store 自己的写入口把好奇心时间推前，不去改磁盘账本（改了也会被运行中的实例覆盖）。
      // 发布前连同 /probe 一起剥掉。
      if (DEV_TOOLS) app.post("/probe/explore", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const partners = await listPartners();
          const target = partners.find((row) => row.id === body?.agentId) ?? partners[0];
          if (!target) return c.json({ ok: false, error: "没有可用伙伴" }, 400);
          const now = new Date();
          const learning = readInterestLearning(store.getProactiveState(target.id).interestLearning, now);
          store.setProactiveState(target.id, {
            interestLearning: scheduleExploration(learning, new Date(now.getTime() - 36 * 3600 * 1000)),
          });
          const result = await maybeExploreInterest(target.id, target.name, now);
          return c.json({ ok: true, agentId: target.id, result });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：把当天的主动额度清零，便于反复验证主动链（发布前连同 /probe 一起剥掉）。
      // 只清计数，不改档位、不改她自己的设置。
      if (DEV_TOOLS) app.post("/probe/reset-quota", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const partners = await listPartners();
          const target = partners.find((row) => row.id === body?.agentId) ?? partners[0];
          if (!target) return c.json({ ok: false, error: "没有可用伙伴" }, 400);
          const day = dayKey(new Date());
          store.setProactiveState(target.id, { sentToday: { day, count: 0 } });
          store.setGlobalRuntime({ sentToday: { day, count: 0 } });
          return c.json({ ok: true, agentId: target.id, day });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 内测：直接让她分享一条待分享的视频（强制走兴趣由头，不靠抽签）。发布前剥掉。
      if (DEV_TOOLS) app.post("/probe/share-video", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const partners = await listPartners();
          const target = partners.find((row) => row.id === body?.agentId) ?? partners[0];
          if (!target) return c.json({ ok: false, error: "没有可用伙伴" }, 400);
          const pending = store.getVideoBook(target.id).pending.length;
          if (!pending) return c.json({ ok: false, error: "没有待分享的视频，先跑 /probe/explore" }, 400);
          devForceInterest = target.id;
          try {
            const result = await runProactiveTick({ force: true });
            return c.json({ ok: true, agentId: target.id, pendingBefore: pending, result });
          } finally {
            devForceInterest = null;
          }
        } catch (error) {
          devForceInterest = null;
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // __CHAHUAHUI_DEV_ONLY_END__
      // ── 小动作（只有一个动作；「戳一戳」「拍了拍」只是ta的叫法）──

      /** 这个动作现在长什么样：ta做的 / 她做的（设置页与聊天窗都用这个）。 */
      function actionView(agentId, partnerName) {
        const globalSettings = store.getGlobalSettings();
        const styleId = readStyleId(globalSettings);
        const settings = store.getPartnerSettings(agentId);
        const mine = readMyTemplateEntry(globalSettings);
        const theirs = readTemplateEntry(settings);
        return {
          styleId,
          label: actionLabel(styleId),
          styles: ACTION_STYLES.map((s) => ({ id: s.id, label: s.label, verb: s.verb, emoji: s.emoji })),
          myTemplate: mine?.text ?? "",
          partnerTemplate: theirs?.text ?? "",
          partnerDoesIt: renderActionLine(styleId, mine?.text, partnerName),
          iDoIt: renderMyActionLine(styleId, theirs?.text, partnerName),
        };
      }

      app.get("/action/:agentId", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const partner = (await listPartners()).find((row) => row.id === agentId);
          const partnerName = partner?.name ?? agentId;
          return c.json({ ok: true, partnerName, ...actionView(agentId, partnerName) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 让这位伙伴把ta那句重写一遍。 */
      app.post("/action/:agentId/rewrite", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const partner = (await listPartners()).find((row) => row.id === agentId);
          const partnerName = partner?.name ?? agentId;
          const result = await rollActionTemplate(agentId, partnerName, { force: true });
          return c.json({ ok: true, result, ...actionView(agentId, partnerName) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 她对这位伙伴做一下（那格空着就现叫ta写一句）。 */
      app.post("/action/:agentId", async (c) => {
        const agentId = c.req.param("agentId");
        try {
          const partner = (await listPartners()).find((row) => row.id === agentId);
          const partnerName = partner?.name ?? agentId;
          const stored = await deliverAction(agentId, { partnerName, from: "user", ensure: true });
          // 这里**不替ta 把未读收掉**：戳是她敲了一下，不代表 ta 已经看过她那几条。
          // 以前在这儿先收一次，于是变成「戳得动、话却还挂着未读」——收不掉的那些
          // （ta 压根没接上话的那句）就一直悬着。收未读挪到回戳那一刻，由 readyToPoke 看着办。
          // 用户又主动互动了，旧的等回音到此翻篇。
          store.setPartnerSettings(agentId, { awaiting: null });
          // 不马上接：排一个随机时刻，到点ta自己决定接不接（她看不到这一段）
          scheduleActionReply(agentId, { partnerName });
          return c.json({ ok: true, messageId: stored.id, line: stored.text });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // ── 茶话会里多加的那层（性格她可以调；关系账和爱好一个字都不往外给）──

      /** 只给性格和几个预设。关系走到哪一步、ta自己长了什么爱好，她看不到。 */
      app.get("/knowing/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        const knowing = store.getKnowing(agentId);
        const drafted = hasPersonality(knowing.personality);
        // 还没长过就当场补一份（不挡这次回包）；她那边轮询一下就有了
        if (!drafted) void maybeDraftPersonality(agentId).catch(() => {});
        const standing = personalityStanding({
          personality: knowing.personality,
          auto: knowing.personalityAuto,
          from: knowing.personalityFrom,
        });
        // 起跑线该量就量一份（只读那边的材料、数份量，不调模型，所以不挡回包）
        const seedLastTry = Date.parse(store.getPartnerSettings(agentId).seedMeasuredAt ?? "") || 0;
        if (seedStale(knowing.relationSeed, seedLastTry)) void measureRelationSeed(agentId).catch(() => {});
        return c.json({
          ok: true,
          personality: knowing.personality,
          // 系统自动定的那份（基准）：调过之后还能回到它；她怎么改都不动它
          auto: knowing.personalityAuto,
          // 现在生效那份的来历；分不清就是 null，界面宁可不说话也不说错话
          from: standing.from,
          edited: standing.edited,
          drafting: !drafted,
          /** 存过几版旧的（后悔药用），界面拿它决定要不要露「看看以前的样子」 */
          historyCount: (knowing.history ?? []).length,
          // 起跑线：从那边的痕量自动量的，或她自己锁的那份
          seed: knowing.relationSeed,
          seedMeasuring: !knowing.relationSeed,
          // 她能锁的档：从低到高（界面上越往下越熟），且不摆跟「从这儿开始」重样的那档
          seedTiers: SEED_PICK_TIERS.map((tier) => ({ id: tier.id, label: tier.label })),
          // 标签库：点一下就有描述，不用自己憋词
          tags: TEMPERAMENT_TAGS.map((tag) => ({ label: tag.label, note: tag.note })),
          presets: PERSONALITY_PRESETS.map((preset) => ({
            id: preset.id,
            label: preset.label,
            note: preset.note,
            surface: { tags: [...preset.surface.tags], signals: [...preset.surface.signals] },
            inner: { tags: [...preset.inner.tags], signals: [...preset.inner.signals] },
          })),
        });
      });

      /** 挑了预设就把两层铺满；自己挑标签就按挑的存；restore 就用回自动那份。 */
      app.put("/knowing/:agentId/personality", async (c) => {
        const agentId = c.req.param("agentId");
        let body;
        try {
          body = await c.req.json();
        } catch {
          return c.json({ ok: false, error: { message: "invalid-json" } }, 400);
        }
        const knowing = store.getKnowing(agentId);
        const presetId = String(body?.presetId ?? "").trim();
        let next;
        let from;
        if (body?.restore === true) {
          // 「回到自动那份」：自动那份还在就回到它（回完就算自动定的），
          // 没有基准（比如连人格文件都读不到）就只能清成空的，下次再判。
          next = knowing.personalityAuto
            ? { ...knowing.personalityAuto, updatedAt: new Date().toISOString() }
            : normalizePersonality(null);
          from = knowing.personalityAuto ? "auto" : null;
        } else if (presetId) {
          next = applyPersonalityPreset(presetId);
          if (!next) return c.json({ ok: false, error: { message: "没有这个气质" } }, 400);
          from = "user";
        } else {
          // 标签是一层最多两个、互相打架的不能放一起；规矩只在 knowing.js 里写一份
          const incoming = body?.personality;
          const problem = ["surface", "inner"]
            .map((layer) => layerTagProblem(incoming?.[layer]?.tags))
            .find((result) => !result.ok);
          if (problem) {
            return c.json({ ok: false, error: { message: tagProblemText(problem) } }, 400);
          }
          next = {
            ...normalizePersonality(incoming),
            updatedAt: new Date().toISOString(),
          };
          from = "user";
        }
        store.saveKnowing(agentId, { ...knowing, personality: next, personalityFrom: from });
        return c.json({ ok: true, personality: store.getKnowing(agentId).personality });
      });

      /**
       * 「重新看一次 ta 的样子」：拿现在手上最新的材料重判一份。
       * 她手动调过的话只更新基准那份（不动她挑的）；没调过就直接换掉现在用的。
       */
      app.post("/knowing/:agentId/redraft", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "缺少伙伴编号" } }, 400);
        try {
          const result = await maybeDraftPersonality(agentId, { force: true });
          return c.json({ ok: true, ...result, personality: store.getKnowing(agentId).personality });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /**
       * 起跑线：auto = 重新按那边的痕量量一份；zero = 从这儿开始（清掉起点）；
       * starting / chatty / close = 她自己锁一档。三样都只动相处史，亲近度一个字不变。
       */
      app.put("/knowing/:agentId/seed", async (c) => {
        const agentId = c.req.param("agentId");
        let body;
        try {
          body = await c.req.json();
        } catch {
          return c.json({ ok: false, error: { message: "invalid-json" } }, 400);
        }
        const mode = String(body?.mode ?? "auto").trim();
        if (mode !== "auto" && mode !== "zero" && !SEED_TIER_IDS.includes(mode)) {
          return c.json({ ok: false, error: { message: "unknown-seed-tier" } }, 400);
        }
        try {
          if (mode === "zero") {
            const knowing = store.getKnowing(agentId);
            const seed = zeroSeed();
            store.saveKnowing(agentId, { ...knowing, relationSeed: seed });
            store.setPartnerSettings(agentId, { seedMeasuredAt: new Date().toISOString() });
            diagnostics({ event: "knowing.seed", agentId, source: "manual", pick: "zero", trace: 0, turns: 0, activeDays: 0 });
            return c.json({ ok: true, seed });
          }
          const seed = await measureRelationSeed(agentId, mode === "auto" ? {} : { pick: mode });
          return c.json({ ok: true, seed });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // ── 作息（伙伴自己定的，她只能看）──

      // ── 头像（伙伴的、她自己的）──

      /**
       * 从 Hana 那边的头像文件现读现给。Hana 里换了头像，这边最迟 5 分钟跟着换。
       * 没头像就 404，前端退回一个字。
       */
      // ── 聊天背景：每位伙伴一间房，房间可以有自己的样子 ──
      //
      // 图不指回她挑的那个原文件：选中那一刻就把字节抄进茶话会自己的目录。
      // 她之后把原图删了、挠了，房间不会跟着空掉。

      const bgAgentId = (c) => {
        const id = String(c.req.param("agentId") ?? "").trim();
        return isValidPartnerId(id) ? id : "";
      };

      /** 取背景图本体。没设过就 404，前端当「这位伙伴还没设背景」处理。 */
      app.get("/background/:agentId", (c) => {
        const agentId = bgAgentId(c);
        if (!agentId) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        const current = store.getPartnerSettings(agentId).background;
        const requestedFile = String(c.req.query("file") ?? "").trim();
        const file = requestedFile && isBackgroundFile(requestedFile) ? requestedFile : current?.file;
        const bg = file ? { ...(current ?? {}), file, type: fileTypeOf(file) } : null;
        if (!bg) {
          ctx.logger.warn(`[${name}] 背景请求：${agentId} 没设过（或者读不出来）`);
          return c.json({ ok: false, error: { message: "这间房还没设背景" } }, 404);
        }
        const bytes = readBackgroundBytes(ctx.dataDir, bg.file);
        if (!bytes) {
          ctx.logger.warn(`[${name}] 背景请求：${agentId} 的图不在（${bg.file}）`);
          return c.json({ ok: false, error: { message: "背景图不在了" } }, 404);
        }
        ctx.logger.info(`[${name}] 背景请求：${agentId} → ${bg.file} ${bytes.length}B`);
        return c.body(bytes, 200, { "Content-Type": bg.type, "Cache-Control": "private, max-age=300" });
      });

      /**
       * 设背景。
       *   body.base64 / body.path：新增一张图，写进茶话会共享背景图库
       *   body.file：从已有图库切换当前背景
       *   body.opacity：背景透明度 0~100；旧 body.tone 仍兼容
       */
      app.post("/background/:agentId", async (c) => {
        const agentId = bgAgentId(c);
        if (!agentId) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        try {
          const body = await c.req.json();
          const settings = store.getPartnerSettings(agentId);
          const current = settings.background;
          const tone = body?.tone === undefined ? (current?.tone ?? "medium") : normalizeTone(body.tone);
          const requestedOpacity = normalizeOpacity(body?.opacity, tone);
          const filePath = String(body?.path ?? "").trim();
          const base64 = String(body?.base64 ?? "").trim();
          const requestedFile = String(body?.file ?? "").trim();
          if (!filePath && !base64 && requestedFile) {
            if (!isBackgroundFile(requestedFile) || !readBackgroundBytes(ctx.dataDir, requestedFile)) {
              return c.json({ ok: false, error: { message: "这张背景已经不在图库里了" } }, 404);
            }
            const opacity = Object.prototype.hasOwnProperty.call(settings.backgroundOpacity, requestedFile)
              ? settings.backgroundOpacity[requestedFile]
              : requestedOpacity;
            const next = store.setPartnerSettings(agentId, {
              background: { file: requestedFile, type: requestedFile.split(".").pop() === "jpg" ? "image/jpeg" : `image/${requestedFile.split(".").pop()}`, tone, opacity, at: new Date().toISOString() },
              backgroundOpacity: { ...settings.backgroundOpacity, [requestedFile]: opacity },
            });
            return c.json({ ok: true, background: next.background });
          }
          if (!filePath && !base64) {
            if (body?.tone === undefined && body?.opacity === undefined) {
              return c.json({ ok: false, error: { message: "要么给张图，要么给个透明度" } }, 400);
            }
            if (!current) return c.json({ ok: false, error: { message: "这间房还没设背景" } }, 404);
            const opacity = requestedOpacity;
            const next = store.setPartnerSettings(agentId, {
              background: { ...current, tone, opacity },
              backgroundOpacity: { ...settings.backgroundOpacity, [current.file]: opacity },
            });
            diagnostics({ event: "background.opacity", agentId, opacity });
            return c.json({ ok: true, background: next.background });
          }
          const bytes = base64
            ? Buffer.from(base64, "base64")
            : toBytes(await ctx.resources.read({ kind: "local-file", path: filePath }, { encoding: "base64" }));
          if (!bytes?.length) return c.json({ ok: false, error: { message: "这张图读不出来" } }, 400);
          const written = writeBackground(ctx.dataDir, bytes);
          const opacity = requestedOpacity;
          const next = store.setPartnerSettings(agentId, {
            background: { ...written, tone, opacity, at: new Date().toISOString() },
            backgroundOpacity: { ...settings.backgroundOpacity, [written.file]: opacity },
          });
          diagnostics({ event: "background.set", agentId, bytes: bytes.length, type: written.type, opacity });
          return c.json({ ok: true, background: next.background });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.get("/backgrounds/:agentId", (c) => {
        const agentId = bgAgentId(c);
        if (!agentId) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        return c.json({ ok: true, backgrounds: listBackgrounds(ctx.dataDir), current: store.getPartnerSettings(agentId).background });
      });

      /** 清掉当前选择，或按确认结果删除共享图库里的文件。 */
      app.delete("/background/:agentId", (c) => {
        const agentId = bgAgentId(c);
        if (!agentId) return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        const current = store.getPartnerSettings(agentId).background;
        const file = String(c.req.query("file") ?? "").trim();
        const remove = c.req.query("remove") === "1";
        if (!remove) {
          // 清除当前选择不会动共享图库里的文件，之后仍然可以切回来。
          if (!file || file === current?.file) store.setPartnerSettings(agentId, { background: null });
          diagnostics({ event: "background.clear", agentId, file: file || current?.file || null });
          return c.json({ ok: true });
        }
        if (!isBackgroundFile(file) || !readBackgroundBytes(ctx.dataDir, file)) {
          return c.json({ ok: false, error: { message: "这张背景已经不在图库里了" } }, 404);
        }
        if (!removeBackgroundFile(ctx.dataDir, file)) {
          return c.json({ ok: false, error: { message: "背景没删掉，请再试一次" } }, 500);
        }
        const affectedPartners = Object.entries(store.allPartnerSettings())
          .filter(([, pref]) => pref.background?.file === file)
          .map(([id]) => id);
        for (const id of affectedPartners) store.setPartnerSettings(id, { background: null });
        diagnostics({ event: "background.remove", agentId, file, affectedPartners: affectedPartners.length });
        return c.json({ ok: true, removed: file, affectedPartners: affectedPartners.length });
      });

      // 茶话会自己的图库：外部表情包数据源只负责提供导入来源，日常展示与发送都读这里。
      app.get("/library/stickers", (c) => {
        const library = listStickerLibrary(ctx.dataDir);
        // 图库大了以后网格靠缩略图转；这里顺手在后台把缺的缩略图补齐，
        // 补完就再也不占事。补不出来的（认不出的格式）会被反复跳过，所以只跑一次。
        void startThumbWarmup(ctx.dataDir, library.stickers, (row) => readStickerBytesOf(ctx.dataDir, row));
        return c.json({ ok: true, ...library });
      });

      // 只有表情包数据源存在且公开快照可读时，才提供「添加表情包」来源。
      // 没读到就说清楚为什么，不拿一句「请确认插件已启动」冤枉人。
      // 没有标签的图不给选：伙伴那边只能看到"[表情]"两个字，发出去是添乱。
      app.get("/sticker-source", async (c) => {
        try {
          const { index, reason } = await readCatalogWithReason(ctx);
          if (!index) return c.json({ ok: true, available: false, reason, stickers: [], hiddenUntagged: 0 });
          const rows = Array.isArray(index.stickers) ? index.stickers : [];
          const usable = rows.filter((row) => hasUsableTags(row));
          // 进货页的网格也是几百张图，同样走缩略图；缺的提前在后台补。
          void startThumbWarmup(ctx.dataDir, usable, (row) => readStickerBytes(ctx, row.file, guessedHanaHome), { idleMs: 200, scope: "source" });
          return c.json({
            ok: true,
            available: true,
            reason: "ok",
            hiddenUntagged: rows.length - usable.length,
            stickers: usable.map((row) => ({
              id: String(row.id),
              emotion: Array.isArray(row.emotion) ? row.emotion.slice(0, 3) : [],
              scene: Array.isArray(row.scene) ? row.scene.slice(0, 3) : [],
              keywords: Array.isArray(row.keywords) ? row.keywords.slice(0, 5) : [],
              description: String(row.description ?? "").slice(0, 80),
            })),
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/library/groups", async (c) => {
        try {
          const body = await c.req.json();
          return c.json({ ok: true, group: createStickerGroup(ctx.dataDir, body?.name) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.patch("/library/groups/:id", async (c) => {
        try {
          const body = await c.req.json();
          return c.json({ ok: true, group: renameStickerGroup(ctx.dataDir, String(c.req.param("id") ?? ""), body?.name) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.post("/library/import", async (c) => {
        try {
          const body = await c.req.json();
          const ids = [...new Set((Array.isArray(body?.sourceIds) ? body.sourceIds : []).map(String).filter(Boolean))].slice(0, 100);
          if (!ids.length) return c.json({ ok: false, error: { message: "先选几张表情包" } }, 400);
          const index = await readSourceCatalog(ctx);
          if (!index) return c.json({ ok: false, error: { message: "表情包来源当前不可用" } }, 409);
          const groupId = String(body?.groupId ?? "").trim();
          const library = listStickerLibrary(ctx.dataDir);
          if (groupId && !library.groups.some((group) => group.id === groupId)) {
            return c.json({ ok: false, error: { message: "茶话会分组不存在" } }, 400);
          }
          const rows = new Map((index.stickers ?? []).map((row) => [String(row.id), row]));
          const imported = [];
          for (let at = 0; at < ids.length; at += IMPORT_READ_CONCURRENCY) {
            const batch = await Promise.all(
              ids.slice(at, at + IMPORT_READ_CONCURRENCY).map(async (id) => {
                const row = rows.get(id);
                if (!row?.file || !hasUsableTags(row)) return null;
                const found = await readStickerBytes(ctx, row.file, guessedHanaHome);
                return found ? { row, found } : null;
              }),
            );
            for (const item of batch) {
              if (!item) continue;
              imported.push(importStickerBytes(ctx.dataDir, { ...item.row, contentType: item.found.contentType }, item.found.bytes, groupId ? [groupId] : []));
            }
          }
          return c.json({ ok: true, imported: imported.length, duplicates: imported.filter((item) => item.duplicate).length });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 聊天里的一张图收进表情包：装了表情包就递过去（它自己会认图），顺手在茶话会留一张；
      // 没装 / 没启用 / 递不过去就只留茶话会这边，不打扰她。
      // ── 关于我（2026-11-27）：她自己的那份最小设定 ──
      // 全局一份，所有伙伴共用：她是同一个人。照片单独存，不进设置本体。
      app.get("/profile", (c) => {
        const status = normalizeUserBadge(store.getGlobalSettings().userBadge);
        return c.json({
          ok: true,
          profile: readUserProfile(),
          status,
          // 音乐正在放/一起听正开着时，头上自动摊的那块（不是手动存的）；设置页据此说明一句。
          autoStatus: userAutoBadge(),
          statusChoices: USER_STATUSES.map(({ id, label, description, tone, icon }) => ({ id, label, description, tone, icon })),
        });
      });
      // 我的状态（2026-12-17）：她自己挂的牌子，全局一份；传 null 就是摘掉。
      app.post("/profile/status", async (c) => {
        try {
          const body = await c.req.json();
          const raw = body?.status ?? null;
          if (raw === null) {
            store.setGlobalSettings({ userBadge: null });
            return c.json({ ok: true, status: null, autoStatus: userAutoBadge() });
          }
          const next = normalizeUserBadge(raw);
          if (!next) return c.json({ ok: false, error: { message: "这个状态认不得" } }, 400);
          next.updatedAt = new Date().toISOString();
          store.setGlobalSettings({ userBadge: next });
          return c.json({ ok: true, status: normalizeUserBadge(next), autoStatus: userAutoBadge() });
        } catch (cause) { return error(c, cause); }
      });
      app.post("/profile", async (c) => {
        try {
          const body = await c.req.json();
          const current = readUserProfile();
          const patch = body?.profile && typeof body.profile === "object" ? body.profile : body;
          const next = normalizeUserProfile({ ...current, ...(patch ?? {}) });
          // 照片只能走 /profile/photo，不跟着这次提交被覆盖掉。
          next.photo = current.photo;
          next.photoAt = current.photoAt;
          next.updatedAt = new Date().toISOString();
          // 称呼不在这里存第二份：它写回 userNameOverride，跟「聊天显示」那个是同一个。
          next.nickname = "";
          const settingsPatch = { userProfile: next };
          if (typeof patch?.nickname === "string") settingsPatch.userNameOverride = patch.nickname.trim().slice(0, 24);
          store.setGlobalSettings(settingsPatch);
          return c.json({ ok: true, profile: readUserProfile() });
        } catch (cause) { return error(c, cause); }
      });
      // 传一张她的形象图：存下来，顺带让识图模型把能看出来的那几项填好。
      // 填好的东西只是建议，她改不改以她最后保存的为准。
      app.post("/profile/photo", async (c) => {
        try {
          const body = await c.req.json();
          const data = body?.image?.data;
          if (typeof data !== "string" || !data) throw new Error("没有收到图片");
          const raw = data.replace(/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/u, "");
          if (!raw || raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(raw)) throw new Error("图片数据格式不正确");
          const bytes = Buffer.from(raw, "base64");
          if (!bytes.length) throw new Error("图片是空的");
          if (bytes.length > 10 * 1024 * 1024) throw new Error("图片太大了，单张上限 10MB");
          const mimeType = detectImageType(bytes);
          const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : mimeType === "image/gif" ? "gif" : "jpg";
          fs.mkdirSync(userProfileDir, { recursive: true });
          // 只留一张：换了新图，旧的当场作废，不会在盘上越积越多。
          for (const name of fs.readdirSync(userProfileDir)) {
            if (name.startsWith("photo.") && name !== `photo.${ext}`) {
              try { fs.unlinkSync(path.join(userProfileDir, name)); } catch { /* 删不掉不挡事 */ }
            }
          }
          fs.writeFileSync(path.join(userProfileDir, `photo.${ext}`), bytes);
          const profile = normalizeUserProfile({
            ...readUserProfile(),
            photo: true,
            photoAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          store.setGlobalSettings({ userProfile: profile });
          const patch = await describeUserPhoto({ bytes, mimeType });
          diagnostics({ event: "profile.photo.saved", bytes: bytes.length, vision: Boolean(patch) });
          return c.json({ ok: true, profile, patch });
        } catch (cause) { return error(c, cause); }
      });
      // 取回那张图：只读本地这一张，不列目录、不外链。
      app.get("/profile/photo", (c) => {
        try {
          const name = fs.existsSync(userProfileDir)
            ? fs.readdirSync(userProfileDir).find((row) => row.startsWith("photo."))
            : null;
          if (!name) return c.json({ ok: false, error: { message: "还没有图" } }, 404);
          const ext = path.extname(name).slice(1).toLowerCase();
          const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
          return c.body(fs.readFileSync(path.join(userProfileDir, name)), 200, { "content-type": mime, "cache-control": "no-store" });
        } catch (cause) { return error(c, cause); }
      });
      app.delete("/profile/photo", (c) => {
        try {
          if (fs.existsSync(userProfileDir)) {
            for (const name of fs.readdirSync(userProfileDir)) {
              if (name.startsWith("photo.")) { try { fs.unlinkSync(path.join(userProfileDir, name)); } catch { /* 同上 */ } }
            }
          }
          const profile = normalizeUserProfile({ ...readUserProfile(), photo: false, photoAt: "", updatedAt: new Date().toISOString() });
          store.setGlobalSettings({ userProfile: profile });
          return c.json({ ok: true, profile });
        } catch (cause) { return error(c, cause); }
      });

      // ── 她的衣橱（2026-11-27）──
      // 九档风格，每套一张参考图。图是锚，文字只是第一版的配方。
      app.get("/closet", (c) => c.json({ ok: true, closet: closetStatus() }));
      app.get("/closet/:styleId/image", (c) => {
        try {
          const style = closetStyleOf(c.req.param("styleId"));
          if (!style) return c.json({ ok: false, error: { message: "没有这个风格" } }, 404);
          const file = findClosetFile(style.id);
          if (!file) return c.json({ ok: false, error: { message: "这套还没定下来" } }, 404);
          const ext = path.extname(file).slice(1).toLowerCase();
          const mime = ext === "jpg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
          return c.body(fs.readFileSync(file), 200, { "content-type": mime, "cache-control": "no-store" });
        } catch (cause) { return error(c, cause); }
      });
      // 第一次生成：只画衣服、不画人。重做：带旧图当参考，只改她点名的那一处。
      app.post("/closet/:styleId/generate", async (c) => {
        const style = closetStyleOf(c.req.param("styleId"));
        if (!style) return c.json({ ok: false, error: { message: "没有这个风格" } }, 404);
        // 这一格用的是现成的图，没有东西可画。
        if (closetIsOwn(style.id)) return c.json({ ok: false, error: { message: "这一格用的是你现成的图，不用生成" } }, 400);
        if (closetBusy.has(style.id)) return c.json({ ok: false, error: { message: "这套还在画，别急着点" } }, 409);
        const body = await c.req.json().catch(() => ({}));
        const change = String(body?.change ?? "").trim().slice(0, 200);
        closetBusy.add(style.id);
        closetErrors.delete(style.id);
        // 生图动辄一分钟，宿主那条路由等不了那么久——超时只会回一个 Internal Server Error，
        // 图其实在后台画完了（2026-11-27 实机碰上过）。所以这里立刻放手，前端轮询看结果。
        void (async () => {
          try {
            const current = readCloset();
            const ready = current.styles[style.id]?.image === true;
            const old = ready ? findClosetFile(style.id) : null;
            const gender = readUserProfile().gender;
            // 传了形象图就让它定画风：否则衣橱里是照片风，往后跟二次元的她拼不到一起。
            // 它只进参考图，提示词里写死了“只学画风、不画图里那个人”。
            const photoFile = findUserPhotoFile();
            const styleRef = Boolean(photoFile);
            // 第一次也能带她自己写的要求：不写才全靠这一档的配方。
            const prompt = ready
              ? closetRedoPrompt(style.id, { change, gender, styleRef })
              : closetFirstPrompt(style.id, { gender, wish: change, styleRef });
            const choice = normalizeImageModelPatch(store.getGlobalSettings().imageModel);
            const result = await generateViaHost(ctx, {
              prompt,
              referencePaths: [...(old ? [old] : []), ...(photoFile ? [photoFile] : [])],
              ratio: "1:1",
              quality: "auto",
              provider: choice.provider || undefined,
              model: choice.model || undefined,
            });
            const mimeType = mimeOfImageBytes(result.bytes);
            writeClosetFile(style.id, result.bytes, mimeType);
            const next = normalizeCloset({
              ...current,
              active: current.active || style.id,
              styles: {
                ...current.styles,
                [style.id]: { image: true, prompt: prompt.slice(0, 400), at: new Date().toISOString() },
              },
            });
            store.setGlobalSettings({ closet: next });
            diagnostics({ event: "closet.generated", style: style.id, first: !ready, bytes: result.bytes.length });
          } catch (cause) {
            closetErrors.set(style.id, String(cause?.message ?? cause).slice(0, 200));
            diagnostics({ event: "closet.generate.failed", style: style.id, error: describeError(cause) });
          } finally { closetBusy.delete(style.id); }
        })();
        return c.json({ ok: true, pending: true, closet: closetStatus() }, 202);
      });
      app.post("/closet/active", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const style = closetStyleOf(body?.styleId);
          const current = readCloset();
          // 生成过的风格，或者「用我这身」且确实传了图，才能当今天穿
          const usable = style && (closetIsOwn(style.id)
            ? Boolean(findUserPhotoFile())
            : current.styles[style.id]?.image === true);
          if (!style || !usable) {
            return c.json({ ok: false, error: { message: "这套还没定下来，先生成一张" } }, 400);
          }
          const next = normalizeCloset({ ...current, active: style.id });
          store.setGlobalSettings({ closet: next });
          return c.json({ ok: true, closet: closetStatus() });
        } catch (cause) { return error(c, cause); }
      });
      app.delete("/closet/:styleId", (c) => {
        try {
          const style = closetStyleOf(c.req.param("styleId"));
          if (!style) return c.json({ ok: false, error: { message: "没有这个风格" } }, 404);
          if (closetIsOwn(style.id)) return c.json({ ok: false, error: { message: "这一格用的是你那张图，要删改去上面那张形象图" } }, 400);
          const current = readCloset();
          const styles = { ...current.styles };
          delete styles[style.id];
          const next = normalizeCloset({ ...current, active: current.active === style.id ? "" : current.active, styles });
          store.setGlobalSettings({ closet: next });
          const file = findClosetFile(style.id);
          if (file) { try { fs.unlinkSync(file); } catch { /* 删不掉不挡事 */ } }
          return c.json({ ok: true, closet: closetStatus() });
        } catch (cause) { return error(c, cause); }
      });

      app.post("/library/collect-sticker", async (c) => {
        try {
          const body = await c.req.json();
          const agentId = String(body?.agentId ?? "").trim();
          const attachmentId = String(body?.attachmentId ?? "").trim();
          if (!agentId || !attachmentId) return c.json({ ok: false, error: { message: "缺少伙伴或图片" } }, 400);
          const result = await collectStickerImage({
            dataDir: ctx.dataDir,
            agentId,
            attachment: attachmentId,
            readAttachment,
            forward: async (tmpPath) => {
              const answer = await ctx.bus.request(COLLECT_TARGET, { sourcePath: tmpPath }, { timeout: 20_000 });
              if (!answer?.ok) throw new Error(answer?.error || "表情包没收下");
              return answer;
            },
          });
          if (!result.ok) return c.json({ ok: false, error: { message: "这张图已经不在了，可能刚被清理" } }, 404);
          diagnostics({ event: "sticker.collect", agentId, attachmentId, forwardedOk: result.forwardedOk, duplicate: result.duplicate });
          return c.json(result);
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 「允许作为表情动作参考」：她按一下就算授权，可以撤回。
      // 只认这位伙伴自己的附件：本地读得到、属主对得上，才谈得上授权；不接 URL，不跨 App 扫。
      app.post("/library/sticker-correction", async (c) => {
        try {
          const { agentId, stickerId, expectedMeaning } = await c.req.json();
          if (!isValidPartnerId(agentId) || typeof stickerId !== "string" || !/^[\w-]{1,120}$/u.test(stickerId)) {
            return c.json({ ok: false, error: { message: "表情参数不合法" } }, 400);
          }
          const index = await readCatalog(ctx);
          const catalog = index ? buildCatalog(index, agentId) : null;
          const id = readStickerLibrary(ctx.dataDir).stickers.find(row => row.id === stickerId)?.sourceId || stickerId;
          const learned = learnedStickerCatalog(agentId, catalog);
          const meaning = learned?.byId.has(id) ? store.readMemory(agentId).stickerCorrections.find(row => row.id === id)?.meaning : undefined;
          if (!meaning) return c.json({ ok: false, error: { message: "这张共享表情没有可同步的纠正" } }, 404);
          if (expectedMeaning === undefined) return c.json({ ok: true, meaning });
          if (expectedMeaning !== meaning) return c.json({ ok: false, error: { message: "用法已变化，请重新确认" } }, 409);
          const result = await ctx.bus.request("app:biaoqingbao-app/sticker/adopt-usage", { stickerId: id, meaning }, { timeout: 10_000 });
          if (result?.ok !== true) return c.json({ ok: false, error: { message: result?.error || "表情包应用没有确认采纳" } }, 502);
          return c.json({ ok: true });
        } catch (error) {
          return c.json({ ok: false, error: { message: describeError(error) } }, 502);
        }
      });

      app.get("/library/reference-use/:agentId/:attachmentId", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const attachmentId = String(c.req.param("attachmentId") ?? "").trim();
        if (!isValidPartnerId(agentId) || !attachmentId) return c.json({ ok: false, error: { message: "参数不合法" } }, 400);
        const meta = ownAttachmentMeta(agentId, attachmentId);
        if (!meta) return c.json({ ok: false, error: { message: "这张图不在了" } }, 404);
        return c.json({ ok: true, referenceUse: normalizeReferenceUse(meta.referenceUse) });
      });

      app.post("/library/reference-use", async (c) => {
        try {
          const body = await c.req.json();
          const agentId = String(body?.agentId ?? "").trim();
          const attachmentId = String(body?.attachmentId ?? "").trim();
          const allowed = body?.allowed === true;
          if (!isValidPartnerId(agentId) || !attachmentId) return c.json({ ok: false, error: { message: "参数不合法" } }, 400);
          const meta = ownAttachmentMeta(agentId, attachmentId);
          if (!meta) return c.json({ ok: false, error: { message: "这张图不在了" } }, 404);
          // 只允许显式授权自己在这段对话发过、尚未撤回的图片。
          if (allowed && (!fs.existsSync(attachmentPath(attachmentId))
            || !store.getThread(agentId).messages.some((row) => row.role === "user" && !row.recalled && row.attachment?.id === attachmentId))) {
            return c.json({ ok: false, error: { message: "这张图已经不在了" } }, 404);
          }
          const written = writeReferenceUseMeta(agentId, attachmentId, allowed);
          if (!written) return c.json({ ok: false, error: { message: "没写上" } }, 500);
          if (!allowed) {
            // 撤回授权：照这张图做出来的稿子当场作废，已经发出去的也不再许复用。
            const pending = store.getPendingShares(agentId);
            const kept = pending.filter((row) => row.sourceAttachmentId !== attachmentId);
            if (kept.length !== pending.length) store.savePendingShares(agentId, kept);
            for (const metaItem of partnerAttachmentMetas(agentId)) {
              if (String(metaItem?.source?.kind ?? "") !== "self-made-sticker") continue;
              if (String(metaItem?.source?.sourceAttachmentId ?? "") !== attachmentId) continue;
              writeCollectionMeta(agentId, metaItem.id, { sticker: false, sourceAt: Date.now() });
            }
          }
          diagnostics({ event: "image.reference-use", agentId, attachmentId, allowed });
          return c.json({ ok: true, referenceUse: normalizeReferenceUse(written.referenceUse) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 导入页要的是「全库」：它跟哪个伙伴没关系，不能按伙伴白名单筛。
      // 聊天那条路（/sticker/:agentId/:id）不动，那边该按白名单还是按白名单。
      app.get("/source-sticker/:id", async (c) => {
        const id = String(c.req.param("id") ?? "").trim();
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
          return c.json({ ok: false, error: { message: "表情包编号不合法" } }, 400);
        }
        try {
          const index = await readCatalog(ctx);
          const row = sourceRowById(index, id);
          if (!row?.file) return c.json({ ok: false, error: { message: "没有这张图" } }, 404);
          const found = await readStickerBytes(ctx, row.file, guessedHanaHome);
          if (!found) return c.json({ ok: false, error: { message: "读不到这张图" } }, 404);
          return c.body(found.bytes, 200, { "Content-Type": found.contentType, "Cache-Control": "private, max-age=3600" });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 图库里拖一下就能换位置。传上来的是这一屏排好的顺序，
      // 后端只把这批图挪回它们原来占的坑位，别的图不跟着跳。
      app.post("/library/stickers/order", async (c) => {
        try {
          const body = await c.req.json();
          return c.json({ ok: true, ...reorderStickers(ctx.dataDir, body?.ids) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 右键「置顶 / 放到最后」：一次只动一张，返回整份新顺序。
      app.post("/library/stickers/:id/pin", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const position = body?.position === "bottom" ? "bottom" : "top";
          const result = moveStickerToEdge(ctx.dataDir, String(c.req.param("id") ?? ""), position);
          if (!result.ok) return c.json({ ok: false, error: { message: "图库里没有这张" } }, 404);
          return c.json({ ok: true, ...result });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 从图库移除一张。图片文件故意留着：她以前发出去的那条消息还得看得见。
      app.delete("/library/stickers/:id", (c) => {
        try {
          if (!removeSticker(ctx.dataDir, String(c.req.param("id") ?? ""))) {
            return c.json({ ok: false, error: { message: "图库里没有这张" } }, 404);
          }
          return c.json({ ok: true });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 删分组：组里的图不跟着删，退回「全部」。
      app.delete("/library/groups/:id", (c) => {
        try {
          if (!removeStickerGroup(ctx.dataDir, String(c.req.param("id") ?? ""))) {
            return c.json({ ok: false, error: { message: "没有这个分组" } }, 404);
          }
          return c.json({ ok: true });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 新图读茶话会自己的目录；旧消息里的外部 id 仍走旧来源，保证历史不失图。
      app.get("/sticker/:agentId/:id", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const id = String(c.req.param("id") ?? "").trim();
        if (!isValidPartnerId(agentId) || !/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
          return c.json({ ok: false, error: { message: "表情包编号不合法" } }, 400);
        }
        try {
          // 旧图当表情发：id 是本伙伴的附件 id 时直接读原件（不复制字节、不进图库）。
          // 读不到就往下走原路，不抢公共图库里同名的号。
          if (/^img_[A-Za-z0-9_-]{1,120}$/.test(id)) {
            // 还没发出去的私藏稿子不露面：表情这条路也不行，等它真的发出去再说。
            if (isPendingShareDraft(agentId, id)) return c.json({ ok: false, error: { message: "没有这张图" } }, 404);
            const old = readAttachment(id, agentId);
            if (old?.data?.length) return c.body(old.data, 200, { "Content-Type": old.mimeType, "Cache-Control": "private, max-age=3600" });
          }
          const own = readOwnSticker(ctx.dataDir, id);
          if (own) return c.body(own.bytes, 200, { "Content-Type": own.contentType, "Cache-Control": "private, max-age=3600" });
          const index = await readCatalog(ctx);
          const catalog = index ? buildCatalog(index, agentId) : null;
          const row = catalog?.byId.get(id);
          if (!row?.file) return c.json({ ok: false, error: { message: "没有这张图" } }, 404);
          const found = await readStickerBytes(ctx, row.file, guessedHanaHome);
          if (!found) return c.json({ ok: false, error: { message: "读不到这张图" } }, 404);
          return c.body(found.bytes, 200, { "Content-Type": found.contentType, "Cache-Control": "private, max-age=3600" });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /*
       * 缩略图：格子只有五十来像素，悬浮大预览也只有 168，
       * 没必要为了看一眼去驮一兆多的原图。这里先缩到 256 再发，
       * 图库两百多张铺满一屏，从几百 MB 降到几 MB，网格才转得起来。
       * 缩不出来的（认不出的格式）就地退回原图，宁可慢也不能给空白。
       */
      app.get("/sticker-thumb/:agentId/:id", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        const id = String(c.req.param("id") ?? "").trim();
        if (!isValidPartnerId(agentId) || !/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
          return c.json({ ok: false, error: { message: "表情包编号不合法" } }, 400);
        }
        try {
          // 旧图当表情发：缩略图那条路也得认附件 id，否则手机端读不到。
          if (/^img_[A-Za-z0-9_-]{1,120}$/.test(id)) {
            const old = readAttachment(id, agentId);
            if (old?.data?.length) return c.body(old.data, 200, { "Content-Type": old.mimeType, "Cache-Control": "private, max-age=3600" });
          }
          const ownRow = readStickerRow(ctx.dataDir, id);
          if (ownRow) {
            const thumb = await ensureStickerThumb(ctx.dataDir, ownRow, () => readStickerBytesOf(ctx.dataDir, ownRow));
            if (thumb) return c.body(thumb, 200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" });
            /*
             * 缩不出来就把这张自己的原图发过去。
             * 这里以前直接掉下去查来源快照，而自己图库里的图在快照里根本没有——
             * 结果就是 404，格子上永远一个破图。宁可慢一点，也不能给空白。
             */
            const own = readStickerBytesOf(ctx.dataDir, ownRow);
            if (own) return c.body(own.bytes, 200, { "Content-Type": own.contentType, "Cache-Control": "private, max-age=3600" });
            return c.json({ ok: false, error: { message: "读不到这张图" } }, 404);
          }
          const index = await readCatalog(ctx);
          const row = index ? buildCatalog(index, agentId)?.byId.get(id) : null;
          if (!row?.file) return c.json({ ok: false, error: { message: "没有这张图" } }, 404);
          const thumb = await ensureStickerThumb(ctx.dataDir, row, () => readStickerBytes(ctx, row.file, guessedHanaHome));
          if (thumb) return c.body(thumb, 200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" });
          const found = await readStickerBytes(ctx, row.file, guessedHanaHome);
          if (!found) return c.json({ ok: false, error: { message: "读不到这张图" } }, 404);
          return c.body(found.bytes, 200, { "Content-Type": found.contentType, "Cache-Control": "private, max-age=3600" });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/source-sticker-thumb/:id", async (c) => {
        const id = String(c.req.param("id") ?? "").trim();
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
          return c.json({ ok: false, error: { message: "表情包编号不合法" } }, 400);
        }
        try {
          const index = await readCatalog(ctx);
          const row = sourceRowById(index, id);
          if (!row?.file) return c.json({ ok: false, error: { message: "没有这张图" } }, 404);
          const thumb = await ensureStickerThumb(ctx.dataDir, row, () => readStickerBytes(ctx, row.file, guessedHanaHome));
          if (thumb) return c.body(thumb, 200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" });
          const found = await readStickerBytes(ctx, row.file, guessedHanaHome);
          if (!found) return c.json({ ok: false, error: { message: "读不到这张图" } }, 404);
          return c.body(found.bytes, 200, { "Content-Type": found.contentType, "Cache-Control": "private, max-age=3600" });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/avatar/:agentId", async (c) => {
        const raw = String(c.req.param("agentId") ?? "");
        const kind = raw === "__user" ? "user" : "agent";
        // 这个值会拼进文件路径，先过关。头像那条以前没校验。
        if (kind === "agent" && !isValidPartnerId(raw)) {
          return c.json({ ok: false, error: { message: "伙伴编号不合法" } }, 400);
        }
        try {
          const avatar = kind === "user"
            ? await getAvatar("user", null, null)
            : await resolvePartnerAvatar(raw);
          if (!avatar) return c.json({ ok: false, error: { message: "没有头像" } }, 404);
          return c.body(avatar.bytes, 200, {
            "Content-Type": avatar.contentType,
            "Cache-Control": "private, max-age=1800",
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/workfeed", (c) => {
        try {
          return c.json({ ok: true, workfeed: store.readWorkfeed() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.delete("/workfeed/:eventId", (c) => {
        try {
          const eventId = String(c.req.param("eventId") ?? "").trim();
          if (!eventId || eventId.length > 180) return c.json({ ok: false, error: { message: "记录编号不合法" } }, 400);
          return c.json({ ok: true, workfeed: store.removeWorkEvent(eventId) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.post("/workfeed/clear", (c) => {
        try {
          store.clearWorkfeed();
          return c.json({ ok: true, workfeed: store.readWorkfeed() });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.get("/user-rhythm", async (c) => {
        try {
          const settings = store.getGlobalSettings();
          const allPartners = await listAllPartners();
          const messages = allPartners.flatMap((partner) => store.getThread(partner.id).messages);
          const profile = analyzeUserRhythm(messages, { since: settings.rhythmResetAt });
          return c.json({
            ok: true,
            settings: {
              enabled: settings.rhythmEnabled,
              styleEnabled: settings.rhythmStyleEnabled,
              proactiveEnabled: settings.rhythmProactiveEnabled,
              resetAt: settings.rhythmResetAt,
            },
            profile,
            text: settings.rhythmEnabled ? userRhythmText(messages, {
              since: settings.rhythmResetAt,
              includeStyle: settings.rhythmStyleEnabled,
            }) : "",
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.post("/user-rhythm/clear", (c) => {
        try {
          const resetAt = new Date().toISOString();
          store.setGlobalSettings({ rhythmResetAt: resetAt });
          store.setGlobalRuntime({ rhythmCueDay: null });
          return c.json({ ok: true, resetAt });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      app.get("/diagnostics", (c) => {
        try {
          const file = path.join(ctx.dataDir, "v2", "diagnostics.jsonl");
          const raw = fs.readFileSync(file, "utf8").trim().split("\n");
          return c.json({ ok: true, lines: raw.slice(-40) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 404);
        }
      });

      // __CHAHUAHUI_DEV_ONLY__
      // ── M0 探针（保留，用于回归） ──
      if (DEV_TOOLS) app.get("/probe/last", (c) => {
        try {
          return c.json(JSON.parse(fs.readFileSync(path.join(ctx.dataDir, "v2", "probe-result.json"), "utf8")));
        } catch (error) {
          return c.json({ ok: false, note: "还没有探针结果", error: describeError(error) }, 404);
        }
      });

      // 最多八次、严格无重试的配对入口；重复 runId 只返回原测试，不另发模型请求。
      if (DEV_TOOLS) app.post("/probe/reply-rules", async (c) => {
        try { return c.json(await startReplyRuleProbe(await c.req.json())); }
        catch (error) { return c.json({ ok: false, error: describeError(error) }, 400); }
      });
      if (DEV_TOOLS) app.get("/probe/reply-rules/:runId", (c) => {
        const state = replyRuleProbeRuns.get(String(c.req.param("runId")));
        if (!state) return c.json({ ok: false, note: "没有这次配对测试" }, 404);
        return c.json(state);
      });

      // 内测用的体感测试台：活儿在 tasteProbeOnce 里（见上）。发布前连同 /probe 一起剥掉。
      if (DEV_TOOLS) app.post("/probe/taste", async (c) => {
        let body = {};
        try {
          body = await c.req.json();
        } catch {
          body = {};
        }
        try {
          // 现成的实验：她点一下按钮就跑这一套，不用自己配参数
          const preset = body?.experiment ? TASTE_EXPERIMENTS[String(body.experiment)] : null;
          const input = preset ? { ...preset, agentId: String(body?.agentId ?? "").trim() } : body;
          // 模型调用慢：要后台跑就立刻把结果文件路径还回去，别让 HTTP 等在那儿
          if (body?.background) {
            return c.json({ ok: true, background: true, file: startTasteProbe(input) });
          }
          return c.json(await tasteProbeOnce(input));
        } catch (error) {
          return c.json(
            { ok: false, error: describeError(error) },
            String(error?.message ?? "") === "要带 agentId" ? 400 : 500,
          );
        }
      });

      // 内测用的自动性格分析：活儿在 analyzePersonalityOnce 里（见上）。
      // 跟 /probe 一样，发布前剥掉。
      if (DEV_TOOLS) app.post("/analyze/personality", async (c) => {
        let body = {};
        try {
          body = await c.req.json();
        } catch {
          body = {};
        }
        try {
          const agentId = String(body?.agentId ?? "").trim();
          if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
          return c.json(startPersonalityAnalysis({ agentId, rounds: body?.rounds }));
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // __CHAHUAHUI_DEV_ONLY_END__
      // ── 茶话会本地角色：只存在应用自己的账本里 ──

      app.post("/local-partners", async (c) => {
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        try {
          const partner = store.createLocalPartner({ name: body?.name, description: body?.description });
          return c.json({ ok: true, partner });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 400);
        }
      });

      // ── 认识 ta：可暂停、可回头改的聊天式采访 ──

      app.get("/recognition/:agentId", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        const knowing = store.getKnowing(agentId);
        return c.json({
          ok: true,
          questions: RECOGNITION_QUESTIONS,
          recognition: recognitionForResume(knowing.recognition ?? emptyRecognition()),
        });
      });

      // 「重新认识」= 从头再做一遍：把之前答的清掉，从第一题重新开始。
      // 但“住过的痕”留着（everCompleted），不然清完她会被当成没入住的伙伴。
      app.post("/recognition/:agentId/restart", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        try {
          const knowing = store.getKnowing(agentId);
          const cleared = RECOGNITION_QUESTIONS.some((question) => knowing.recognition?.answers?.[question.id]);
          const recognition = {
            ...emptyRecognition(),
            everCompleted: knowing.recognition?.everCompleted === true || Boolean(knowing.recognition?.completedAt),
          };
          store.saveKnowing(agentId, { ...knowing, recognition });
          diagnostics({ event: "recognition.restart", agentId, cleared });
          return c.json({ ok: true, recognition });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/recognition/:agentId/answer", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        let body;
        try {
          body = await c.req.json();
        } catch {
          return c.json({ ok: false, error: "回答格式不对" }, 400);
        }
        try {
          const knowing = store.getKnowing(agentId);
          const answer = {
            selected: body?.selected,
            note: body?.note,
            text: body?.text,
            scenarios: body?.scenarios,
            origin: body?.origin,
          };
          const recognition = body?.draft
            ? applyRecognitionDraft(knowing.recognition, body?.questionId, answer)
            : applyRecognitionAnswer(knowing.recognition, body?.questionId, answer);
          store.saveKnowing(agentId, { ...knowing, recognition });
          return c.json({ ok: true, recognition });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/recognition/:agentId/suggestions", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        const question = questionById(body?.questionId);
        if (!question) return c.json({ ok: false, error: "问题不存在" }, 400);
        try {
          const knowing = store.getKnowing(agentId);
          const recognition = {
            ...(knowing.recognition ?? emptyRecognition()),
            answers: {
              ...(knowing.recognition?.answers ?? {}),
              ...(body?.draft && typeof body.draft === "object" ? { [question.id]: body.draft } : {}),
            },
          };
          const partners = await listPartners();
          const partner = partners.find((row) => row.id === agentId);
          const spec = recognitionSuggestionSpec({
            question,
            recognition,
            partnerName: partner?.name ?? agentId,
          });
          const raw = await askRecognition(spec.systemPrompt, spec.userText, 1200);
          const suggestions = sanitizeSuggestions(question, parseRecognitionSuggestions(raw));
          if (!suggestions.length) return c.json({ ok: false, error: "这次没想出合适的方向，再试一次嘛" }, 502);
          return c.json({ ok: true, suggestions });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // ── 「和小花聊聊」：在现在这一版画像上做小步修订 ──
      //
      // 另外三个入口都是推倒重来（重判两层、重捏调色盘、重答七题），这一条不一样：
      // 在现版上改。协商期间只动 review-session.json，点了「确认修改」才写 knowing，
      // 写之前先把旧版存进 history（后悔药），回退本身也存一条，所以退错了还能退回来。

      const personaReviewReady = (knowing) => (
        isPaletteDone(knowing?.palette)
        || hasPersonality(knowing?.personality)
        || isRecognitionComplete(knowing?.recognition)
      );

      const readReviewSession = (agentId) => normalizeSession(store.getReviewSession(agentId));

      const historyRows = (knowing) => listHistory(knowing).map((row) => ({
        at: row.at,
        reason: row.reason,
        summary: describeChange(row.snapshot, knowing),
      }));

      const partnerNameOf = async (agentId) => {
        try {
          const partners = await listPartners();
          return partners.find((row) => row.id === agentId)?.name ?? agentId;
        } catch {
          return agentId;
        }
      };

      /**
       * 设定文件用量盘点：给写卡的人看每份进来多少、超了砍掉多少。
       * 不调模型、不写档案、不进任何提示词，只读盘上那几个文件。
       */
      app.get("/persona-usage/:agentId", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        try {
          return c.json({ ok: true, usage: await readPersonaUsage(ctx, { agentsRoot, agentId }) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/persona-review/:agentId", (c) => {
        const agentId = c.req.param("agentId");
        const knowing = store.getKnowing(agentId);
        const session = readReviewSession(agentId);
        const mechanical = inspectPersona(knowing);
        return c.json({
          ok: true,
          ready: personaReviewReady(knowing),
          revision: knowing.revision,
          session,
          // 盘上还留着会话、但已经过期归一成 null：跟「从来没聊过」分开说
          expired: Boolean(store.getReviewSession(agentId) && !session),
          mechanical: { items: mechanical.items, counts: mechanical.counts, render: mechanical.render.note },
          history: historyRows(knowing),
          log: store.getReviewLog(agentId),
          maxSuggestions: MAX_SUGGESTIONS,
        });
      });

      /** 开场体检：一次模型调用，按标准把现版过一遍。不写档案。 */
      app.post("/persona-review/:agentId/start", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        try {
          const knowing = store.getKnowing(agentId);
          if (!personaReviewReady(knowing)) {
            return c.json({ ok: false, error: { message: "ta 的样子还没长出来，先聊一阵，或者走一遍认真认识 ta" } }, 409);
          }
          const partnerName = await partnerNameOf(agentId);
          const mechanical = inspectPersona(knowing);
          const spec = diagnosisSpec({
            partnerName,
            userName: USER_NAME,
            dossier: renderDossier(knowing, { userName: USER_NAME }),
            mechanical,
          });
          const raw = await askRecognition(spec.systemPrompt, spec.userText, 1600);
          const diagnosis = parseDiagnosis(raw);
          if (!diagnosis) return c.json({ ok: false, error: { message: "这次没看出什么，再试一次嘛" } }, 502);
          const session = touchSession(emptySession(agentId), {
            stage: "diagnosed",
            baseRevision: String(knowing.revision),
            diagnosis,
          });
          store.saveReviewSession(agentId, session);
          diagnostics({ event: "persona-review.start", agentId, keep: diagnosis.keep.length, grow: diagnosis.grow.length });
          return c.json({ ok: true, session, mechanical: { items: mechanical.items, counts: mechanical.counts, render: mechanical.render.note } });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 聊一轮。版本对不上就停下来，不让她在旧建议上白聊。 */
      app.post("/persona-review/:agentId/chat", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        const say = String(body?.text ?? "").trim().slice(0, 1200);
        try {
          const session = readReviewSession(agentId);
          if (!session) {
            return c.json({ ok: false, code: "session-gone", error: { message: "上次那次聊聊已经过期了，当时没有改动 ta" } }, 409);
          }
          const knowing = store.getKnowing(agentId);
          if (session.baseRevision && String(knowing.revision) !== session.baseRevision) {
            return c.json({ ok: false, code: "revision-changed", error: { message: "这段时间 ta 的画像已经有变化了，刚才那版建议按旧版本聊出来的" } }, 409);
          }
          const now = new Date().toISOString();
          const messages = say ? [...session.messages, { role: "user", text: say, at: now }] : session.messages;
          const partnerName = await partnerNameOf(agentId);
          const spec = chatSpec({
            partnerName,
            userName: USER_NAME,
            dossier: renderDossier(knowing, { userName: USER_NAME }),
            diagnosis: session.diagnosis,
            messages,
            suggestions: session.suggestions,
            applied: session.applied,
          });
          const raw = await askRecognition(spec.systemPrompt, spec.userText, 1200);
          const parsed = parseChatReply(raw);
          if (!parsed) return c.json({ ok: false, error: { message: "我刚才没接住，你再说一遍嘛" } }, 502);
          const next = touchSession(session, {
            stage: session.suggestions.length || parsed.suggestions.length ? "chatting" : session.stage,
            messages: parsed.reply ? [...messages, { role: "hua", text: parsed.reply, at: new Date().toISOString() }] : messages,
            suggestions: mergeSuggestions(session.suggestions, parsed.suggestions),
          });          store.saveReviewSession(agentId, next);
          return c.json({ ok: true, session: next });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 结束这次聊聊：待改内容一并丢掉，档案一个字没动。 */
      app.post("/persona-review/:agentId/drop", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        // 结束前先把这轮的真实账数读出来：前端不能再说那句写死的「ta 没有变动」，
        // 这轮到底换了没换、还剩几条没落，得让它自己知道。
        const session = readReviewSession(agentId);
        const tally = {
          changed: (session?.applied ?? []).length,
          dropped: (session?.dropped ?? []).length,
          pending: (session?.suggestions ?? []).length,
        };
        // 归档要在清会话之前跑：确认之后又聊的那几句也得留住，
        // 否则「最后确认」到「聊完了」之间的话照样跟着会话一起没了。
        // 已经归档过同样的内容就别再存一遍，免得回看时同两段话连着出现。
        if (session) {
          const archived = store.getReviewLog(agentId)[0]?.messages?.length ?? 0;
          const live = (session.messages ?? []).length;
          if (live > archived) {
            store.appendReviewLog(agentId, {
              change: tally.changed ? "这轮到此结束" : "这轮没改动 ta",
              applied: [],
              skipped: [],
              messages: session.messages ?? [],
            });
          }
        }
        store.clearReviewSession(agentId);
        return c.json({ ok: true, ...tally });
      });

      /** 确认修改：先存档，再写盘，最后把会话消费掉。 */
      app.post("/persona-review/:agentId/apply", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        try {
          const session = readReviewSession(agentId);
          const knowing = store.getKnowing(agentId);
          if (session?.baseRevision && String(knowing.revision) !== session.baseRevision) {
            return c.json({ ok: false, code: "revision-changed", error: { message: "ta 的画像已经变过了，这版建议不直接盖上去" } }, 409);
          }
          const list = (Array.isArray(body?.suggestions) && body.suggestions.length ? body.suggestions : session?.suggestions) ?? [];
          if (!list.length) return c.json({ ok: false, error: { message: "还没有要改的地方" } }, 400);
          const { knowing: after, applied, skipped } = applySuggestions(knowing, list);
          if (!applied.length) {
            return c.json({ ok: false, code: "nothing-applied", error: { message: "这些改动落不上，回去再聊一句吗" }, skipped }, 409);
          }
          const change = describeChange(knowing, after);
          const saved = store.saveKnowing(agentId, commitChange(knowing, after, { reason: `和小花聊聊：${change}` }));
          // 协商不结束：落上的那几条拿掉、没勾的留着、画像版本推进到刚落完的这一版，
          // 对话接着往下走。以前这里是销毁会话，一改就把整段会话连同剩下的建议一起没了。
          const next = advanceAfterApply(session ?? emptySession(agentId), { applied, skipped, change, revision: saved.revision });
          store.saveReviewSession(agentId, next);
          store.appendReviewLog(agentId, { change, applied, skipped, messages: next.messages });
          diagnostics({ event: "persona-review.apply", agentId, applied: applied.length, skipped: skipped.length, change, left: next.suggestions.length });
          return c.json({
            ok: true,
            applied,
            skipped,
            change,
            session: next,
            personality: saved.personality,
            history: historyRows(saved),
            revision: saved.revision,
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 回退：换回以前某一版。当前这版也会被留一条，所以还能再换回来。 */
      app.post("/persona-review/:agentId/revert", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        try {
          const knowing = store.getKnowing(agentId);
          const result = revertTo(knowing, String(body?.at ?? ""));
          if (!result.ok) return c.json({ ok: false, error: { message: result.reason } }, 404);
          const saved = store.saveKnowing(agentId, result.knowing);
          store.clearReviewSession(agentId);
          diagnostics({ event: "persona-review.revert", agentId, at: body?.at ?? null });
          return c.json({ ok: true, personality: saved.personality, history: historyRows(saved), revision: saved.revision });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // ── 「跟我聊着捏」：从一句轮廓聊出一份画像 ──
      //
      // 旁边几条的分工：自动分析是「她交材料、模型出成稿」，中间插不上手；
      // 「认识 ta」是七道固定的题，追问绕着题转。这一条是她在场、模型跟着她的构思问，
      // 一边问一边把她说的话翻成「什么情况 → 怎么做」，实时摆出来给她看。
      //
      // 纪律照 persona-review：协商期间只动 co-create-session.json，点「成型」才写 palette，
      // 写之前把旧版存进 history，退得回来。

      /** 读过期的会话当没读过：过期就明说失效，不假装还能接着聊。 */
      const readCoCreate = (agentId) => {
        const session = normalizeCoCreate(store.getCoCreateSession(agentId));
        if (!session.agentId || coCreateExpired(session)) return null;
        return session;
      };

      app.get("/co-create/:agentId", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        const raw = store.getCoCreateSession(agentId);
        const session = readCoCreate(agentId);
        return c.json({
          ok: true,
          session,
          progress: coCreateProgress(session?.draft ?? {}),
          // 盘上还留着、但已经过期：跟「从来没开过」分开说
          expired: Boolean(raw && !session),
        });
      });

      /** 开一场。已经有一场没结束的就接着那一场，不新开。 */
      app.post("/co-create/:agentId/open", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        try {
          const existing = readCoCreate(agentId);
          if (existing) {
            return c.json({ ok: true, resumed: true, session: existing, progress: coCreateProgress(existing.draft) });
          }
          const fresh = emptyCoCreate(agentId);
          store.saveCoCreateSession(agentId, fresh);
          diagnostics({ event: "co-create.open", agentId });
          return c.json({ ok: true, resumed: false, session: fresh, progress: coCreateProgress(fresh.draft) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /**
       * 说一句。回一句追问，同时把这一轮的草稿存下。
       *
       * 不带 text 就是「她还没开口」，让模型给开场。草稿解析不出来时不动手上的那份，
       * 不能因为一轮读失败就把已经聊出来的东西抹了。
       */
      app.post("/co-create/:agentId/say", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        let body = {};
        try { body = await c.req.json(); } catch { body = {}; }
        const say = String(body?.text ?? "").trim().slice(0, MAX_SAY);
        try {
          const session = readCoCreate(agentId);
          if (!session) {
            return c.json({ ok: false, code: "session-gone", error: { message: "上次那场已经过期了，ta 的画像一个字都没动，重新开一场就好" } }, 409);
          }
          const withSay = say ? withIntent(appendTurn(session, "user", say), say) : session;
          const partnerName = await partnerNameOf(agentId);
          const spec = coCreateTurnSpec({ partnerName, userName: USER_NAME, session: withSay });
          // 要交整份草稿，输出预算得宽；短额度会被思考模型吃光，正文空着回来
          const raw = await askRecognition(spec.systemPrompt, spec.userText, 2400);
          const turn = parseTurnReply(raw);
          const draft = turn.draft ? mergeDraft(withSay.draft, turn.draft) : withSay.draft;
          const next = applyTurn(appendTurn(withSay, "model", turn.reply), { draft, done: turn.done });
          store.saveCoCreateSession(agentId, next);
          diagnostics({ event: "co-create.say", agentId, unparsed: turn.unparsed, colors: draft.colors.length });
          return c.json({
            ok: true,
            session: next,
            progress: coCreateProgress(draft),
            unparsed: turn.unparsed,
          });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 成型：把这一份写进 ta 的画像。写之前先存旧版，退得回来。 */
      app.post("/co-create/:agentId/commit", async (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        try {
          const session = readCoCreate(agentId);
          if (!session) {
            return c.json({ ok: false, code: "session-gone", error: { message: "这场已经过期了，什么也没写进 ta 的画像" } }, 409);
          }
          const palette = normalizePalette({ ...session.draft, source: "reshaped" });
          if (!isPaletteDone(palette)) {
            return c.json({ ok: false, error: { message: "这个盘还是空的，至少得留一个色、一条行为，或者留一段自画像" } }, 400);
          }
          const knowing = store.getKnowing(agentId);
          const saved = store.saveKnowing(
            agentId,
            commitChange(knowing, { ...knowing, palette }, { reason: "跟我聊着捏：成型" }),
          );
          store.clearCoCreateSession(agentId);
          // 自动分析那份草稿跟这一份是同一个槽，定了稿就清掉，不然下次进去看着像没定过
          store.clearPaletteDraft(agentId);
          diagnostics({
            event: "co-create.commit",
            agentId,
            colors: palette.colors.length,
            rows: palette.derivatives.filter((row) => row.on).length,
          });
          return c.json({ ok: true, palette, revision: saved.revision, history: historyRows(saved) });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      /** 收摊：这一场扔掉，画像一个字没动。 */
      app.post("/co-create/:agentId/drop", (c) => {
        const agentId = String(c.req.param("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: { message: "要带伙伴编号" } }, 400);
        store.clearCoCreateSession(agentId);
        return c.json({ ok: true });
      });

      // ── 先聊个大概：待认识清单 / 出草稿 / 读草稿 / 定稿 ──

      // 哪些伙伴还没完成快速认识。界面拿它当门禁。
      app.get("/onboarding", async (c) => {
        try {
          const partners = await listPartners();
          const pending = partners
            .filter((row) => !isSettled(row.id))
            .map((row) => ({ id: row.id, name: row.name }));
          return c.json({ ok: true, pending, total: partners.length });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      // 出一份草稿（后台跑，几分钟）。已经有的就先不重跑，除非带 force。
      app.post("/onboarding/draft", async (c) => {
        let body = {};
        try {
          body = await c.req.json();
        } catch {
          body = {};
        }
        const agentId = String(body?.agentId ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        try {
          // peek：只看一眼草稿好没好，不起新的活。
          // （原来用 GET + query 给前端轮询，实测拿不到——query 那块不稳，改成 POST。
          //   顺带的好处：没必要为了看一眼就去碰 URL。）
          if (body?.peek) {
            return c.json({
              ok: true,
              draft: store.getPaletteDraft(agentId),
              progress: draftProgress.get(agentId) ?? null,
              steps: DRAFT_STEPS,
            });
          }
          const ready = store.getPaletteDraft(agentId);
          if (ready?.colors?.length && !body?.force) {
            return c.json({ ok: true, cached: true, draft: ready });
          }
          // 失败草稿只用于把上一次原因交给界面；新一轮开始前先清掉，避免闪旧错误。
          store.clearPaletteDraft(agentId);
          return c.json(startPaletteDraft({ agentId, refill: body?.refill }));
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/onboarding/draft", (c) => {
        const agentId = String(c.req.query?.("agentId") ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        return c.json({ ok: true, draft: store.getPaletteDraft(agentId) });
      });

      // 定稿：用户挑完的那份落盘，草稿清掉。
      app.post("/onboarding/save", async (c) => {
        let body = {};
        try {
          body = await c.req.json();
        } catch {
          body = {};
        }
        const agentId = String(body?.agentId ?? "").trim();
        if (!agentId) return c.json({ ok: false, error: "要带 agentId" }, 400);
        try {
          const palette = normalizePalette({
            colors: body?.colors,
            derivatives: body?.derivatives,
            portrait: body?.portrait,
            source: "reshaped",
          });
          if (!isPaletteDone(palette)) {
            return c.json({ ok: false, error: "这个盘还是空的，至少得留一个色、一条行为，或者留一段自画像" }, 400);
          }
          const knowing = store.getKnowing(agentId);
          store.saveKnowing(agentId, { ...knowing, palette });
          store.clearPaletteDraft(agentId);
          diagnostics({
            event: "onboarding.saved",
            agentId,
            colors: palette.colors.length,
            rows: palette.derivatives.filter((row) => row.on).length,
          });
          return c.json({ ok: true, palette });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.post("/presence", async (c) => {
        try {
          const body = await c.req.json().catch(() => ({}));
          const accepted = applyPresence(
            notifyState.panelLeases,
            notifyState.panelSequences,
            { token: body?.token, active: body?.active, seq: body?.seq },
          );
          notifyState.panelSeenAt = activePanelSeenAt(notifyState.panelLeases);
          if (accepted && body?.active === false) await maybeShowBanner();
          return c.json({ ok: true, accepted });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });

      app.get("/notify/state", (c) =>
        c.json({
          ok: true,
          activeSessionPath: notifyState.activeSessionPath,
          panelSeenAt: notifyState.panelSeenAt,
          banner: notifyState.banner
            ? { sessionPath: notifyState.banner.sessionPath, count: notifyState.banner.batch?.count ?? 0 }
            : null,
          batch: notifyState.batch,
          ackAt: store.getBannerAck(),
        }),
      );

      // ── 手机接入（只有桌面本机设置页能调） ──
      // 网关给手机开的那套 op 里没有这三条：密码只回给本机这一页，不进日志，
      // 也不跟着任何推给手机的数据包出去。
      app.get("/mobile/status", (c) => {
        if (!mobileAccess) return c.json({ ok: false, error: { message: "手机接入还没准备好" } }, 503);
        return c.json({ ok: true, ...mobileAccess.status() });
      });

      app.post("/mobile/config", async (c) => {
        if (!mobileAccess) return c.json({ ok: false, error: { message: "手机接入还没准备好" } }, 503);
        let body = null;
        try { body = await c.req.json(); } catch { body = null; }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return c.json({ ok: false, error: { message: "请求不对" } }, 400);
        }
        const result = await mobileAccess.setConfig(body);
        if (!result.ok) return c.json({ ok: false, error: { message: result.error } }, 400);
        return c.json({ ok: true, ...result, notice: result.notice ?? "" });
      });

      app.post("/mobile/password", async (c) => {
        if (!mobileAccess) return c.json({ ok: false, error: { message: "手机接入还没准备好" } }, 503);
        let body = null;
        try { body = await c.req.json(); } catch { body = null; }
        const action = String(body?.action ?? "show").trim() || "show";
        const result = await mobileAccess.password(action);
        if (!result.ok) return c.json({ ok: false, error: { message: result.error } }, 400);
        return c.json({ ok: true, ...result });
      });

      // __CHAHUAHUI_DEV_ONLY__
      // 内测用的手动触发：模拟一位伙伴来找她，只看提醒链路通不通，不写聊天记录。
      // 发布前连同 /probe 一起剥掉。
      if (DEV_TOOLS) app.post("/notify/test", async (c) => {
        try {
          const partners = await listPartners();
          const who = partners[0] ?? { id: "test", name: "测试伙伴" };
          await announceArrival(who.id, who.name);
          return c.json({ ok: true, activeSessionPath: notifyState.activeSessionPath });
        } catch (error) {
          return c.json({ ok: false, error: describeError(error) }, 500);
        }
      });
    // __CHAHUAHUI_DEV_ONLY_END__
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 路由注册失败: ${error?.message || error}`);
  }

  // __CHAHUAHUI_DEV_ONLY__
  try {
    if (DEV_TOOLS && videoDiagnosisHooks) videoDiagnosisHooks.registerVideoDiagnosis(ctx, { store, understanding: videoUnderstanding, createReadVideoTool });
    if (DEV_TOOLS && localDevHooks) localDevHooks.mount({
      store, ctx, diagnostics, turns, pendingReplies, deliveringReplies,
      autonomousLanes, voiceGenerations, queueMemoryJob, voiceFile, threadRebuild,
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 本地维护工具注册失败: ${error?.message || error}`);
  }
  // __CHAHUAHUI_DEV_ONLY_END__

  // __CHAHUAHUI_DEV_ONLY__
  // 内测：真机验一次「伙伴自己发起搜索」这条链路。
  // 问的是：宿主到底会不会把 tool-call 事件发出来、provider 认不认工具声明。
  // 工具结果用假的，不打真实搜索：这一条只验机制，省额度也不碰外网。
  try {
    if (DEV_TOOLS) ctx.tools.register({
      name: "chahuahui_tool_probe",
      description:
        "内测：拿真机模型跑一次带搜索工具的对话，看宿主会不会把 tool-call 事件发出来。"
        + "工具结果是假的，不打真实搜索，只验机制。不写聊天记录、不动账本。",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "哪位伙伴（茶话会里的 agentId，如 hanako）" },
          text: { type: "string", description: "给伙伴的那句话（默认：你去查查最近有什么科技新闻）" },
          real: { type: "string", description: "传 1 就用真实搜索（真打网络、真花额度），不传就用假材料" },
        },
      },
      execute: async (input) => {
        const partners = await listPartners();
        const target = partners.find((row) => row.id === input?.agentId) ?? partners[0];
        if (!target) return { content: [{ type: "text", text: "没有可用伙伴" }] };
        // 模型调用慢（工具回合要两轮），但不能放到后台去跑：宿主给模型调用发的是
        // 「本次 App 调用」的一次性凭据，调用一返回凭据就作废（APP_CALL_TOKEN_INVALID）。
        // 所以在这里同步跑完、结果先落盘；调用方那 30 秒 RPC 上限可能先到，但文件会写出来。
        const stamp = Date.now().toString(36);
        const file = `probe-tool-${stamp}.json`;
        const outPath = path.join(ctx.dataDir, "v2", file);
        const seen = [];
        const raw = [];
        try {
          const catalog = await ctx.models.list();
          const choice = resolveModelChoice(catalog, {
            partnerRef: store.getPartnerSettings(target.id).model,
            globalRef: store.getGlobalSettings().model,
            agentRef: await agentDefaultModel(target.id),
          });
          const generated = await generateReply(ctx, {
            systemPrompt: "你是这位伙伴本人，正在跟对方聊天。你有一个搜索工具 web_search。",
            messages: [{ role: "user", content: String(input?.text ?? "你去查查最近有什么科技新闻") }],
            diagnostics: (row) => { seen.push(row); diagnostics(row); },
            onRaw: (body) => { raw.push(String(body ?? "").slice(-1500)); },
            maxTokens: 900,
            modelRef: choice ? { provider: choice.provider, model: choice.model } : null,
            catalog,
            usageTag: { agentId: target?.id ?? null, kind: "probe" },
            tools: [SEARCH_TOOL],
            executeTool: input?.real
              ? createWebSearchTool({ agentId: target.id, partnerName: target.name })
              : async (call) => {
                diagnostics({ event: "probe.tool.called", name: call.name, args: call.arguments });
                return { isError: false, text: "【搜索结果（标题与摘要，不是网页正文）】· 假的一条结果：某厂商今天发了条新消息。" };
              },
          });
          fs.writeFileSync(outPath, JSON.stringify({
            ok: true,
            agentId: target.id,
            model: choice ? { provider: choice.provider, model: choice.model, source: choice.source } : null,
            via: generated.via,
            toolCalls: generated.toolCalls ?? [],
            text: String(generated.text ?? ""),
            events: seen,
            raw,
          }, null, 2), "utf8");
          return { content: [{ type: "text", text: `探针跑完，结果在：${outPath}` }] };
        } catch (error) {
          try {
            fs.writeFileSync(outPath, JSON.stringify({ ok: false, error: describeError(error), events: seen }, null, 2), "utf8");
          } catch { /* 写不出去就算了 */ }
          return { content: [{ type: "text", text: `探针失败，结果在：${outPath}` }] };
        }
      },
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 工具探针注册失败: ${error?.message || error}`);
  }
  // __CHAHUAHUI_DEV_ONLY_END__

  // __CHAHUAHUI_DEV_ONLY__
  try {
    if (DEV_TOOLS) ctx.tools.register({
      name: "chahuahui_ping",
      description: "茶话会存活检查。",
      parameters: { type: "object", properties: {} },
      execute: () => ({
        content: [{ type: "text", text: `茶话会 v${version} 活着。` }],
      }),
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 工具注册失败: ${error?.message || error}`);
  }

  // 内测用的手动触发：不想等主动巡检随机到点的时候，直接冒一次看看链路通不通。
  // 不写聊天记录，只跑提醒那条路。发布前连同 /probe、/notify/test 一起剥掉。
  try {
    if (DEV_TOOLS) ctx.tools.register({
      name: "chahuahui_remind_now",
      description: "立刻模拟一位伙伴主动来找，用来验收茶话会的提醒横幅（内测用）。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const partners = await listPartners();
        const who = partners[0] ?? { id: "test", name: "测试伙伴" };
        await announceArrival(who.id, who.name);
        const where = notifyState.activeSessionPath ?? "（还没认出活跃窗口——先去某个会话里说一句话再试）";
        return {
          content: [{ type: "text", text: `提醒已触发。活跃窗口：${where}` }],
        };
      },
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 提醒测试工具注册失败: ${error?.message || error}`);
  }

  // 心情观察（2026-12-07 晚）：把日盘和安慰流水摆成一页。
  // 为什么要它：安慰到底有没用、哪类话反复说会变薄、牌子挂了多久，
  // 这些得跨几天才看得出来，单看今天那一行不够。
  // 只读：不结算、不写账、不调模型。新窗口里一样能调来看。
  try {
    if (DEV_TOOLS) ctx.tools.register({
      name: "chahuahui_mood_probe",
      description:
        "只读查看茶话会的「心情账 + 心情流水 + 安慰流水」：今天什么心情、每天早上的心情底子、"
        + "今天记了几笔安慰、哪几种话说了几遍、过去几天的走势、牌子挂了多久。不调模型、不写聊天、不动账本。",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "哪位伙伴（如 hanako）；不传就所有伙伴各列一段" },
          days: { type: "number", description: "回看多少天的流水，默认 14，最多 120" },
        },
      },
      execute: async (input) => {
        const partners = await listPartners();
        const want = String(input?.agentId ?? "").trim();
        const ids = want ? [want] : partners.map((row) => row.id);
        const days = Math.max(1, Math.min(120, Number(input?.days) || 14));
        const rows = readMoodLog(ctx.dataDir, { days });
        const { text } = buildMoodProbe({
          partners,
          ids,
          rows,
          readMood: (id) => store.getPartnerMood(id),
          readSettings: (id) => store.getPartnerSettings(id),
          now: new Date(),
        });
        const file = path.join(ctx.dataDir, "v2", "mood-log.jsonl");
        return {
          content: [{
            type: "text",
            text: `${text}\n\n明细文件：${file}`,
          }],
        };
      },
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 心情探针注册失败: ${error?.message || error}`);
  }

  // 内测用的体感测试台：把账本摆到几个档位上，用真实提示词和真机模型各回几次。
  // 模型调用很慢，所以这里立刻返回、活儿丢到后台，结果写到 dataDir 下的 taste-<时刻>.json。
  // 只读：不写聊天记录、不动账本。发布前连同 /probe、/notify/test 一起剥掉。
  try {
    if (DEV_TOOLS) ctx.tools.register({
      name: "chahuahui_taste_probe",
      description:
        "内测：把茶话会的关系账本摆到指定档位，用真实提示词和真机模型各回几次，"
        + "看伙伴的说话风格随关系怎么变。只读，不改聊天记录、不动账本、不落库。"
        + "结果以 JSON 写在返回的路径里，跑完再读那个文件。",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "哪位伙伴（茶话会里的 agentId，如 hanako）" },
          probes: {
            type: "array",
            items: { type: "string" },
            description: "探针：模拟她说的几句，最多 6 句",
          },
          ruleProfile: { type: "string", enum: ["legacy", "compact-v1"], description: "显式指定要验证的普通回复规则档位；默认legacy，结果记录真实档位" },
          history: { type: "array", maxItems: 24, description: "仅用于本次验证的固定前文，不读写真实聊天；每条role/text", items: { type: "object", properties: { role: { type: "string", enum: ["user", "assistant"] }, text: { type: "string", minLength: 1, maxLength: 4000 } }, required: ["role", "text"], additionalProperties: false } },
          repeats: { type: "number", description: "每个档位每句探针回几次（1~5），默认 1" },
          levels: {
            type: "array",
            description:
              "档位表，每项 { name, turns, activeDays, score, seedTurns?, seedDays?, disclosure? }；"
              + "disclosure 给了就直接用这个披露系数（不按账本反推）",
            items: { type: "object" },
          },
          blocks: {
            type: "object",
            description: "要额外拼进提示词的块：{ time, sticker, daybook, wake }，默认全关",
          },
          personality: { type: "object", description: "临时覆盖性格（只对这次生效，不落盘）" },
          hobbies: { type: "array", description: "临时覆盖爱好（只对这次生效，不落盘）", items: { type: "object" } },
        },
        required: ["agentId"],
      },
      execute: async (args) => {
        const agentId = String(args?.agentId ?? "").trim();
        if (!agentId) return { content: [{ type: "text", text: "要带 agentId" }] };
        const file = startTasteProbe(args);
        return {
          content: [{
            type: "text",
            text: `体感测试已在后台跑（模型调用慢，要等一会儿）。结果会写到：\n${file}`,
          }],
        };
      },
    });
  } catch (error) {
    ctx.logger.error(`[${name}] 体感测试工具注册失败: ${error?.message || error}`);
  }

  // __CHAHUAHUI_DEV_ONLY_END__
  // 提醒那层要听两件事：她换窗口了（横幅跟着走）、她把横幅关了（这批翻篇）。
  // 订阅只是登记，不是受权限保护的调用，所以放在装载期是安全的。
  try {
    ctx.bus.subscribe(
      (event, sessionPath) => {
        const type = String(event?.type ?? "");
        if (type === "turn_start") {
          // 电脑那边开工了：这条与下面的 message_end 配对，就是“此刻手上有没有活”。
          workBusy = noteWorkBusyStart(workBusy, { sessionPath, at: Date.now() });
          if (sessionPath) {
            const changed = notifyState.activeSessionPath !== sessionPath;
            notifyState.activeSessionPath = sessionPath;
            if (changed || notifyState.batch) {
              diagnostics({ event: "notify.window", sessionPath, changed });
              void followActiveWindow();
            }
          }
          return;
        }
        if (type === "message_end") {
          // 先记收尾，再管 workfeed：工作联动关着也不代表“忙”这个状态可以不解除。
          workBusy = noteWorkBusyEnd(workBusy, { sessionPath, at: Date.now() });
          // 联动关了就一条都不收（她说不想让伙伴知道电脑那边的事，那就真的不知道）
          if (!workfeedOn()) return;
          const entry = normalizeWorkEvent(event, sessionPath);
          if (entry) {
            const feed = store.appendWorkEvent(entry);
            diagnostics({ event: "workfeed.event", agentId: entry.agentId, role: entry.role, lifeDay: entry.lifeDay, chars: entry.text.length, total: feed.events.length });
          } else {
            diagnostics({ event: "workfeed.skipped", reason: event?.isolated != null && event.isolated !== false ? "isolated" : "unusable-or-unverified" });
          }
          return;
        }
        if (type === `plugin-v2:${name}:banner`) handleBannerBusEvent(event, sessionPath);
      },
      { types: ["turn_start", "message_end", `plugin-v2:${name}:banner`] },
    );
  } catch (error) {
    diagnostics({ event: "notify.subscribe.failed", error: describeError(error) });
  }

  ctx.logger.info(`[${name}] v${version} 已装载：好友列表与聊天窗口就位。`);

  // 主动那层的巡检。挂在这里是故意的：它只是个定时器，真正的活儿在回调里，
  // 装载期一个受权限保护的接口都不碰。
  const PROACTIVE_TICK_MS = 5 * 60 * 1000;
  // 三层巡检串着跑，不并行：并行时投喂可能先落盘，紧接着主动联系又发一条，
  // 同一分钟里两个动作叠着出站。串起来后，投喂那轮看到的是主动那轮更新完的账。
  const timer = setInterval(() => {
    archiveIdleCalls?.();
    void recoverPendingReplies();
    void runProactiveTick()
      .then(() => runAwaitingTick())
      .then(() => runFeedTick())
      .then(() => runFeedBackTick())
      // 一起听时 ta 自己掂量要不要先走（2026-12-15）：真不想听了就自己散场。
      .then(() => runTogetherLeaveTick())
      // 她放歌时 ta 路过搭一句（2026-12-04）：摆在最后，前面那几件先说话。
      .then(() => runMusicDropbyTick())
      // 歌单自己长（2026-12-04）：到点了才跑一次，一次只伺候一个伙伴，也摆最后。
      .then(() => runMusicGrowTick())
      // ta 自己想起来邀她听歌（2026-12-04）：不看她听不听，看 ta 自己想不想。
      .then(() => runTogetherInviteTick())
      // ta 想打个电话过来（2026-12-13）：最重的一件，摆最后。
      .then(() => runCallInviteTick())
      .catch((error) =>
        ctx.logger.error(`[${name}] 巡检出错: ${error?.message || error}`),
      );
  }, PROACTIVE_TICK_MS);
  timer.unref?.();
  // 重启后先恢复未完成的回复；主动巡检仍然故意晚一点，避免刚装载就一群人扑上来
  const recover = setTimeout(() => {
    void recoverPendingReplies();
  }, 1000);
  recover.unref?.();
  // 起来一会儿后再看第一眼（不是立刻）
  const kick = setTimeout(() => {
    void ensureLegacyFactsMigration().catch(() => {}).finally(() => {
      void runProactiveTick()
        .then(() => runAwaitingTick())
        .then(() => runFeedTick())
        .then(() => runFeedBackTick())
        .catch(() => {});
    });
  }, 90 * 1000);
  kick.unref?.();

  // ─────────────── 手机网关 ───────────────
  // Hana 的应用子进程被 Node 权限模型禁止监听端口，手机要连进来，
  // 只能另起一个不受那层限制的进程。它守着局域网端口，业务仍在这里做。
  // 配置、密码、启停、变更探测都在 lib/mobile-access.js；这一段只负责接线：
  // 手机要的那几件事一律转回茶话会自己的路由，不另造一套业务。
  {
    const appRoot = path.dirname(fileURLToPath(import.meta.url));
    const mobilePagePath = path.join(appRoot, "ui", "mobile.html");
    const mobileAssetsDir = path.join(appRoot, "ui", "assets");
    const assetMime = (name) => {
      const ext = path.extname(String(name || "")).toLowerCase();
      return ({ ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" })[ext] || "application/octet-stream";
    };
    /**
     * 页里引用资源的固定 build 戳。
     *
     * 页面本身是 no-store，但手机浏览器、系统 WebView 和中间的代理都可能拿着旧脚本不放；
     * 引用串跟着这一次安装的文件走，升级后自然换一个，不用她去手动清缓存。
     * 每次进程里只算一次：文件在运行期不会变。
     */
    let mobileAssetBuild = "";
    const mobileBuildStamp = () => {
      if (mobileAssetBuild) return mobileAssetBuild;
      const stamp = [mobilePagePath, path.join(mobileAssetsDir, "mobile-client.js")]
        .map((file) => {
          try { return Math.floor(fs.statSync(file).mtimeMs).toString(36); } catch { return "0"; }
        })
        .join(".");
      mobileAssetBuild = `${version}-${stamp}`;
      return mobileAssetBuild;
    };
    // 只改「页里引用资源的那几处」，顺带跳过已经带过 query 的，重复装配不会叠两层。
    const stampMobileHtml = (html) => {
      const build = mobileBuildStamp();
      return String(html ?? "").replace(
        /(["'(])(\/?assets\/[A-Za-z0-9._-]+\.(?:js|css))(?:\?[^"')]*)?(["')])/gu,
        (whole, before, url, after) => `${before}${url}?v=${build}${after}`,
      );
    };

    // 手机首次只给最近 50 条；她往上翻时手机会要「已加载条数 + 50」把整个窗重新拉一遍
    // （只 merge 老前缀会把已删消息的原文留在屏幕上）。上限跟桌面 /thread 一致是 2000，
    // 多要也只给 2000；日常首屏依旧 50，不因为这里放宽就变重。
    const MOBILE_PAGE_DEFAULT = 50;
    const MOBILE_PAGE_MAX = 2000;
    const mobilePageLimit = (value) => {
      if (value === undefined || value === null || String(value).trim() === "") return MOBILE_PAGE_DEFAULT;
      const limit = Number(value);
      if (!Number.isInteger(limit) || limit <= 0) throw new Error("页码不对");
      return Math.min(limit, MOBILE_PAGE_MAX);
    };
    const mobilePageBefore = (value) => {
      if (value === undefined || value === null || String(value).trim() === "") return 0;
      const before = Number(value);
      if (!Number.isInteger(before) || before <= 0) throw new Error("翻页的游标不对");
      return before;
    };

    // 把请求转给茶话会自己的路由：手机走的是同一套业务逻辑，
    // 打盹、排队、撤回、真实感那一堆全都不用重写。
    const viaRoutes = async (pathname, init) => {
      if (!mobileRoutes) throw new Error("routes_not_ready");
      const response = await mobileRoutes.request(pathname, init);
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!data) throw new Error(`route_empty:${response.status}`);
      if (!data.ok) throw new Error(data?.error?.message || `route_failed:${response.status}`);
      return data;
    };
    // 二进制（图、语音）：同样是转给现有路由，只把字节和类型带回来。
    const viaBinary = async (pathname, fallbackType = "application/octet-stream") => {
      if (!mobileRoutes) throw new Error("routes_not_ready");
      const response = await mobileRoutes.request(pathname);
      if (response.ok === false) throw new Error(`route_failed:${response.status}`);
      const buf = Buffer.from(await response.arrayBuffer());
      if (!buf.length) throw new Error("empty");
      const type = response.headers?.get?.("content-type") || fallbackType;
      return { buf, type };
    };

    // 只把手机真的要用的字段送出去：账本里那些只在桌面有用、或者本来就该留在本机的
    // （投喂、识图备注、离线告警、已读候选判定）不跟着整包出去。
    // clientMessageId 必须带上：网络超时但它其实已经落库了的时候，手机要靠这张票
    // 把自己那条「发送中/失败」的乐观消息认回来，不然就是两条一模一样的话。
    const mobileRecalledText = (role, partnerName = "") => {
      if (role === "user") return "你撤回了一条消息";
      const name = String(partnerName ?? "").trim();
      return name ? `${name}撤回了一条消息` : "对方撤回了一条消息";
    };

    // 投喂状态的对外投影：items 只留 emoji/数量/时间，她递的那份多带一个 liked 标记——
    // 回话时顺手贴的在回复之后，手机要靠它跟“回复前就递的看到”分开显示；reason 和机器判据一律不带出去。
    // 空的时候就回 null——手机按「有没有这一行」判断，不需要一个空壳占位。
    const mobileFeedSnapshot = (value, { keepKind = false } = {}) => {
      const items = keepKind
        ? normalizePartnerFeed(value).items.map(({ emoji, count, at, kind }) => ({
          emoji,
          count,
          ...(at ? { at } : {}),
          ...(kind ? { kind } : {}),
        }))
        : normalizeFeed(value).items;
      return items.length ? { items } : null;
    };
    // 回复挂在哪句上：只给字符串或 null。手机靠它把那句之后的投喂截止到
    // 「真正回她的那一条」，后续别的 assistant（主动消息、别的回复）不参与。
    const mobileRepliedTo = (value) => {
      const id = typeof value === "string" ? value.trim() : "";
      return id || null;
    };
    // 探测用：只比内容，不比对象引用。撤回的行在投影里本来就被清空了，这里也一律算空。
    const mobileFeedDigest = (value, recalled) => {
      if (recalled) return "";
      const feed = mobileFeedSnapshot(value);
      return feed ? feed.items.map((row) => `${row.emoji}:${row.count}:${row.at ?? ""}`).join("\u0001") : "";
    };

    /** 每个手机 op 的第一道门：伙伴 id 必须是这一种形状。 */
    const mobilePartner = (payload) => {
      const agentId = String(payload?.agentId ?? "").trim();
      if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
      return agentId;
    };

    /**
     * 手机上那点「一起听」的投影（2026-12-14 晚）：只给这一位、只给还在场的状态。
     * 手机没有播放器，能看见状态、能答应 / 拒绝 / 退出；她本来在放歌那种（asked）
     * 她点头才算成，队列与播放都不动。
     */
    const mobileTogetherView = (agentId) => {
      let current = null;
      try { current = expireStaleTogether(); } catch { return null; }
      const together = current?.together ?? null;
      if (!together || together.agentId !== agentId) return null;
      if (!["invited", "asked", "joined"].includes(together.state)) return null;
      const id = String(together.trackId ?? "");
      let title = "";
      try {
        if (together.state === "invited" && together.by === "partner") {
          for (const list of (musicLists.of(agentId) || [])) {
            const hit = (list?.tracks ?? []).find((one) => String(one?.id) === id);
            if (hit) { title = String(hit.title ?? ""); break; }
          }
        } else {
          const queue = musicQueue.get();
          const hit = (queue?.tracks ?? []).find((one) => String(one?.id) === id)
            || (String(queue?.current?.id ?? "") === id ? queue.current : null);
          title = String(hit?.title ?? "");
        }
      } catch { /* 取不到歌名就空着 */ }
      return {
        agentId: together.agentId,
        state: together.state,
        by: together.by === "partner" ? "partner" : "user",
        inviteId: String(together.inviteId || together.since || ""),
        expiresAt: together.state === 'joined' ? null : Date.parse(together.since) + INVITE_TTL_MS,
        trackId: id,
        title: mobileSafeText(title),
        reply: mobileSafeText(together.reply ?? ""),
        fromAsk: together.fromAsk === true,
      };
    };
    /** 消息/收藏这类 id：只收字汇表里的那些字，不让奇怪的东西进 URL。 */
    const mobileId = (payload, field, label) => {
      const value = String(payload?.[field] ?? "").trim();
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(value)) throw new Error(`${label}不对`);
      return value;
    };
    /** 待办的 key 是 `todo:<id>` 这种形状，比普通 id 多一个冒号。 */
    const mobileTodoKey = (payload) => {
      const key = String(payload?.key ?? "").trim();
      if (!/^[A-Za-z0-9_:-]{1,120}$/.test(key)) throw new Error("待办编号不对");
      return key;
    };
    /** 伙伴自己发的那条且没撤回：改稿/重生成/删除/投喂/收藏都只肯碰它。 */
    const mobileAssistantTarget = (agentId, messageId) => {
      const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
      if (!message || message.role !== "assistant" || message.recalled) throw new Error("只能用在伙伴还在的消息上");
      return message;
    };
    // 还没走完认识流程的伙伴：手机只能看历史，不能替她开口/拇/重生成。
    // 判定跟桌面那道门禁同一把尺（isSettled）；认识流程本身不在手机上做。
    const mobileRequireSettled = (agentId) => {
      if (isSettled(agentId)) return true;
      throw new Error("请先在茶话会本体完成认识");
    };
    /** 回合里的气泡是 {text, gapMs}：手机只要这两样，别把整包对象搬过去。 */
    const mobileTurnItems = (rows) => (Array.isArray(rows) ? rows : [])
      .slice(0, 200)
      .map((row) => ({
        text: String(row?.text ?? "").slice(0, 4000),
        gapMs: typeof row?.gapMs === "number" && Number.isFinite(row.gapMs) ? Math.max(0, Math.floor(row.gapMs)) : null,
      }))
      .filter((row) => row.text);
    /** 改过稿的回复：旧 bubbles 已经不是屏上那句了，照当前这条重建。 */
    const mobileItemsFromMessage = (message) => {
      const bubbles = Array.isArray(message?.bubbles) ? message.bubbles.filter((row) => typeof row === "string") : [];
      const pieces = bubbles.length ? bubbles : [typeof message?.text === "string" ? message.text : ""];
      return pieces.map((text) => ({ text: String(text).slice(0, 4000), gapMs: null })).filter((row) => row.text);
    };
    /** 错误/路径不上手机：把可能的绝对路径换成省略号，只留能读的一小段。 */
    const mobileSafeText = (value) => String(value ?? "")
      // Windows 盘符路径：单反斜线、转义过的双反斜线、正斜线三种写法都算
      .replace(/[A-Za-z]:(?:\\{1,2}|\/)[^\s"'<>|*?]+/gu, "…")
      // UNC 共享路径 \\server\share\…
      .replace(/\\\\[^\s"'<>|*?]+/gu, "…")
      // POSIX 绝对路径：至少两段目录，别把 and/or、10/30 这种普通写法抹掉
      .replace(/\/(?:[\w.-]+\/)+[\w.-]*/gu, "…")
      .slice(0, 200);

    const mobileMessage = (message) => {
      const role = message?.role === "user" ? "user" : "assistant";
      const base = {
        id: String(message?.id ?? ""),
        seq: Number(message?.seq ?? 0),
        role,
        at: message?.at ?? message?.createdAt ?? null,
      };
      // 撤回的行只留「撤回了」这件事：原文、语音转写、附件名、引用都不往外带。
      // 桌面 GET /thread 只换了 text/bubbles，其余原字段还挂在账本那一行上，照抄就会漏。
      // 软撤回也一并保守处理；桌面那边自己怎么显示不在这一层动。
      if (message?.recalled) {
        return {
          ...base,
          kind: "recalled",
          recalled: true,
          recallMode: message?.recallMode ?? null,
          text: mobileRecalledText(role),
          bubbles: null,
          quote: null,
          attachment: null,
          voice: null,
          // 撤回的消息上不该还挂着小东西：账本里可能还留着，投影一律清掉
          feed: null,
          partnerFeed: null,
          repliedTo: null,
          canRecall: false,
        };
      }
      const attachment = message?.attachment?.id
        ? {
          id: String(message.attachment.id),
          name: String(message.attachment.name ?? ""),
          mimeType: String(message.attachment.mimeType ?? ""),
          size: typeof message.attachment.size === "number" ? message.attachment.size : null,
        }
        : null;
      const quote = message?.quote?.messageId
        ? { messageId: String(message.quote.messageId), text: String(message.quote.text ?? "").slice(0, 4000) }
        : null;
      return {
        ...base,
        kind: message?.kind ?? null,
        actionId: message?.actionId ?? null,
        // 她发的那条自己的票：手机靠它去重（同一条重试不变成两条）
        clientMessageId: typeof message?.clientMessageId === "string" ? message.clientMessageId : null,
        bubbles: Array.isArray(message?.bubbles) ? message.bubbles : null,
        text: typeof message?.text === "string" ? message.text : "",
        quote,
        attachment,
        // 街景自拍那张图的来路：素材来自哪里、什么许可、谁拍的。
        streetView: message?.streetView?.license
          ? {
            city: String(message.streetView.city ?? ""),
            license: String(message.streetView.license ?? ""),
            author: String(message.streetView.author ?? ""),
          }
          : null,
        cityIllustration: message?.cityIllustration?.url
          ? {
            city: String(message.cityIllustration.city ?? ""),
            title: String(message.cityIllustration.title ?? ""),
            url: String(message.cityIllustration.url ?? ""),
            label: "城市插画",
          }
          : null,
        recalled: false,
        recallMode: message?.recallMode ?? null,
        readAt: message?.readAt ?? null,
        // 她回的是哪一句（旧记录可能没这个字段，统一给 null）
        repliedTo: mobileRepliedTo(message?.repliedTo),
        // 能不能撤回：只对她自己发的那句、且本体那条门禁说了行才行
        canRecall: role === "user" && message?.recall?.ok === true,
        // 投喂只给「喂了什么、几次、什么时候」：桌面那条业务自己的结构留在本机
        feed: mobileFeedSnapshot(message?.feed),
        partnerFeed: mobileFeedSnapshot(message?.partnerFeed, { keepKind: true }),
        // 语音胶囊：只说“录好了没、多长、转写是什么”，音频本体走 /voice 那条路。
        voice: message?.voice
          ? {
            status: message.voice.status ?? null,
            durationMs: typeof message.voice.durationMs === "number" ? message.voice.durationMs : null,
            text: typeof message.voice.text === "string" ? message.voice.text : "",
            playedAt: message.voice.playedAt ?? null,
          }
          : null,
      };
    };

    /**
     * 探测用的快照：只算当前伙伴必要的那点东西。
     *
     * 改稿、撤回、语音从「在说」变「能听」、图片被删、设置换了，这些都不换消息 id，
     * 所以不能只比末条 id。这里把「会影响手机那一屏」的字段收拢成一份 JSON，
     * 交给 mobile-access 去哈希。
     *
     * 文字用「长度 + 滚哈希」而不是把全文搬过来：同一毫秒内连改两次时 updatedAt 会一样，
     * 光靠时间戳不算数，得真看内容。40 条 × 每三秒一次，搬全文太傻，哈希就够。
     */
    const visibleTextDigest = (text) => {
      const value = typeof text === "string" ? text : "";
      let hash = 2166136261;
      for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
      }
      return `${value.length}:${(hash >>> 0).toString(36)}`;
    };

    const mobileThreadFingerprint = (agentId) => {
      let thread = null;
      try {
        // 每 3 秒给手机探一次变更，只看不改：只读视图就够，别每轮深拷贝整本账。
        thread = store.peekThread(agentId);
      } catch {
        return null;
      }
      const messages = Array.isArray(thread?.messages) ? thread.messages : [];
      const globalSettings = store.getGlobalSettings();
      let partnerSettings = {};
      try {
        partnerSettings = store.getPartnerSettings(agentId) ?? {};
      } catch { /* 读不到就当没改过 */ }
      // 直接读那本书，不调 partnerSkinFor：那个会顺手写盘，探测不该每三秒去落一次。
      let skinBook = null;
      try {
        skinBook = store.getPartnerSkinBook(agentId);
      } catch { /* 没定过就按没定算 */ }
      return {
        thread: {
          updatedAt: String(thread?.updatedAt ?? ""),
          nextSeq: Number(thread?.nextSeq ?? 0),
          total: messages.length,
          readThroughId: thread?.readThroughId ?? null,
          readThroughAt: thread?.readThroughAt ?? null,
          hidden: store.isPartnerHidden(agentId),
          tail: messages.slice(-40).map((message) => ({
            id: String(message?.id ?? ""),
            seq: Number(message?.seq ?? 0),
            kind: message?.kind ?? null,
            actionId: message?.actionId ?? null,
            recalled: Boolean(message?.recalled),
            recallMode: message?.recallMode ?? null,
            at: String(message?.at ?? ""),
            readAt: String(message?.readAt ?? ""),
            // 回复挂在哪句上也要进指纹：手机靠它定投喂的截断点，换了就换一屏
            repliedTo: mobileRepliedTo(message?.repliedTo) ?? "",
            // 投喂/被投喂也要进指纹：喂一口不换消息 id，只变这两个字段
            feed: mobileFeedDigest(message?.feed, message?.recalled),
            partnerFeed: mobileFeedDigest(message?.partnerFeed, message?.recalled),
            text: visibleTextDigest(message?.text),
            bubbles: Array.isArray(message?.bubbles) ? message.bubbles.join("\u0001") : "",
            quote: message?.quote?.messageId
              ? `${String(message.quote.messageId)}:${visibleTextDigest(message.quote.text)}`
              : "",
            attachment: String(message?.attachment?.id ?? ""),
            voice: message?.voice
              ? [
                message.voice.status ?? "",
                message.voice.playedAt ?? "",
                message.voice.durationMs ?? "",
                visibleTextDigest(message.voice.text),
              ].join("/")
              : "",
          })),
        },
        skin: {
          meSkin: globalSettings.bubbleSkin ?? null,
          showAvatars: Boolean(globalSettings.messageAvatars),
          taSkin: skinBook ? `${skinBook.dayKey ?? ""}:${skinBook.skin ?? ""}` : null,
          background: partnerSettings.background ?? null,
          // 名字旁边那枚徽章也是一屏：她换了自定义、作息把 ta 带进睡眠，手机都该知道。
          badge: mobileBadge(partnerBadgeFor(agentId, { thread, settings: partnerSettings }).badge),
        },
      };
    };

    // 同一张票（agentId + clientMessageId）的在途去重：只在真在途时存在，finally 就删。
    const inflightTurns = new Map();

    /** 真正发给 /turns 的那一步：只在途去重和 op 分发需要包它，业务一律照旧。 */
    const mobileSendTurn = async (payload) => {
      const agentId = String(payload?.agentId ?? "").trim();
      if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
      // 没认识完的伙伴不能替她开口：历史能看，开口得先在本体那页把流程走完
      mobileRequireSettled(agentId);
      const text = typeof payload?.text === "string" ? payload.text.trim() : "";
      const stickerId = String(payload?.stickerId ?? "").trim();
      const image = payload?.image && typeof payload.image === "object" ? payload.image : null;
      // 一段话和一张图可以一起来；两样都没有就不算一条消息。
      if (!text && !stickerId && !image) throw new Error("说点什么噻");
      const clientMessageId = String(payload?.clientMessageId ?? "").trim();
      // 引用和表情包是原业务：只要她把消息引上了，就照原样交给 /turns。
      const rawQuote = payload?.quote && typeof payload.quote === "object" ? payload.quote : null;
      const quote = rawQuote && String(rawQuote.text ?? "").trim()
        ? { messageId: String(rawQuote.messageId ?? "").trim(), text: String(rawQuote.text).trim().slice(0, 4000) }
        : null;
      // 幂等 id 必须透传：手机那头重试就靠它去重，这里不能自己再生成一个。
      // 图的大小/格式卡在 /turns 里的 saveAttachment（单张 10MiB、只收四种图），这里不另设一道。
      const data = await viaRoutes("/turns", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId,
          watching: true,
          ...(text ? { text } : {}),
          ...(stickerId ? { stickerId } : {}),
          ...(image ? { image } : {}),
          ...(quote ? { quote } : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
        }),
      });
      return {
        messageId: data.messageId ?? null,
        clientMessageId: clientMessageId || null,
        duplicate: Boolean(data.duplicate),
        turnId: data.turnId ?? null,
        mode: data.mode ?? "live",
        queued: Boolean(data.queued),
        readAfterMs: typeof data.readAfterMs === "number" ? data.readAfterMs : null,
        voiceRequested: Boolean(data.voiceRequested),
        notice: data.notice ?? null,
        recall: data.recall ?? null,
      };
    };

    /**
     * 名单里的最后一句。
     *
     * 两个容易泄的边：
     *   1. 硬撤回的消息在桌面靠 GET /thread 换成占位，账本里那行 text 可能还是原话；
     *      直接读 text 就会把收回的话又摆回列表上。
     *   2. 她自己硬撤回的那条在桌面本来就不显示（见 /thread 的可见性过滤），
     *      列表要退到上一条可见的，而不是把隐藏的原文拿来当预览。
     */
    // 徽章只给「她看得见的那几样」：id/type/title|label/description；内部时间戳之类不带。
    const mobileBadge = (badge) => {
      if (!badge) return null;
      if (badge.type === "custom") {
        const title = String(badge.title ?? "").slice(0, 40);
        return title
          ? { type: "custom", id: "custom", title, description: String(badge.description ?? "").slice(0, 120) }
          : null;
      }
      return {
        type: "common",
        id: String(badge.id ?? ""),
        label: String(badge.label ?? "").slice(0, 40),
        description: String(badge.description ?? "").slice(0, 120),
      };
    };

    const mobileLastLine = (agentId, partnerName, thread = null) => {
      let view = thread;
      if (!view) {
        try {
          view = store.getThread(agentId);
        } catch {
          return null;
        }
      }
      const messages = Array.isArray(view?.messages) ? view.messages : [];
      // 与 GET /thread 同一套可见口径
      const visible = messages.filter((message) =>
        !message?.recalled || message.recallMode !== "hard" || message.role === "assistant"
      );
      const message = visible[visible.length - 1];
      if (!message) return null;
      const role = message.role === "user" ? "user" : "assistant";
      return {
        id: String(message.id ?? ""),
        role,
        at: message.at ?? message.createdAt ?? null,
        // 撤回过的只说撤回了：原文、语音转写、附件预览一概不带
        preview: message.recalled ? mobileRecalledText(role, partnerName) : String(message.text ?? "").replace(/\s+/gu, " ").slice(0, 30),
        kind: message.recalled ? "recalled" : message.kind ?? null,
      };
    };

    const mobileHandler = async (op, payload) => {
      if (op === "mobile.partners.list") {
          const rows = await listAllPartners();
          return rows.map((row) => {
            const name = row.name ?? row.id;
            // 一个线程只读一次：末行与徽章各用一半
            let thread = null;
            try {
              thread = store.getThread(row.id);
            } catch { /* 读不到就不给徽章 */ }
            // 徽章与本体 /partners 同一份算法（device 与关系状态都不写）
            const badge = thread ? partnerBadgeFor(row.id, { thread }).badge : null;
            return {
              id: row.id,
              name,
              hidden: store.isPartnerHidden(row.id),
              // 还没认识完的伙伴：手机上只能看，不能开口（入口在本体那页）
              needsOnboarding: !isSettled(row.id),
              badge: mobileBadge(badge),
              last: mobileLastLine(row.id, name, thread),
            };
          });
        }
        if (op === "mobile.page.index") {
          return stampMobileHtml(fs.readFileSync(mobilePagePath, "utf8"));
        }
        if (op === "mobile.asset") {          const assetName = String(payload?.name ?? "");
          if (!/^(?:(?:illustrated-bubbles|reactions\/food|reactions\/teacup|reactions\/oc)\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(assetName)) throw new Error("资源名不对");
          const bytes = fs.readFileSync(path.join(mobileAssetsDir, assetName));
          return { base64: bytes.toString("base64"), type: assetMime(assetName) };
        }
        if (op === "mobile.draft.get") {
          const agentId = mobilePartner(payload);
          return { draft: store.getComposerDraft(agentId) };
        }
        if (op === "mobile.draft.save") {
          const agentId = mobilePartner(payload);
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/draft`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ draft: payload?.draft ?? null }),
          });
          return { draft: data.draft ?? null };
        }
        if (op === "mobile.thread.get") {
          const agentId = String(payload?.agentId ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          const limit = mobilePageLimit(payload?.limit);
          const before = mobilePageBefore(payload?.before);
          // 走桌上那条 /thread：硬撤回的占位、可见消息的过滤、seq 游标都在它手里，
          // 手机不再算一遍，免得两边说的不一样。
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}?limit=${limit}${before ? `&before=${before}` : ""}`);
          const partnerSettings = store.getPartnerSettings(agentId);
          const globalSettings = store.getGlobalSettings();
          // 最新一轮伙伴回复看的是整本账，不是当前这页：翻页时手机不能拿页尾
          // 那条当「最后一条」，否则改稿/删除会误判到老消息上。
          const latestAssistant = store.getThread(agentId).messages.findLast((row) => row?.role === "assistant" && !row.recalled);
          return {
            agentId,
            meSkin: globalSettings.bubbleSkin ?? null,
            taSkin: data.partnerSkin ?? partnerSkinFor(agentId) ?? null,
            feedEmotionTheme: normalizeFeedEmotionTheme(globalSettings.feedEmotionTheme),
            // 头像开关跟桌面同一份设置：桌面关着，手机也不显示。
            showAvatars: Boolean(globalSettings.messageAvatars),
            background: partnerSettings.background ?? null,
            // 亮在名字旁边的那枚徽章：与本体 /partners 同一份算法，形状已经挑过
            badge: mobileBadge(partnerBadgeFor(agentId).badge),
            // 修整入口的开关：关着时手机不显示改稿/重生成/删除
            messageRefine: Boolean(globalSettings.messageRefine),
            // 这位伙伴还没认识完：历史照给，写入口得回本体那页走完流程
            needsOnboarding: !isSettled(agentId),
            latestAssistantId: latestAssistant?.id ? String(latestAssistant.id) : null,
            // 一起听（2026-12-14 晚）：手机上也要看得见、答得了
            together: mobileTogetherView(agentId),
            messages: (Array.isArray(data.messages) ? data.messages : []).map(mobileMessage),
            // total/hasMore 是整本账的账：手机上要自己算还有没有更早的
            total: Number(data.total ?? 0),
            hasMore: Boolean(data.hasMore),
          };
        }
        if (op === "mobile.background.bytes") {
          const agentId = String(payload?.agentId ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          const bg = store.getPartnerSettings(agentId).background;
          if (!bg?.file) throw new Error("没背景");
          const bytes = readBackgroundBytes(ctx.dataDir, bg.file);
          if (!bytes) throw new Error("背景图不在了");
          return {
            base64: Buffer.from(bytes).toString("base64"),
            type: bg.type || "image/png",
            opacity: bg.opacity ?? 1,
            tone: bg.tone ?? null,
          };
        }
        if (op === "mobile.avatar") {
          const who = String(payload?.agentId ?? "").trim();
          const isUser = who === "__user";
          if (!isUser && !isValidPartnerId(who)) throw new Error("伙伴不对");
          const avatar = isUser ? await getAvatar("user", null, null) : await resolvePartnerAvatar(who);
          if (!avatar?.bytes?.length) throw new Error("没有头像");
          return { base64: Buffer.from(avatar.bytes).toString("base64"), type: avatar.contentType || "image/png" };
        }
        if (op === "mobile.sticker") {
          const agentId = String(payload?.agentId ?? "").trim();
          const stickerId = String(payload?.id ?? "").trim();
          if (!isValidPartnerId(agentId) || !/^[A-Za-z0-9_-]{1,120}$/.test(stickerId)) throw new Error("表情包编号不合法");
          // 图是二进制，不走 JSON 那条；聊天里尺寸不大，给缩略图就够了。
          const path = payload?.thumb === false
            ? `/sticker/${encodeURIComponent(agentId)}/${encodeURIComponent(stickerId)}`
            : `/sticker-thumb/${encodeURIComponent(agentId)}/${encodeURIComponent(stickerId)}`;
          const { buf, type } = await viaBinary(path, "image/png");
          return { base64: buf.toString("base64"), type };
        }
        if (op === "mobile.stickers.list") {
          const agentId = String(payload?.agentId ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          const index = await readCatalog(ctx);
          const catalog = index ? buildCatalog(index, agentId) : { stickers: [] };
          // 茶话会自己的图库带她自己建的分组（手机上的分类就用这一套），
          // 伙伴可用的来源图没分组，只能归到「全部」里。
          const library = readStickerLibrary(ctx.dataDir);
          const own = library.stickers.map((row) => ({
            id: String(row.id),
            groupIds: Array.isArray(row.groupIds) ? row.groupIds.map(String) : [],
            emotion: (row.emotion || []).slice(0, 3),
            description: String(row.description || "").slice(0, 60),
            source: "own",
          }));
          const borrowed = catalog.stickers.map((row) => ({
            id: String(row.id),
            groupIds: [],
            emotion: Array.isArray(row.emotion) ? row.emotion.slice(0, 3).map(String) : [],
            description: typeof row.description === "string" ? row.description.slice(0, 60) : "",
            source: "catalog",
          }));
          return {
            groups: library.groups.map((group) => ({ id: String(group.id), name: String(group.name) })),
            stickers: [...own, ...borrowed].slice(0, 600),
          };
        }
        if (op === "mobile.voice") {
          const agentId = String(payload?.agentId ?? "").trim();
          const messageId = String(payload?.messageId ?? "").trim();
          if (!isValidPartnerId(agentId) || !messageId) throw new Error("参数不对");
          // 语音只认还挂在聊天记录里、没被撤回、真录好的那一条：
          // 光看文件还在就发出去，等于把她撤回去的话又放一遍。
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          if (!message || message.recalled || message.voice?.status !== "ready") throw new Error("这条语音还没准备好");
          const { buf, type } = await viaBinary(
            `/voice/${encodeURIComponent(agentId)}/${encodeURIComponent(messageId)}`,
            "audio/mpeg",
          );
          return { base64: buf.toString("base64"), type };
        }
        if (op === "mobile.voice.played") {
          const agentId = String(payload?.agentId ?? "").trim();
          const messageId = String(payload?.messageId ?? "").trim();
          if (!isValidPartnerId(agentId) || !messageId) throw new Error("参数不对");
          // 真的响过了才盖章；那条已经不在（或撤回、或语音还没就绪）就不补章。
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          if (!message || message.recalled || message.voice?.status !== "ready") throw new Error("这条语音听不了了");
          const data = await viaRoutes(
            `/voice/${encodeURIComponent(agentId)}/${encodeURIComponent(messageId)}/played`,
            { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
          );
          return { playedAt: data.playedAt ?? null };
        }
        if (op === "mobile.attachment") {
          const agentId = String(payload?.agentId ?? "").trim();
          const attachmentId = String(payload?.attachmentId ?? payload?.id ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          if (!/^[A-Za-z0-9_-]{1,120}$/.test(attachmentId)) throw new Error("图片编号不对");
          // 附件的归属只看它现在挂在哪条消息上：消息被删、被硬撤回，图就不该还能从手机里取出来。
          const message = store.getThread(agentId).messages.find((row) => String(row?.attachment?.id ?? "") === attachmentId);
          if (!message || message.recalled) throw new Error("这张图不在了");
          const { buf, type } = await viaBinary(
            `/attachment/${encodeURIComponent(agentId)}/${encodeURIComponent(attachmentId)}`,
            message.attachment?.mimeType || "application/octet-stream",
          );
          return { base64: buf.toString("base64"), type };
        }
        if (op === "mobile.turn.send") {
          const agentId = String(payload?.agentId ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          const clientMessageId = String(payload?.clientMessageId ?? "").trim();
          if (!clientMessageId) return mobileSendTurn(payload);
          // 同一张票在途：等它，不再开第二轮。
          // 原 /turns 的幂等是「append 前查一次」，带图那条中间要 await 识图/落盘，
          // 两个并发重试会双双越过那次检查，变成两条一模一样的话、两次识图钱。
          // 这里只在手机适配层兜在途；跑完之后照旧交给原业务的幂等去接。
          const ticket = `${agentId}\u0000${clientMessageId}`;
          const running = inflightTurns.get(ticket);
          if (running) return running;
          const task = mobileSendTurn(payload);
          inflightTurns.set(ticket, task);
          try {
            return await task;
          } finally {
            inflightTurns.delete(ticket);
          }
        }
        if (op === "mobile.thread.read") {
          const agentId = String(payload?.agentId ?? "").trim();
          if (!isValidPartnerId(agentId)) throw new Error("伙伴不对");
          const throughId = String(payload?.throughId ?? "").trim();
          // 已读只看她真的看见的那一下：轮询 thread.get 不算，这条也不自动发。
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/read`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(throughId ? { throughId } : {}),
          });
          return {
            changed: Boolean(data.changed),
            readThroughId: data.readThroughId ?? null,
            readThroughAt: data.readThroughAt ?? null,
            unread: Number(data.unread ?? 0),
          };
        }
        if (op === "mobile.message.feed") {
          const agentId = String(payload?.agentId ?? "").trim();
          const messageId = String(payload?.messageId ?? "").trim();
          if (!isValidPartnerId(agentId) || !messageId) throw new Error("参数不对");
          const emoji = String(payload?.emoji ?? "").trim();
          if (!FEED_EMOJIS.includes(emoji)) throw new Error("这个投喂还不在小菜单里");
          // 归属只看这位伙伴自己那本账：不在、不是她说的、或者已经撤回，一律不落盘
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          if (!message || message.role !== "assistant" || message.recalled) throw new Error("只能给伙伴还在的消息投喂");
          // 业务一律交回桌面那条 POST（累加、盖章、诊断都在它手里），这里不重写一份。
          // 片号可选：老手机不带，只进总账；带了就按那一片记（2026-12-05）。
          const feedBody = { emoji, ...(payload?.pieceIndex != null ? { pieceIndex: payload.pieceIndex } : {}) };
          const data = await viaRoutes(
            `/thread/${encodeURIComponent(agentId)}/feed/${encodeURIComponent(messageId)}`,
            { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(feedBody) },
          );
          return { feed: mobileFeedSnapshot(data.feed), action: data.action === "removed" ? "removed" : "added" };
        }
        if (op === "mobile.message.favorite") {
          const agentId = String(payload?.agentId ?? "").trim();
          const messageId = String(payload?.messageId ?? "").trim();
          if (!isValidPartnerId(agentId) || !messageId) throw new Error("参数不对");
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          if (!message || message.role !== "assistant" || message.recalled) throw new Error("只能收藏伙伴还在的消息");
          // 开关也走桌面那条：收没收藏以它为准，手机不比一遍
          const data = await viaRoutes(
            `/thread/${encodeURIComponent(agentId)}/favorite/${encodeURIComponent(messageId)}`,
            { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
          );
          // 只回一个开关：收藏夹里那份快照（含全文）不跟着出去
          return { favorite: data.favorite === true };
        }
        // 手机上长按图片/表情收进表情包（2026-11-27）：跟桌面右键走同一个接口，
        // 不另开一份实现。自制表情本质就是一张附件图，所以 attachmentId 直接能用。
        if (op === "mobile.sticker.collect") {
          const agentId = mobilePartner(payload);
          const attachmentId = String(payload?.attachmentId ?? "").trim();
          if (!attachmentId) throw new Error("参数不对");
          const data = await viaRoutes("/library/collect-sticker", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ agentId, attachmentId }),
          });
          return {
            collected: data?.ok === true,
            forwarded: data?.forwarded ?? null,
            duplicate: data?.duplicate === true,
          };
        }
        // ── 回合状态：手机等回复时轮询这一条 ──
        if (op === "mobile.turn.get") {
          const agentId = mobilePartner(payload);
          const turnId = mobileId(payload, "turnId", "回合编号");
          const turn = turns.get(turnId);
          // 回合只在宿主内存里：不是这位伙伴的、或者已经清掉的就当没有
          if (!turn || turn.agentId !== agentId) throw new Error("这一轮已经结束了");
          const thread = store.getThread(agentId);
          // ready 的结果必须先确认那条回复还在本 thread 且没被撤回：
          // 不然旧回合会把已经删掉/撤回的旧文案重新贴回手机屏幕。
          const reply = turn.replyMessageId
            ? thread.messages.find((row) => row.id === turn.replyMessageId && !row.recalled) ?? null
            : null;
          const ready = turn.status === "ready" && Boolean(reply);
          // 改过稿的回复不能再拿发动那一刻的 bubbles：那已经不是屏上这句了
          const edited = Boolean(reply && (reply.editedAt || reply.userRefined));
          return {
            turnId: String(turn.id),
            status: String(turn.status ?? "pending"),
            readAfterMs: typeof turn.readAfterMs === "number" ? turn.readAfterMs : null,
            items: ready ? (edited ? mobileItemsFromMessage(reply) : mobileTurnItems(turn.bubbles)) : null,
            replyMessageId: reply ? String(reply.id) : null,
            message: reply ? mobileMessage(reply) : null,
            // error 是个带 message 的对象：只把字拿出来，路径也得抹掉
            error: turn.error ? mobileSafeText(turn.error.message ?? turn.error) : null,
          };
        }
        // ── 消息上的那几个动作：门禁全在桌面那条，手机只负责身份与归属 ──
        if (op === "mobile.message.retract") {
          const agentId = mobilePartner(payload);
          const messageId = mobileId(payload, "messageId", "消息编号");
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          // 撤回只针对她自己发的那条；时限/是否已在接话由桌面那条门禁说了算
          if (!message || message.role !== "user" || message.recalled) throw new Error("这条消息不能撤回");
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/retract/${encodeURIComponent(messageId)}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          return { ok: true, messageId, mode: data.mode ?? null };
        }
        if (op === "mobile.message.edit") {
          const agentId = mobilePartner(payload);
          const messageId = mobileId(payload, "messageId", "消息编号");
          const text = typeof payload?.text === "string" ? payload.text.trim() : "";
          if (!text) throw new Error("回复不能改成空白");
          if (text.length > 4000) throw new Error("一条最多 4000 字");
          // 打开编辑时那句原文：只校类型就透传，真比对在本体那条路由里做（那里才和 patch 同一段）
          const rawExpected = payload?.expectedText;
          if (rawExpected !== undefined && rawExpected !== null && typeof rawExpected !== "string") {
            throw new Error("打开编辑时的那句原文不对");
          }
          const expectedText = typeof rawExpected === "string" ? rawExpected : null;
          mobileAssistantTarget(agentId, messageId);
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/refine/${encodeURIComponent(messageId)}/edit`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text, ...(expectedText === null ? {} : { expectedText }) }),
          });
          return { ok: true, message: data.message ? mobileMessage(data.message) : null };
        }
        if (op === "mobile.message.regenerate") {
          const agentId = mobilePartner(payload);
          const messageId = mobileId(payload, "messageId", "消息编号");
          mobileRequireSettled(agentId);
          mobileAssistantTarget(agentId, messageId);
          // 重生成本体要调一次模型（这就是它的业务）；手机这条路不额外加任何调用
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/refine/${encodeURIComponent(messageId)}/regenerate`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          return { ok: true, messageId: data.messageId ?? messageId };
        }
        if (op === "mobile.message.delete") {
          const agentId = mobilePartner(payload);
          const messageId = mobileId(payload, "messageId", "消息编号");
          const message = store.getThread(agentId).messages.find((row) => row.id === messageId);
          if (!message) throw new Error("这条已经不在聊天记录里了");
          if (message.recalled) throw new Error("这条已经撤回了");
          // 戳一戳/动作只清聊天账；其余只肯删伙伴的回复（最后一条与在途判断在桌面那条里）
          if (!["poke", "action"].includes(message.kind) && message.role !== "assistant") throw new Error("只能删伙伴的回复");
          const data = await viaRoutes(`/thread/${encodeURIComponent(agentId)}/refine/${encodeURIComponent(messageId)}`, {
            method: "DELETE",
          });
          return { ok: true, messageId, action: Boolean(data.action), restoredUnread: Boolean(data.restoredUnread) };
        }
        // ── 收藏：只读当前伙伴，正文用现在还活着的那条重算 ──
        if (op === "mobile.favorites.list") {
          const agentId = mobilePartner(payload);
          const thread = store.getThread(agentId);
          const items = [];
          for (const favorite of store.listFavorites()) {
            if (favorite?.agentId !== agentId) continue;
            const message = thread.messages.find((row) => row.id === favorite.messageId && !row.recalled);
            // 源消息删了/撤回了就不出现在列表里：不拿收藏快照把原话复活
            if (!message) continue;
            items.push({
              id: String(favorite.id),
              agentId,
              messageId: String(favorite.messageId),
              // 正文用现在这条：她改过稿就给改后的
              text: String(message.text ?? "").slice(0, 4000),
              at: message.at ?? favorite.at ?? null,
              kind: message.voice ? "voice" : "text",
              voice: message.voice
                ? {
                  status: message.voice.status ?? null,
                  durationMs: typeof message.voice.durationMs === "number" ? message.voice.durationMs : null,
                  text: typeof message.voice.text === "string" ? message.voice.text : "",
                  playedAt: message.voice.playedAt ?? null,
                }
                : null,
            });
          }
          return { items };
        }
        if (op === "mobile.favorite.remove") {
          const agentId = mobilePartner(payload);
          const id = mobileId(payload, "id", "收藏编号");
          const favorite = store.getFavorite(id);
          if (!favorite) throw new Error("这条收藏已经不在了");
          if (favorite.agentId !== agentId) throw new Error("只能删自己的收藏");
          await viaRoutes(`/favorites/${encodeURIComponent(id)}`, { method: "DELETE" });
          return { ok: true };
        }
        // ── 掷一下（本体那条会落一条动作消息，不即时调模型） ──
        if (op === "mobile.action.send") {
          const agentId = mobilePartner(payload);
          mobileRequireSettled(agentId);
          const data = await viaRoutes(`/action/${encodeURIComponent(agentId)}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          return { ok: true, messageId: data.messageId ?? null, line: mobileSafeText(data.line) };
        }
        // ── 待办确认：按真实伙伴字段挑，跨伙伴的 key 不接 ──
        if (op === "mobile.todos.list") {
          const agentId = mobilePartner(payload);
          const items = store.getTodoProposals()
            .filter((row) => row?.agentId === agentId)
            .map((row) => ({
              key: String(row.key),
              title: String(row.title ?? "").slice(0, 120),
              at: row.at ?? null,
              date: row.date ?? null,
              said: String(row.said ?? "").slice(0, 120),
            }));
          return { items };
        }
        if (op === "mobile.todos.confirm" || op === "mobile.todos.dismiss") {
          const agentId = mobilePartner(payload);
          const key = mobileTodoKey(payload);
          const found = store.getTodoProposals().find((row) => row.key === key);
          if (!found || found.agentId !== agentId) throw new Error("这条确认不是这位伙伴的");
          if (op === "mobile.todos.dismiss") {
            await viaRoutes(`/todos/proposals/${encodeURIComponent(key)}/dismiss`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: "{}",
            });
            return { ok: true };
          }
          // 本体确认失败时回的是 200 + ok:false（窗留着让她再点）；这里照它抛出去，
          // 不能把「没记上」当成成功报给手机。
          const data = await viaRoutes(`/todos/proposals/${encodeURIComponent(key)}/confirm`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          return {
            ok: true,
            alreadyDone: Boolean(data.alreadyDone),
            todo: data.todo
              ? {
                title: String(data.todo.title ?? "").slice(0, 120),
                date: data.todo.date ?? null,
                at: data.todo.at ?? null,
              }
              : null,
          };
        }
        // ── 来电（2026-12-14）───────────────────────────────
        // 手机页面只能看见、能挂、能接；接了之后 ta 说（语音）+ 她打字回。
        // 为什么不能开麦：手机走的是 http 局域网地址，不是安全上下文，
        // getUserMedia 会被浏览器直接拒掉，跟代码怎么写无关。
        if (op === "mobile.call.invite") {
          const data = await viaRoutes("/call/invite");
          const invite = data?.invite;
          if (!invite) return { invite: null };
          const partner = (await listAllPartners()).find((row) => row.id === invite.agentId);
          return {
            invite: {
              agentId: invite.agentId,
              name: mobileSafeText(partner?.name ?? invite.agentId),
              token: invite.token,
              expiresAt: invite.expiresAt,
              note: mobileSafeText(invite.note ?? ""),
              // 铃声（2026-12-14 晚）：跟桌面同一段，后端已经算好了。
              ringtone: String(invite.ringtone ?? ""),
            },
          };
        }
        if (op === "mobile.call.inviteAnswer") {
          const agentId = mobilePartner(payload);
          const data = await viaRoutes("/call/invite/answer", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ agentId, token: String(payload?.token ?? ""), action: payload?.action === "reject" ? "reject" : "accept" }),
          });
          return {
            accepted: data?.accepted === true,
            callId: data?.callId ?? null,
            greeting: mobileSafeText(data?.greeting ?? ""),
          };
        }
        if (op === "mobile.call.say") {
          const agentId = mobilePartner(payload);
          const data = await viaRoutes("/call/say", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ agentId, callId: String(payload?.callId ?? ""), text: String(payload?.text ?? "") }),
          });
          return { turnId: data?.turnId ?? null, transcript: mobileSafeText(data?.transcript ?? "") };
        }
        // 接话与合成一次要回来：手机上少一次往返，弱网下少一次断点。
        if (op === "mobile.call.reply") {
          const agentId = mobilePartner(payload);
          const body = JSON.stringify({ agentId, callId: String(payload?.callId ?? ""), turnId: String(payload?.turnId ?? "") });
          const data = await viaRoutes("/call/reply", { method: "POST", headers: { "content-type": "application/json" }, body });
          let audio = null;
          try {
            const spoken = await viaRoutes("/call/speak", { method: "POST", headers: { "content-type": "application/json" }, body });
            audio = spoken?.audio ?? null;
          } catch { audio = null; }
          return { replyText: mobileSafeText(data?.replyText ?? ""), audio, hangup: data?.hangup === true };
        }
        if (op === "mobile.call.end") {
          const agentId = mobilePartner(payload);
          const data = await viaRoutes("/call/end", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ agentId, callId: String(payload?.callId ?? "") }),
          });
          return { saved: data?.saved === true };
        }
        // 一起听（2026-12-14 晚）：手机没播放器，但邀请要看得见、能答能退。
        if (op === "mobile.music.together") {
          const agentId = mobilePartner(payload);
          return { together: mobileTogetherView(agentId) };
        }
        if (op === "mobile.music.togetherAction") {
          const agentId = mobilePartner(payload);
          const action = String(payload?.action ?? "");
          if (!["accept", "join", "decline", "leave"].includes(action)) throw new Error("这个动作不对");
          await viaRoutes("/music/together", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action, agentId,
              expectInviteId: String(payload?.inviteId ?? ""),
              expectTrackId: String(payload?.trackId ?? ""),
            }),
          });
          return { ok: true, together: mobileTogetherView(agentId) };
        }
        // 图库在手机上只读：她在这儿只看分类、选图发图（发图走 turn.send 的 stickerId，
        // 图本身走 /sticker 媒体口）。来源、分组增删改、导入、移除都是桌面那页的事，
        // 手机一个写口都不留——要整理图库回茶话会本体。
        // 管理面那三条（status/config/password）也不在这张名单里：它们只挂桌面本机路由，
        // 手机这条路永远拿不到密码回显，也改不了开关。
        throw new Error(`unknown op: ${op}`);
    };

    try {
      mobileAccess = createMobileAccess({
        dataDir: ctx.dataDir,
        execPath: process.execPath,
        handler: mobileHandler,
        // 探测只扫当前伙伴；名单变长也要在下次刷新时跟上。
        listPartnerIds: async () => (await listAllPartners()).map((row) => row.id),
        threadSnapshot: (agentId) => mobileThreadFingerprint(agentId),
        log: (line) => ctx.logger.info(`[${name}] ${line}`),
        onDiagnostics: (event) => diagnostics(event),
      });
      const initial = mobileAccess.load();
      // apply 是 async 的：真要起网关时会先 await 旧实例的 dispose（同 dataDir 重新 apply 的场景），
      // 不能同步点火就不管，否则新进程会和旧进程抢同一个端口。
      void Promise.resolve(mobileAccess.apply()).catch((error) => {
        ctx.logger.error(`[${name}] 手机接入启动出错: ${error?.message || error}`);
      });
      ctx.logger.info(`[${name}] 手机接入：${initial.enabled ? `已启用，端口 ${initial.port}` : "关着"}`);
      if (initial.configFile?.status === "corrupt") {
        // 坏了只能报：不拿一份读不懂的配置去起进程，也不默默把它覆盖掉。
        ctx.logger.warn(`[${name}] 手机接入配置读不出来，先禁用：${initial.configFile.error}`);
      }
    } catch (error) {
      mobileAccess = null;
      ctx.logger.error(`[${name}] 手机接入没起来: ${error?.message || error}`);
    }
  }
}

export default { name, version, apply };
