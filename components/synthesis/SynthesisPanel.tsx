'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import type { RangeChapter } from '@/components/book/NarrationRange'
import { Loader2, X } from 'lucide-react'
import { usePlayerStore } from '@/stores/playerStore'
import { reserveGenerateRun } from '@/lib/audio/run-lock'
import { usePageVoice, usePagePlayer } from '@/components/player/ViewedBook'
import { useBookEntriesValue } from '@/components/player/BookEntries'
import { useLocalTimeline } from '@/hooks/useLocalTimeline'
import { rememberVoice } from '@/lib/player/voice-client'
import { DeviceNotice } from './DeviceNotice'
import type { RunnerEvent } from '@/lib/synthesis/runner'
import * as runController from '@/lib/synthesis/run-controller'
import { GEMINI_VOICES, DEFAULT_GEMINI_VOICE } from '@/lib/adapters/tts/voices'
import { isHandheld, localGenerateBlock } from '@/lib/adapters/tts/kokoro-backend'
import { isIPad } from '@/lib/install/install-context'
import { engineForVoice, renditionProviderId, voiceDownloadLabel, voiceModelCost, voicesForBook } from '@/lib/adapters/tts/engines'
import { NEW_BOOK_PIPER_VOICE, isRetiredPiperVoice } from '@/lib/adapters/tts/piper-voices'
import { supertonicModelCached } from '@/lib/adapters/tts/supertonic-model-cache'
import { piperVoiceCached } from '@/lib/adapters/tts/piper-model-cache'
import { AudioStudioDrawer } from './AudioStudioDrawer'
import { LimitSheet } from '@/components/billing/LimitSheet'
import { announceRenditionProgress } from '@/lib/player/rendition-events'
import { useSynthesisStore } from '@/stores/synthesisStore'
import { useRunStore } from '@/stores/runStore'
import { useLocalAudio } from '@/components/player/LocalAudio'
import { PLAYER_BAR_HEIGHT_VAR } from '@/hooks/usePublishedBarHeight'
import { interruptedRun, crashedRun, type InterruptedRun } from '@/lib/synthesis/interrupted-run'
import { madePercent } from '@/lib/synthesis/studio-state'
import { modelCached } from '@/lib/model-cache'
import { voicedSummary, formatMinutes } from '@/lib/reader/chapter-readiness'
import { type ChapterStart } from '@/lib/reader/chapter-position'
import { clientLog } from '@/lib/log/client'
import { deviceLabel } from '@/lib/audio/device'
import { useAudioPresence } from '@/hooks/useAudioPresence'
import { useAudioInventory } from '@/hooks/useAudioInventory'
import { deleteAudio, whyDeleteIsBlocked } from '@/lib/audio/delete-audio'
import { ManageAudio } from './ManageAudio'
import { useTransferStore } from '@/stores/transferStore'
import type { StorageSummary } from '@/lib/storage/summary'
import { estimateAudioBytes } from '@/lib/storage/estimate-constants'
import { planResumeSeed } from '@/lib/storage/resume-seed'
import type { Chapter as TransferChapter } from '@/components/storage/TransferPanel'
import type { RollLine } from '@/components/storage/TransferRoll'
import type { Translator } from '@/i18n/types'

type Progress = { total: number; ready: number; failed: number; status: string }

/** The book page's own ReaderChapter, reduced to what the transfer panel's breadcrumb needs (Task 16B) - id, title and nesting depth. */
type TransferChapterInput = { id: string; title: string; depth?: number }

/** Stable identity: a fresh [] each render would re-run everything downstream. */
const EMPTY_ENTRIES: never[] = []
// One array, not a fresh literal per render: it keys the voiced line's memo.
const NO_STARTS: ChapterStart[] = []
// Same reason: keys the transfer panel's chapters memo (Task 16B).
const NO_CHAPTERS: TransferChapterInput[] = []

export function SynthesisPanel({
  bookId,
  userId,
  chunkIds,
  initialProgress,
  // Required rather than defaulted: an optional prop here would let a future
  // caller render this panel without one and silently get the Gemini
  // catalogue even when TTS_PROVIDER=kokoro - wrong voices, no error, nothing
  // to debug from. Every call site (including every existing test) must say
  // which provider it means.
  providerId,
  /** The voice this book is stored as being read in, if it has one yet. */
  initialVoiceId,
  language,
  /** Chapter boundaries, for the "N voiced" line - see voicedSummary. */
  chapterStarts = NO_STARTS,
  /** Task 16B: the book's chapters (id/title/depth), for the transfer panel's breadcrumb - merged with chapterStarts' own startIndex per chapter. */
  chapters = NO_CHAPTERS,
  bookTitle,
  exportNode,
  formattingNode,
  narration,
  deleteBookNode,
  strip = true,
  studioTour = false,
  unnarratable = null,
  formatNote = null,
}: {
  /** Why this book cannot be narrated (a comic); the Studio says so instead of offering Generate. */
  unnarratable?: string | null
  /** A sentence about the book's format the Studio should say (a PDF is read from its page layout). */
  formatNote?: string | null
  bookId: string
  /**
   * Part 4 R12d, fix round 1: stamped on every outbox entry a cloud-home
   * run enqueues (browser-runner.ts), so a second account signed into the
   * same browser can never pick up this run's entries as its own. Threaded
   * down from the server page's own `requireUserIdOrRedirect()` the same
   * way UploadQueueHost's `userId` prop reaches it from app/layout.tsx -
   * this app has no client-side session hook.
   *
   * Required (P5-5): the cloud-storage paths this panel now owns -
   * `beginRun`'s reservation, the move actions, `cancelMoveToCloud` - all
   * scope by `userId`, and an `undefined` value used to mean "silently
   * fall back to whatever the server infers from the session cookie",
   * which is exactly the ambiguity R12d was written to close. Every call
   * site (app/books/[id]/page.tsx, and every test in
   * SynthesisPanel.test.tsx/AudioStudioDrawer.test.tsx) now supplies one.
   */
  userId: string
  chunkIds: string[]
  initialProgress: Progress
  providerId: string
  initialVoiceId?: string
  /** The language the book's text is in (`de`), which narrows the voices listed; null when not recognised. */
  language?: string | null
  chapterStarts?: ChapterStart[]
  chapters?: TransferChapterInput[]
  bookTitle?: string
  /**
   * Both rendered by the server page and handed through untouched: they
   * need props this panel has no business carrying (the chapter list, the
   * manifest, the delete counts), and the studio is simply where they sit.
   */
  exportNode?: React.ReactNode
  /** Upgrade formatting, for a book uploaded before its markup was kept. */
  formattingNode?: React.ReactNode
  /** Where narration can start and end: the book's chapters, all of them. */
  narration?: { bookId: string; chapters: RangeChapter[] }
  deleteBookNode?: React.ReactNode
  /**
   * The status strip above the text. Off on the reader, which keeps the
   * page for the book: the panel then draws nothing on the page, and its
   * notices - quota, a stalled run, audio held elsewhere - move into the
   * Audio Studio, where the audio is made.
   */
  strip?: boolean
  /** The Studio has a tour this account has not seen. */
  studioTour?: boolean
}) {
  const t = useTranslations('synthesis')
  // The browser and server paths differ in more than which fetch is issued:
  // Kokoro has its own voice catalogue and needs a visible model-download
  // step before any chunk work starts, so both are derived once from the
  // provider id rather than threaded through separately.
  const isBrowserProvider = providerId === 'kokoro'
  const voices = isBrowserProvider ? voicesForBook(initialVoiceId, language) : GEMINI_VOICES
  // ONE voice per book, shared with the transport rather than kept here.
  // These were two independent pieces of state: you picked a voice in this
  // panel, generated a book in it, and the player went on asking for the
  // provider's default - so the audio existed under a key nothing on the
  // page was looking up, and the book read as ungenerated.
  const [storeVoiceId, setStoreVoice] = usePageVoice()
  // Never the old default (Ryan): it is retired, so falling back to it would refuse Generate.
  // In a language with no English voice (a German book), the new-book voice is not in the list: the first voice that can be generated in is.
  const generable = voices.find((v) => engineForVoice(v.id) === 'piper' && !isRetiredPiperVoice(v.id))?.id
  const fallbackVoice = isBrowserProvider
    ? voices.some((v) => v.id === NEW_BOOK_PIPER_VOICE)
      ? NEW_BOOK_PIPER_VOICE
      : (generable ?? NEW_BOOK_PIPER_VOICE)
    : DEFAULT_GEMINI_VOICE
  // A voice from the OTHER provider's catalogue is not a choice, it is
  // leftover state: it would leave the selector showing nothing and hand
  // the runner an id its provider has never heard of.
  const known = (v: string) => voices.some((x) => x.id === v)
  const voiceId = known(storeVoiceId)
    ? storeVoiceId
    : initialVoiceId && known(initialVoiceId)
      ? initialVoiceId
      : fallbackVoice
  const setVoiceId = useCallback(
    (next: string) => {
      setStoreVoice(next)
      rememberVoice(bookId, next)
    },
    [setStoreVoice, bookId],
  )
  const [ready, setReady] = useState(initialProgress.ready)
  // The run lives in the run controller, not here, and outlives this panel:
  // whether it is THIS book's, and how far it has got, come from the run
  // store its controller pushes to. A panel mounted mid-run (the reader
  // came back from the Library) picks it up from there.
  const runIsMine = useRunStore((s) => s.bookId === bookId && s.phase !== 'idle')
  const runReady = useRunStore((s) => (s.bookId === bookId && s.phase !== 'idle' ? s.ready : 0))
  const modelProgress = useRunStore((s) => (s.bookId === bookId && s.phase !== 'idle' ? s.modelProgress : null))
  const running = runIsMine
  // One book generates at a time (the run controller refuses a second). On
  // any other book's page, this one reads as idle, with Generate off and a
  // way to the book that is going.
  const otherRunId = useRunStore((s) => (s.phase !== 'idle' && s.bookId !== bookId ? s.bookId : null))
  const otherRunTitle = useRunStore((s) => (s.phase !== 'idle' && s.bookId !== bookId ? s.title : null))
  // Kept once the run is over: the store moves on with the next run, and
  // this book's count must not drop back when it does.
  useEffect(() => {
    if (runReady > 0) setReady((r) => Math.max(r, runReady))
  }, [runReady])

  /**
   * How much of the book has audio, as THIS page can see it.
   *
   * `ready` alone is the server's snapshot at page load plus whatever a run
   * in this tab has done since. Neither survives a voice change: the
   * snapshot was taken for whichever voice the book was stored in, and
   * switching in the transport refetches the manifest without touching it.
   * That is how the running head came to sit at "0/1105" while the scrubber
   * beside it was full of generated chunks.
   *
   * The live timeline is the honest answer - server manifest for the
   * current voice, plus what this browser is holding - so the larger of the
   * two is taken. Larger rather than simply live, because a run reports
   * progress faster than the manifest refreshes, and a count that went
   * backwards mid-run would be worse than one that lags.
   */
  const bookEntries = useBookEntriesValue(EMPTY_ENTRIES)
  const liveTimeline = useLocalTimeline(bookEntries)
  const liveReady = useMemo(
    () => liveTimeline.slots.filter((s) => s.generated).length,
    [liveTimeline],
  )
  const shownReady = Math.max(ready, liveReady, runReady)
  // Which chapters are fully voiced, and how much of the book that is -
  // see voicedSummary for why this only counts whole chapters and only
  // generated audio.
  const voiced = useMemo(() => voicedSummary(chapterStarts, liveTimeline), [chapterStarts, liveTimeline])

  // A book parked by a previous run (see the quota branch in
  // lib/pipeline/synthesize.ts) carries that state in its status, and a
  // returning user should be told why generation stopped without having to
  // press Generate to find out. Starting a run clears it; finishing the
  // book un-parks it server-side, so this never sticks once the work is done.
  const [quota, setQuota] = useState(initialProgress.status === 'quota_exhausted')
  // Which kind of "ran out" parked the run. A full disk and an exhausted API
  // quota need opposite advice from the reader.
  const [quotaReason, setQuotaReason] = useState<'api' | 'storage' | 'hours'>(
    // A book parked by a previous run was parked by the month's hours.
    initialProgress.status === 'quota_exhausted' ? 'hours' : 'api',
  )
  // The plan-limit sheet: the month's narration used up, or cloud audio
  // full. The notices below stay as the lasting record; this is the way to
  // act on them. A full device is not a plan limit and never opens it.
  const [limitSheet, setLimitSheet] = useState<'hours' | 'cloud' | null>(null)
  const [aborted, setAborted] = useState(false)
  const [stalled, setStalled] = useState(0)
  const [errors, setErrors] = useState<string[]>([])
  // Why a run could not be started at all. Distinct from `errors`, which
  // counts segments that were attempted and failed - nothing is attempted
  // here, and reporting it as "1 segment failed" would be a plain untruth.
  const [blocked, setBlocked] = useState<string | null>(null)
  // I5, final review: whether the current `blocked` is specifically
  // 'wrong-device' - the one reason this panel offers a way out of, rather
  // than just an explanation. A device-only reader stuck here otherwise has
  // no recovery at all short of finding the other browser.
  const [wrongDevice, setWrongDevice] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const [studioOpen, setStudioOpen] = useState(false)

  // Task 16A: the honest reconciliation between the server's record and
  // what this browser holds (spec §8) - missing-here, elsewhere, uploading,
  // stale-here, moving. Presence, not the run's own state, is what "Where
  // it lives" and the presence notices read.
  const router = useRouter()
  const { presence, refresh: refreshPresence, checked: presenceChecked } = useAudioPresence(bookId)

  // The account's cloud usage and this book's own home/size (spec §12's
  // band), from GET /api/storage. Read once on mount - beginRun (below)
  // needs to know THIS book's home before the Studio has ever been opened
  // (the interrupted-run banner's Resume, and the running head, both call
  // it) - and again whenever the Studio opens or a transfer settles, since
  // either can move it. Re-fetching on every render would be a request per
  // keystroke for numbers that only change on a move or a run.
  const [storage, setStorage] = useState<StorageSummary | null>(null)
  const refreshStorage = useCallback(async () => {
    try {
      const res = await fetch('/api/storage', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as Partial<StorageSummary>
      // Shape-checked, not just `res.ok`: many existing tests in this file
      // stub a blanket `fetch` that answers every URL with `{}`, and a
      // malformed body must leave the band showing whatever it last knew
      // rather than crash the panel on `.books.find`.
      if (data.usage && Array.isArray(data.books)) setStorage(data as StorageSummary)
    } catch {
      // Best effort, same as every other refresh here - a failed read just
      // leaves the band showing whatever it last knew.
    }
  }, [])
  useEffect(() => {
    void refreshStorage()
  }, [refreshStorage])
  useEffect(() => {
    if (studioOpen) void refreshStorage()
  }, [studioOpen, refreshStorage])
  const transferStatus = useTransferStore((s) => s.byBook[bookId]?.status)
  const prevTransferStatus = useRef(transferStatus)
  useEffect(() => {
    if (transferStatus === 'done' && prevTransferStatus.current !== 'done') void refreshStorage()
    prevTransferStatus.current = transferStatus
  }, [transferStatus, refreshStorage])
  const bookStorageEntry = storage?.books.find((b) => b.id === bookId) ?? null
  const bookHome = bookStorageEntry?.home ?? null
  // I6 (final review): Generate stays off while this book is moving in
  // either direction or has a live transfer. A run begun mid-download
  // reserved a generate-to-cloud slot, then blocked on the move marker
  // before ever uploading, so nothing released the reservation - and that
  // reservation is exactly what the download's own flip then refused on.
  const transferDirection = useTransferStore((s) => s.byBook[bookId]?.direction ?? null)
  const transferBlockedReason = whyGenerateIsBlocked(
    {
      status: transferStatus ?? null,
      direction: transferDirection,
      presenceKind: presence?.kind ?? null,
      reservationKind: bookStorageEntry?.reservation?.kind ?? null,
    },
    t,
  )

  // This device's held bytes for the book, every voice - the move-to-cloud
  // fit preview's previewBytes (spec §12). `useState` only here - the
  // effect that fills it needs `local.store`, declared further down
  // (useLocalAudio()), so it lives just after that instead.
  const [deviceAudioBytes, setDeviceAudioBytes] = useState<number | null>(null)

  // The "Store in" choice offered before a book's first run (spec §12).
  // Defaults to Cloud when the client-side estimate fits the account's free
  // space, Device otherwise - but only until the reader picks for
  // themselves, which `storeChoiceOverride` remembers.
  const [storeChoiceOverride, setStoreChoiceOverride] = useState<'cloud' | 'device' | null>(null)
  const cloudEstimateBytes = useMemo(() => {
    const chars = bookEntries.reduce((n, e) => (e.storageKey ? n : n + e.textLength), 0)
    return estimateAudioBytes(chars, renditionProviderId(providerId, voiceId))
  }, [bookEntries, providerId, voiceId])
  const defaultStoreChoice: 'cloud' | 'device' =
    storage && cloudEstimateBytes > storage.usage.freeBytes ? 'device' : 'cloud'
  const generateStoreChoice = storeChoiceOverride ?? defaultStoreChoice
  const [generateFitError, setGenerateFitError] = useState<{ needed: number; free: number } | null>(null)

  // Task 16B: the transfer panel's own inputs, built once from data this
  // panel already holds rather than threaded separately. `lines` is every
  // passage with generated audio (any home - durationMs is never hidden by
  // home the way storageKey is), in chunk order, which is stable for the
  // whole length of a move. `transferChapters` merges the page's chapter
  // list (id/title/depth) with chapterStarts' own per-chapter startIndex,
  // since neither alone carries both.
  const transferLines = useMemo<RollLine[]>(
    () =>
      bookEntries
        .filter((e) => e.durationMs !== null)
        .map((e) => ({ chunkId: e.chunkId, index: e.chunkIndex, opening: e.opening ?? '' })),
    [bookEntries],
  )
  const transferChapters = useMemo<TransferChapter[]>(
    () =>
      chapters.map((c) => ({
        id: c.id,
        title: c.title,
        depth: c.depth ?? 0,
        startChunk: chapterStarts.find((s) => s.chapterId === c.id)?.startIndex ?? 0,
      })),
    [chapters, chapterStarts],
  )

  // A phone or a touch-only tablet. Read after mount, never during render:
  // the server has no pointer, and the two renders would disagree.
  const [handheld, setHandheld] = useState(false)
  const [ipad, setIpad] = useState(false)
  useEffect(() => {
    setHandheld(isHandheld())
    setIpad(isIPad(navigator.userAgent, navigator.maxTouchPoints))
  }, [])
  // An iPad is refused the graphics-card voices (localGenerateBlock), but it
  // can retry a CPU voice the browser closed, so it is not called a phone.
  const phoneLike = handheld && !ipad

  // Kokoro and retired Piper voices are not generated in the browser (see localGenerateBlock).
  // Asked of a voice, because a resume runs in the voice that was running.
  const blockFor = (voice: string) =>
    isBrowserProvider
      ? localGenerateBlock({
          engine: engineForVoice(voice),
          retired: isRetiredPiperVoice(voice),
          webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
          handheld,
          ipad,
        })
      : null
  const deviceBlockedReason = blockFor(voiceId)
  // The download the chosen voice costs: one model for all of Kokoro, one
  // per voice for Piper.
  const modelSizeLabel = voiceDownloadLabel(voiceId)
  const busyReason = otherRunId
    ? t('panel.busyOtherRun', { title: otherRunTitle ?? t('panel.anotherBook') })
    : null
  const generateBlockedReason = deviceBlockedReason ?? busyReason ?? transferBlockedReason

  // Whether this browser already holds the voice model, so the copy below
  // does not warn about a download that already happened. Starts false
  // (the safe assumption) and only flips once the Cache API answers.
  const [modelHere, setModelHere] = useState(false)
  useEffect(() => {
    if (!isBrowserProvider) return
    let cancelled = false
    setModelHere(false)
    const engine = engineForVoice(voiceId)
    const asked = engine === 'piper' ? piperVoiceCached(voiceId) : engine === 'supertonic' ? supertonicModelCached() : modelCached()
    void asked.then((here) => !cancelled && setModelHere(here))
    return () => {
      cancelled = true
    }
  }, [isBrowserProvider, voiceId])

  // No stop on unmount, deliberately. The run is the run controller's, and
  // leaving the book for the Library (a next/link, so no reload) must not
  // end a four-hour render: it carries on, shown by the generation dock in
  // the layout, until it finishes or someone presses Stop. Nothing in it
  // calls back into this panel (see the run notices below), so there is no
  // dead tree for it to write to.

  /**
   * A run that was in flight when the page went away.
   *
   * Read once on mount rather than on every render: resuming clears the
   * marker, and re-reading would make the offer vanish and reappear as the
   * run progresses. Null when storage is unavailable, which simply means no
   * offer.
   */
  const [interrupted, setInterrupted] = useState<InterruptedRun | null>(null)
  // Of those, the ones the browser ended itself - see crashedRun. Said
  // plainly, because the reader saw only the page reload under them.
  const crashed = crashedRun(interrupted)
  // Put away by the reader. The ordinary resume offer in the strip takes
  // over from there - the run is still there to pick up.
  const [crashDismissed, setCrashDismissed] = useState(false)
  // The reader came back to a run that paused while they were away and
  // pressed Resume. Said once it is going again, so the pause is not left
  // looking like something that never happened.
  const [resumedAway, setResumedAway] = useState(false)
  // Where the count stood when Resume was pressed, and whether a run was live a
  // moment ago: the acknowledgement is news for the moment of resuming. It went
  // on saying "paused while you were away" for the rest of the run, and the
  // flag outlived the run, so the next run said it again. Put away once a
  // passage has been made past where it stopped, and when the run ends.
  const resumedFrom = useRef(0)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (resumedAway && running && shownReady > resumedFrom.current) setResumedAway(false)
    if (wasRunning.current && !running) setResumedAway(false)
    wasRunning.current = running
  }, [resumedAway, running, shownReady])

  // Browser-storage mode with no usable IndexedDB cannot store a single
  // chunk. Said once, before a run starts, rather than discovered 448 times
  // across four hours.
  const local = useLocalAudio()

  // "Manage audio": what there is to delete, per voice and in all. Read
  // again whenever the Studio opens, presence moves (a run, a move, a
  // delete elsewhere) or this book's run ends.
  const { inventory, refresh: refreshInventory } = useAudioInventory(bookId, local.store)
  useEffect(() => {
    if (studioOpen) refreshInventory()
  }, [studioOpen, presence, runIsMine, refreshInventory])
  const voiceName = voices.find((v) => v.id === local.voiceId)?.name ?? local.voiceId
  // Offered whenever the voice on screen has audio, even when it is the
  // only one: deleting "this voice" is the reader's own intent, said in the
  // voice's name, whether or not "all" would happen to clear the same.
  const voiceTally = inventory?.byVoice.get(`${local.providerId}:${local.voiceId}`) ?? null
  const deleteBlockedReason =
    whyDeleteIsBlocked(bookId) ??
    (presence?.kind === 'moving'
      ? t('panel.deleteBlocked.moving')
      : presence?.kind === 'uploading'
        ? t('panel.deleteBlocked.uploading', { label: presence.label ?? t('panel.anotherBrowser') })
        : presence?.kind === 'elsewhere' || (presence?.kind === 'stale-here' && presence.home === 'device')
          ? t('panel.deleteBlocked.elsewhere', { label: presence.label ?? t('panel.anotherBrowser') })
          : null)
  useEffect(() => {
    const run = interruptedRun(bookId)
    setInterrupted(run)
    const died = crashedRun(run)
    if (died) {
      clientLog({
        level: 'warn',
        event: 'generation.crash.detected',
        phase: died.phase,
      })
    }
  }, [bookId])

  // deviceAudioBytes' own effect (the state lives above, before `local`
  // existed): read fresh whenever the Studio opens or `local.held` changes
  // (a run just added more), never derived from `local.held`'s own size -
  // that set carries chunk ids for the CURRENT voice only, not every
  // voice's bytes a move actually carries.
  useEffect(() => {
    if (!studioOpen || !local.store) return
    let cancelled = false
    void local.store.heldRenditions(bookId).then((held) => {
      if (!cancelled) setDeviceAudioBytes(held.reduce((n, h) => n + h.sizeBytes, 0))
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- local.held read for its change, not its value
  }, [studioOpen, local.store, bookId, local.held])

  /**
   * "Resuming · N passages left" (spec §12, moved here from Task 16B).
   *
   * A reload loses nothing real - the reservation and the outbox both
   * survive it - but it DOES lose the transfer store's own in-memory
   * state, so the panel would otherwise show nothing until
   * UploadQueueHost's next drain pass reaches this book and the queue
   * starts reporting events again. Checked once per Studio open:
   * `lib/storage/resume-seed.ts`'s `planResumeSeed` is the pure decision
   * (never seeds over a live or still-exiting 'done' entry - see its own
   * doc comment), this effect is just the IO around it.
   */
  const [resumingLeft, setResumingLeft] = useState<number | null>(null)
  const reservationDeviceId = bookStorageEntry?.reservation?.deviceId ?? null
  const reservationBytes = bookStorageEntry?.reservation?.bytes ?? null
  const reservationKindForResume = bookStorageEntry?.reservation?.kind ?? null
  useEffect(() => {
    if (!studioOpen || !local.store || !reservationDeviceId || !reservationKindForResume) return
    const store = local.store
    let cancelled = false
    void (async () => {
      // Fix round 1 (Important): `renditions`' own `sizeBytes` - present
      // for every row the server already holds (storageKey set) - is how
      // the seed's doneBytes is grounded in a real number instead of being
      // left at 0. Best-effort: a failed read just means doneBytes seeds
      // as 0, same as before this fix, never a reason to skip seeding
      // `finished`/`left` (still useful without it).
      const [deviceId, outbox, renditionsRes] = await Promise.all([
        store.deviceId(),
        store.outbox(bookId),
        fetch(`/api/books/${bookId}/renditions`, { cache: 'no-store' }).catch(() => null),
      ])
      if (cancelled) return
      const serverSizes: Record<string, number> = {}
      if (renditionsRes?.ok) {
        const data = (await renditionsRes.json().catch(() => null)) as {
          renditions?: { chunkId: string; storageKey: string | null; sizeBytes: number | null }[]
        } | null
        for (const r of data?.renditions ?? []) {
          if (r.storageKey && typeof r.sizeBytes === 'number') serverSizes[r.chunkId] = r.sizeBytes
        }
      }
      if (cancelled) return
      const plan = planResumeSeed({
        reservation: { kind: reservationKindForResume, deviceId: reservationDeviceId, bytes: reservationBytes ?? 0 },
        deviceId,
        outboxChunkIds: outbox.map((e) => e.chunkId),
        lineChunkIds: transferLines.map((l) => l.chunkId),
        hasEntry: Boolean(useTransferStore.getState().byBook[bookId]),
        // Fix round 1 (Important): a book Cancel tombstoned must not be
        // resurrected by a stale reload's own resume check.
        tombstoned: useTransferStore.getState().cleared.has(bookId),
        serverSizes,
      })
      if (!plan || cancelled) return
      // Re-checked immediately before dispatch, not just inside the plan:
      // the two awaits above are exactly the window a real queue event
      // could land in and create an entry of its own - begin() must never
      // clobber that.
      if (useTransferStore.getState().byBook[bookId]) return
      useTransferStore
        .getState()
        .begin(bookId, 'up', plan.totalBytes, { finished: plan.finished, doneBytes: plan.doneBytes })
      setResumingLeft(plan.left)
    })()
    return () => {
      cancelled = true
    }
  }, [studioOpen, local.store, bookId, reservationDeviceId, reservationBytes, reservationKindForResume, transferLines])

  // The placeholder's job ends the moment the queue is actually reporting
  // again: a 'start' event is the first thing apply() ever does to
  // `current`, and nothing else sets it. Any other departure from
  // 'running' (blocked, offline, done) also means the seed has done what
  // it can and the real state should speak instead.
  const transferCurrent = useTransferStore((s) => s.byBook[bookId]?.current !== null)
  const transferStatusForResume = useTransferStore((s) => s.byBook[bookId]?.status ?? null)
  useEffect(() => {
    if (transferCurrent || (transferStatusForResume && transferStatusForResume !== 'running')) {
      setResumingLeft(null)
    }
  }, [transferCurrent, transferStatusForResume])

  // Not initialProgress.total: that reflects the book's audio table as of
  // page load, but this panel always requests exactly chunkIds.length
  // segments, and the "X of Y" readout must track what a run will actually
  // produce, not a snapshot that can be stale by the time the user clicks.
  const total = chunkIds.length

  /**
   * Starts a run over the whole book, or - given a chapterId - over that
   * chapter's passages only. Everything else is the same run either way:
   * the same Stop, wake lock, marker, storage guard and handle.
   *
   * The run itself belongs to the run controller; this assembles what it
   * needs from the page, and resolves once the controller says it is over.
   */
  async function start(voiceOverride: string | undefined, chapterId: string | undefined, reservedHere: boolean) {
    // Refused rather than attempted. On a browser-storage deployment the
    // server will not take the bytes, so a run without somewhere local to
    // put them synthesizes every chunk, uploads it, and collects a 400 -
    // paying the full cost of the book to store none of it. The panel's own
    // button is disabled for this, but the running head calls in here
    // directly, and the store is also briefly absent while it opens.
    if (local.enabled && !local.store) {
      setBlocked(local.unavailable ? t('panel.noStore.unavailable') : t('panel.noStore.preparing'))
      return
    }
    const runVoice = voiceOverride ?? voiceId
    // A chapter's passages come from the timeline, which carries each one's
    // chapterId, rather than from chunkIds and the chapter's startIndex:
    // chunkIds holds ids only, and chunk indices are not positions in it -
    // the narrated part of a book starts wherever its front matter ends.
    //
    // Every passage of the chapter, not only the ones missing audio. Both
    // runners already step over what exists (counting it as done, which the
    // progress case below relies on), and the timeline's own idea of what
    // exists can lag a manifest refresh behind the truth.
    const slice = chapterId ? liveTimeline.slots.filter((s) => s.chapterId === chapterId) : null
    // The whole book is made in reading order, from its first passage,
    // wherever the reader happens to be. Starting at the page on screen
    // and wrapping round left a book with audio from the middle and a hole
    // at the start. The runners skip what is made, so Continue resumes at
    // the first passage still missing.
    const runIds = slice ? slice.map((s) => s.chunkId) : chunkIds
    // The run marker (written by the run controller before any work) is
    // the same for a chapter run as for the book, so a chapter run
    // the page died under is offered back as the whole book. That is
    // deliberate: the chapter's missing passages are part of the book.
    // Remembering the scope would buy little for a run that lasts minutes,
    // not hours.
    setBlocked(null)
    setWrongDevice(false)
    setInterrupted(null)
    setQuota(false)
    setAborted(false)
    setStalled(0)
    setErrors([])
    // Used ONLY as a floor below, never as an addend - `event.done` is
    // already absolute over chunkIds, and `base + event.done` is exactly
    // the overcount bug this panel used to have ("470 of 448").
    const base = ready
    // What already had audio OUTSIDE this run's slice - see countReady in
    // the run controller, which keeps the count. Zero for a whole-book run, which has no outside. A chapter
    // run never has a voice override (only a resume does, and a resume is
    // the whole book), so it runs in the voice on screen - the one the
    // timeline is read for.
    const outside = slice
      ? liveTimeline.slots.filter((s) => s.generated && s.chapterId !== chapterId).length
      : 0

    const result = runController.start({
      bookId,
      title: bookTitle ?? t('panel.thisBook'),
      chunkIds: runIds,
      voiceId: runVoice,
      total,
      floor: { base, outside },
      browser: isBrowserProvider,
      local: { store: local.store, userId, onStored: local.noteStored },
      reservedHere,
    })
    // Refused because another book started generating since this panel
    // last rendered: the strip already says which, from the run store.
    if (result.blocked) return
    await result.ended
  }

  // Exhaustive over RunnerEvent's variants on purpose. A cancelled run
  // ('aborted') is neither an error nor a completion, so it gets its own
  // branch rather than falling into either. The `default` case below is
  // not a fallback for unhandled variants at runtime — it's a compile-time
  // trap: assigning `event` to a `never`-typed binding only type-checks
  // when every case above has been handled, so if RunnerEvent ever gains
  // another variant, tsc fails the build right here instead of silently
  // routing it into whichever branch a real default would pick.
  const onRunEvent = (event: RunnerEvent): void => {
    switch (event.type) {
      case 'progress':
      case 'done':
        // The count goes to the run store (see the controller's
        // countReady), and the player hears of new audio from the
        // controller too - both have to happen with no panel on screen.
        break
      case 'quota':
        setQuotaReason(event.reason ?? 'api')
        setQuota(true)
        if (event.reason === 'hours') setLimitSheet('hours')
        break
      case 'error':
        setErrors((prev) => [...prev, event.message])
        break
      case 'stalled':
        setStalled(event.failures)
        break
      case 'aborted':
        setAborted(true)
        break
      case 'blocked':
        // R6: the run never started (a cloud book with nothing reserved
        // for this device yet, or a book already claimed by another
        // device) - distinct from `errors`, which counts passages that
        // were attempted and failed. Nothing was attempted here.
        // G, residual review: 'wrong-device' (the book's DEVICE HOME is
        // another browser - I5's button can fix it) and
        // 'reservation-elsewhere' (a CLOUD book whose live RESERVATION
        // belongs to a different device - nothing to reset, only to wait
        // out) used to share one reason and one message; the button must
        // show for the first only.
        setWrongDevice(event.reason === 'wrong-device')
        setBlocked(
          event.reason === 'wrong-device'
            // I5's copy: the recovery button right below says what to do
            // about it, so this only needs to state the fact.
            ? t('panel.blocked.wrongDevice')
            : event.reason === 'reservation-elsewhere'
              ? t('panel.blocked.reservationElsewhere')
              : event.reason === 'no-home'
                ? t('panel.blocked.noHome')
                // I7 (final review): 'moving' comes from both directions now -
                // this browser's download marker, and P5-1's MovingError for
                // its own move to the cloud - so the sentence names neither.
                : event.reason === 'moving'
                  ? t('panel.blocked.moving')
                  : t('panel.blocked.noReservation'),
        )
        break
      default: {
        const unhandled: never = event
        throw new Error(`Unhandled RunnerEvent: ${JSON.stringify(unhandled)}`)
      }
    }
  }

  // This book's run news: everything the strip says about a run beyond the
  // count. Subscribed for as long as this panel is mounted and no longer, so
  // a run that outlives the panel never sets state on it - and a panel
  // mounted again mid-run hears the rest. Through a ref, so the callbacks
  // always see this render's refreshers.
  const onRunNotice = useRef<(notice: runController.RunNotice) => void>(() => {})
  // A layout effect, like `latest` below, so a notice never reaches an
  // earlier render's refreshers.
  useLayoutEffect(() => {
    onRunNotice.current = (notice) => {
      switch (notice.type) {
        case 'event':
          onRunEvent(notice.event)
          break
        case 'model-loaded':
          // Here now, whatever the Cache API said when the page opened. It
          // was only asked once, on arrival, so a model downloaded during
          // this visit kept the "first run downloads..." line up all run.
          setModelHere(true)
          break
        case 'ended':
          // The run just wrote bytes - presence and the cloud band both read
          // stale until told so; refreshed here rather than left to the next
          // Studio open, since a reader who never closes the Studio should
          // still see a finished run's true state.
          refreshPresence()
          void refreshStorage()
          break
        case 'reservation-released':
          void refreshStorage()
          break
      }
    }
  })
  useEffect(() => runController.subscribe(bookId, (notice) => onRunNotice.current(notice)), [bookId])

  function stop() {
    runController.stop()
  }

  /** Stop, then wait for the run to actually end - see the controller's own. */
  function stopAndWait() {
    return runController.stopAndWait()
  }

  /**
   * "Manage audio": deletes this voice's audio, or all of it, everywhere -
   * server, cloud files, this browser's copies and its upload queue - see
   * deleteAudio (lib/audio/delete-audio.ts) for what is refused and why.
   *
   * Then everything on the page that described the audio reads again:
   * the held set, presence (a book with nothing left has no home, which
   * puts "Store in" back), the storage band, and the inventory itself.
   */
  async function deleteAudioHere(scope: 'voice' | 'all') {
    const target = { bookId, scope, voiceId: local.voiceId, home: bookHome }
    const outcome = await deleteAudio({
      bookId,
      home: bookHome,
      scope: scope === 'all' ? { kind: 'all' } : { kind: 'voice', providerId: local.providerId, voiceId: local.voiceId },
      store: local.store,
    })
    clientLog(
      outcome.ok
        ? { level: 'info', event: 'book.audio.deleted', ...target }
        : { level: 'warn', event: 'book.audio.delete.refused', ...target, reason: outcome.message },
    )
    if (outcome.ok) {
      // Stopped, not skipped onward: what is playing is this book's audio,
      // which is what was just deleted. The position stays. Only if this
      // book is what is playing - another book the transport carries is
      // not touched.
      if (usePlayerStore.getState().book?.bookId === bookId) usePlayerStore.getState().pause()
      // A run in this tab, or the page's own snapshot, raised `ready`, and
      // nothing lowers it again - without this the count would sit at the
      // old number over an empty timeline.
      if (scope === 'all' || target.voiceId === voiceId) setReady(0)
      // What the server rendered - the band's colour, and the shelf's card
      // if the reader goes back to it - still describes the audio that was
      // just deleted. Client state survives this.
      router.refresh()
    }
    local.refresh()
    refreshPresence()
    void refreshStorage()
    refreshInventory()
    return outcome
  }

  /**
   * I5, final review: minimal recovery for a device-only reader stuck on
   * 'wrong-device' - this book's audio is in a browser this one cannot
   * reach (or one whose storage was cleared). Claims the book for THIS
   * browser instead, deleting its old rendition rows, then clears this
   * browser's own stale copies so a fresh run starts clean.
   *
   * Order matters: `reset: true` only deletes this browser's local audio
   * AFTER the server has confirmed the claim - never before, and never on
   * any other blocked reason. A refused claim (the book started moving or
   * generating elsewhere in the meantime) leaves everything untouched.
   */
  async function generateHereInstead() {
    if (!local.store || recovering) return
    if (
      typeof window !== 'undefined' &&
      !window.confirm(t('panel.confirmMakeHere'))
    ) {
      return
    }
    setRecovering(true)
    try {
      const deviceId = await local.store.deviceId()
      const label = typeof navigator !== 'undefined' ? deviceLabel(navigator.userAgent) : 'A browser'
      const response = await fetch(`/api/books/${bookId}/home`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: 'device', deviceId, label, reset: true }),
      })
      if (!response.ok) {
        const detail = (await response.json().catch(() => ({}))) as { error?: string }
        setBlocked(
          detail.error === 'busy' ? t('panel.switch.busy') : t('panel.switch.failed'),
        )
        return
      }
      // Only now, after the server confirmed the claim: this browser's own
      // copies of this book are stale (they were never the book's home) and
      // safe to drop.
      await local.store.deleteBook(bookId)
      local.refresh()
      refreshPresence()
      setBlocked(null)
      setWrongDevice(false)
      setReady(0)
    } catch (err) {
      clientLog({
        level: 'warn',
        event: 'book.wrongDevice.recover.failed',
        bookId,
        err: {
          name: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
        },
      })
      setBlocked(t('panel.switch.failed'))
    } finally {
      setRecovering(false)
    }
  }

  /**
   * 'stale-here' presence's "Free this browser's copy": this book now lives
   * somewhere else (the cloud, or another device that claimed it), and
   * whatever this browser still holds for it is a leftover, safe to drop.
   */
  async function freeThisBrowsersCopy() {
    if (!local.store) return
    try {
      await local.store.deleteBook(bookId)
    } finally {
      local.refresh()
      refreshPresence()
    }
  }

  /**
   * Task 16A wiring: a cloud run needs the server to hold a reservation
   * BEFORE any bytes are made, or ensureHome's own check (browser-runner.ts)
   * finds nothing to run against and blocks with 'no-reservation'. Reserved
   * here - once for a book that has no home yet (the reader's "Store in"
   * choice), and again before every later run on a book already cloud-home,
   * since a reservation is single-use (it settles or cancels with the run
   * it was made for).
   *
   * A device target needs no pre-step: the runner's own R6 home check
   * claims (or reconfirms) the device home as the first thing a device-mode
   * run does.
   */
  async function beginRun(voiceOverride?: string, chapterId?: string) {
    // Before anything is reserved: a run already going - this book's, or
    // another's - means there is nothing to start. Read live, not from the
    // render, since the head calls in here without seeing the button.
    if (useRunStore.getState().phase !== 'idle') return
    setResumedAway(false)
    setGenerateFitError(null)
    // The running head reaches this without seeing the disabled button.
    const runBlock = blockFor(voiceOverride ?? voiceId)
    if (runBlock) {
      setBlocked(runBlock)
      return
    }
    // I6: the buttons are already disabled for this - checked again here
    // against the store's live state, since a transfer can begin between a
    // render and a click, and the running head reaches this directly.
    const liveTransfer = useTransferStore.getState().byBook[bookId]
    const refusal = whyGenerateIsBlocked(
      {
        status: liveTransfer?.status ?? null,
        direction: liveTransfer?.direction ?? null,
        presenceKind: presence?.kind ?? null,
        reservationKind: bookStorageEntry?.reservation?.kind ?? null,
      },
      t,
    )
    if (refusal) {
      setBlocked(refusal)
      return
    }
    const target = bookHome ?? generateStoreChoice
    let reservedHere = false
    if (target === 'cloud' && local.store) {
      try {
        const deviceId = await local.store.deviceId()
        const { res, detail } = await reserveGenerateRun(bookId, deviceId, {
          voiceId: voiceOverride ?? voiceId,
          chapterId,
        })
        if (res.status === 409) {
          if (detail.error === 'quota') {
            setGenerateFitError({ needed: detail.needed ?? 0, free: detail.free ?? 0 })
            setLimitSheet('cloud')
            return
          }
          if (detail.error === 'busy') {
            setBlocked(t('panel.reserve.busy'))
            return
          }
          // 'wrong-home': `bookHome` was stale or unread and this book is
          // actually device-home - not a failure to report, just the wrong
          // guess for which pre-step to run. Falls through to start() below,
          // whose own R6 home check claims the device home correctly.
        } else if (res.status === 400) {
          // Finding 3 (Task 16A review): the old check (`res.status !== 400`)
          // treated EVERY 400 as this one benign case without ever reading
          // the body - a real validation failure (a malformed voiceId, say)
          // silently fell through to start(), which then ran with nothing
          // reserved. Only 'nothing-to-generate' is actually benign: every
          // remaining passage already has a rendition row (a race with
          // another tab's run finishing the book between this click and the
          // request landing) - nothing to reserve, and start() below will
          // find `remaining === 0` and do nothing. Anything else is a real
          // failure and must not start the run.
          const detail = (await res.json().catch(() => ({}))) as { error?: string }
          if (detail.error !== 'nothing-to-generate') {
            setBlocked(t('panel.reserve.failed'))
            return
          }
        } else if (!res.ok) {
          setBlocked(t('panel.reserve.failed'))
          return
        } else {
          reservedHere = true
        }
      } catch {
        setBlocked(t('panel.reserve.failed'))
        return
      }
    }
    await start(voiceOverride, chapterId, reservedHere)
  }

  // Published for the running head, the transport and the finish panel,
  // which sit outside this panel's tree. The run is not in it (that is the
  // run store's); this is the page's own view of the book and the panel's
  // own way of starting a run. Cleared on unmount so it never holds a
  // callback into a dead tree.
  //
  // The callbacks go through a ref rather than being captured by the effect.
  // They close over everything this component renders from - the selected
  // voice, the audio store, the chunk list - and the effect's dependencies
  // are a few numbers. Anything that changed without moving those numbers
  // left the head calling into the first render: picking a voice and
  // pressing generate in the head narrated the book in the previous voice,
  // and, because the browser audio store opens ASYNCHRONOUSLY after mount
  // and its arrival moves none of them, a browser-storage run posted its
  // bytes to a server that does not want them and took a 400 per chunk.
  //
  // Refreshed in a layout effect, not a passive one. A passive effect runs
  // after the browser has painted, and a render that was not caused by a
  // discrete event (the audio store finishing its async open, a manifest
  // refresh) can sit committed-but-not-yet-effected for a task or more under
  // load. A call through the handle in that gap reached the PREVIOUS
  // render's closure: it saw the store as still opening and answered "Still
  // preparing" on a page that already said it could not store audio. A
  // layout effect runs inside the commit, before anything else can run.
  const latest = useRef({ start: beginRun })
  useLayoutEffect(() => {
    latest.current = { start: beginRun }
  })

  // The same readyMs the ribbon's "N min ready to play" shows - see
  // voicedSummary. Read out of `voiced` rather than recomputed, so the
  // running head can never disagree with the ribbon a few lines above it.
  const voicedMs = voiced?.readyMs ?? 0

  const setHandle = useSynthesisStore((s) => s.setHandle)
  useEffect(() => {
    setHandle({
      bookId,
      ready: shownReady,
      total,
      voicedMs,
      start: () => void latest.current.start(),
      stop: () => runController.stop(),
      openStudio: () => setStudioOpen(true),
      unnarratable: Boolean(unnarratable),
    })
    return () => setHandle(null)
  }, [setHandle, bookId, shownReady, total, voicedMs, unnarratable])

  /*
    Whether the strip has anything to say. A book whose every passage is
    voiced has nothing left to generate, and the strip used to stay anyway -
    "1105 of 1105 passages have audio", a Generate button that only
    re-checks for gaps, and an offer to download a voice model nothing
    needs - between the reader and the first line, with the margin rail
    drawn over it. The running head already says the book is whole (its
    band turns Ready), and the head and the Studio both still generate.

    Closed, too, until this browser has said what it holds: before that,
    a book whose audio lives here counts as "0 of N", and the strip opened
    only to fold away a moment later. A browser blocked by another tab
    never settles, and its alert is the one thing it has to say.
  */
  const whole = total > 0 && shownReady >= total && !running && modelProgress === null
  const stripOpen = (local.settled || local.blocked) && !whole

  // The strip's whole content, shared: on the page when the strip is on,
  // inside the Studio when it is off (minus the status line and Generate,
  // which the Studio has its own of).
  const stripContent = (
    <>
      {/* P5-8: distinct from the private-window copy below - another tab of
          this app holding an older version open is not a private window or
          blocked site data, and telling a reader to try one is not the fix.
          Closing the other tab is. */}
      {local.blocked ? (
        <p role="alert" className="mb-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-soft">
          {t('panel.otherTab')}
        </p>
      ) : local.unavailable ? (
        <p
          role="alert"
          className="mb-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-soft"
        >
          {t('panel.cannotStore')}
        </p>
      ) : null}
      {/* Before the controls, not after: the truth about this device has
          to be on screen while someone is still deciding whether to spend
          326MB and twenty minutes on it. */}
      {strip && isBrowserProvider && !deviceBlockedReason && <DeviceNotice model={voiceModelCost(voiceId)} />}
      {deviceBlockedReason ? (
        <p className="mb-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-soft">{deviceBlockedReason}</p>
      ) : null}
      {otherRunId ? (
        <p className="mb-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-soft">
          {t.rich('panel.generatingOther', {
            title: otherRunTitle ?? t('panel.anotherBook'),
            link: (chunks) => (
              <Link
                href={`/books/${otherRunId}`}
                className="font-semibold italic text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : null}

      {/*
        One line. It used to be three rows and three buttons - a label, two
        status sentences, Generate, Stop, and "Audio Studio & Voice", which
        the running head already carries - standing between the reader and
        the first line of the book. What is left is where the book stands,
        and the one action that moves it.
      */}
      {strip ? (
      <>
      <h2 className="sr-only">{t('panel.heading')}</h2>
      <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1.5">
        {/* One text run, not styled fragments: this sentence is the panel's
            whole status line, and breaking it into spans breaks reading it
            as a sentence - for a screen reader and for a text query alike.
            It never shows "0 of N" before this browser has answered: the
            whole strip stays folded until then (stripOpen). */}
        <p className="font-text text-[0.875rem] font-medium text-ink tnum">
          {initialProgress.failed > 0
            ? t('panel.passagesFailed', { ready: shownReady, total, failed: initialProgress.failed })
            : t('panel.passages', { ready: shownReady, total })}
        </p>

        {voiced ? (
          // One text run, for the same reason as the line beside it.
          <p className="m-fade min-w-0 max-w-[48ch] truncate font-text text-[0.875rem] text-ink-faint tnum">
            {t('panel.voiced', { duration: formatMinutes(voiced.readyMs), label: voiced.label })}
          </p>
        ) : null}

        <div className="ml-auto flex items-center gap-2">
          {running ? (
            <>
              <span className="m-fade hidden font-text text-[0.8125rem] text-ink-faint sm:inline">
                {t('panel.keepTabOpen')}
              </span>
              <button
                type="button"
                onClick={stop}
                className="press m-fade inline-flex h-8 items-center gap-1.5 rounded-control border border-rule-strong px-3 font-text text-[0.875rem] text-ink hover:bg-ground-sunk"
              >
                <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin text-making" />
                {t('panel.stop')}
              </button>
            </>
          ) : (
            // Primary while there is something left to voice; quiet once the
            // book is whole, where it only re-checks for gaps.
            <button
              type="button"
              disabled={total === 0 || local.unavailable || generateBlockedReason !== null}
              data-tip={generateBlockedReason ?? undefined}
              onClick={() => void beginRun()}
              className={`press inline-flex h-8 items-center gap-2 rounded-control px-3.5 font-text text-[0.875rem] font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                shownReady < total
                  ? 'bg-ink text-ground hover:opacity-90'
                  : 'border border-rule text-ink-soft hover:border-rule-strong hover:text-ink'
              }`}
            >
              {t('panel.generate')}
            </button>
          )}
        </div>
      </div>

      {/* The run's progress, as a hairline along the strip's foot - there
          while it works, gone when it stops. */}
      {running ? (
        <div aria-hidden className="m-fade mt-2.5 h-px w-full overflow-hidden bg-rule">
          <div
            className="h-full origin-left bg-making transition-transform duration-700 ease-[var(--ease-out)]"
            style={{ transform: `scaleX(${total > 0 ? shownReady / total : 0})` }}
          />
        </div>
      ) : null}
      </>
      ) : null}

      {/* DeviceNotice only warns weak devices, so without this a capable one
          starts a 92-326MB download from Generate with no warning at all.
          Gone once modelHere is true, or before the size is known - a
          number that may be wrong is worse than none. */}
      {strip && isBrowserProvider && !deviceBlockedReason && !modelHere && !running && modelSizeLabel && (
        <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">
          {t('panel.firstRunDownload', { size: modelSizeLabel })}
        </p>
      )}

      {/* A phone cannot keep generating once the app is in the background,
          and installing it does not change that. Said before the first run,
          so the first switch of apps is not a surprise. */}
      {isBrowserProvider && handheld && !deviceBlockedReason && !running && shownReady === 0 && (
        <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">
          {t('panel.keepAppOpen')}
        </p>
      )}

      {/* On the page's strip only: inside the Studio, its own progress
          already says what the voice is doing, and this repeated it. */}
      {strip && modelProgress !== null && (
        <div className="m-rise mt-3">
          <p className="font-text text-[0.9375rem] text-ink-soft">
            {t.rich('panel.modelPreparing', {
              pct: Math.round(modelProgress * 100),
              n: (chunks) => <span className="tnum">{chunks}</span>,
            })}
          </p>
          {/*
            A separate bar from the generation one: this is a one-time download
            of the model itself, and conflating the two would make a fresh
            browser look as though it had already generated a third of the book.
            aria-valuenow is the percentage, not the 0-1 fraction the loader
            reports, so assistive tech reads it the same way the label does.
          */}
          <div
            role="progressbar"
            aria-label={t('panel.modelDownload')}
            aria-valuenow={Math.round(modelProgress * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-[6px] w-full overflow-hidden bg-ground-sunk"
          >
            <div
              className="h-full bg-reading transition-[width] duration-500 ease-[var(--ease-out)]"
              style={{ width: `${Math.round(modelProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/*
        Failures are pinned where they happened and say what to do next, in
        the product's own words. A struck marker rather than a tinted box: the
        state must survive greyscale.
      */}
      {/*
        Task 16A: the same reconciliation the Studio's top notice shows
        (spec §8), condensed for the narration strip - only the two kinds a
        reader benefits from seeing before ever opening the Studio: audio
        that will not simply appear on Generate (elsewhere), and a book
        quietly missing passages it once had (missing-here). 'uploading' and
        'stale-here' are informational/low-urgency and stay Studio-only
        rather than crowding the strip every visit.
      */}
      {!running && presence?.kind === 'elsewhere' && (
        <Notice tone="cut">
          {t('panel.elsewhere', { label: presence.label ?? t('panel.anotherBrowser') })}{' '}
          <button
            type="button"
            onClick={() => void generateHereInstead()}
            disabled={recovering}
            className="font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {recovering ? t('panel.switching') : t('panel.makeHere')}
          </button>
        </Notice>
      )}
      {!running && presence?.kind === 'missing-here' && (
        <Notice tone="cut">
          {t('panel.missingHere')}{' '}
          <button
            type="button"
            onClick={() => void beginRun()}
            disabled={generateBlockedReason !== null}
            data-tip={generateBlockedReason ?? undefined}
            className="font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t('panel.makeAgain')}
          </button>
        </Notice>
      )}

      {/*
        Offered, never started on its own. An interrupted run is worth
        picking up; a book you open to read is not worth firing up the GPU
        for without being asked. Resuming reuses the voice that was running -
        the selector may well show a different one now, and generating under
        that would build a second parallel set of renditions.
      */}
      {interrupted && (!crashed || crashDismissed) && !running && shownReady < total && (
        <Notice tone="cut">
          {/*
            shownReady, not ready: `ready` is seeded from initialProgress.ready,
            the SERVER's count, which is always 0 for audio kept in the browser
            - the server only counts a passage when it holds a stored file. That
            produced "interrupted at 0 of 1105" on a page whose own status line,
            just above, read "34 of 1105" - because that line already used
            shownReady (= max(ready, liveReady), the local timeline included).
            Matching it here says the same true thing twice instead of two
            different things once each.
          */}
          {/* Away: the reader left the page, and the phone paused it - that is
              what happened, and it is not an error. Anything else is a run
              nobody can say more about. */}
          {interrupted.away
            ? t('panel.interrupted.away', { percent: madePercent(shownReady, total) })
            : t('panel.interrupted.stopped', { percent: madePercent(shownReady, total) })}{' '}
          <button
            type="button"
            onClick={() => {
              void beginRun(interrupted.voiceId)
              if (interrupted.away) {
                resumedFrom.current = shownReady
                setResumedAway(true)
              }
            }}
            disabled={generateBlockedReason !== null}
            data-tip={generateBlockedReason ?? undefined}
            className="font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t('panel.continueMaking')}
          </button>
        </Notice>
      )}

      {resumedAway && running && (
        <Notice tone="rule" onDismiss={() => setResumedAway(false)}>
          {t('panel.resumedAway')}
        </Notice>
      )}

      {quota && (
        <Notice tone="cut">
          {quotaReason === 'storage'
            ? t('panel.quota.storage')
            : (
              <>
                {t('panel.quota.hours')}
                {/* Only when the server named the hours: a bare 429 (the rate
                    limiter's) is not a plan limit, and the sheet would say it was. */}
                {quotaReason === 'hours' ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={() => setLimitSheet('hours')}
                      className="font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink"
                    >
                      {t('panel.quota.seeOptions')}
                    </button>
                  </>
                ) : null}
              </>
            )}
        </Notice>
      )}

      {aborted && (
        <Notice tone="rule" onDismiss={() => setAborted(false)}>
          {t('panel.aborted')}
        </Notice>
      )}

      {stalled > 0 && (
        <Notice tone="cut">
          {/* The advice has to fit the engine. "Check your API key" told
              someone narrating in their own browser to fix a key they
              have never had. */}
          {isBrowserProvider ? t('panel.stalled.browser') : t('panel.stalled.server')}
        </Notice>
      )}

      {blocked && (
        <Notice tone="failed">
          {blocked}
          {/* I5: the only blocked reason this panel offers a way out of - a
              device-only reader otherwise has no recovery short of finding
              the other browser. */}
          {wrongDevice && local.store && (
            <>
              {' '}
              <button
                type="button"
                onClick={() => void generateHereInstead()}
                disabled={recovering}
                className="font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                {recovering ? t('panel.switching') : t('panel.makeHere')}
              </button>
            </>
          )}
        </Notice>
      )}

      {errors.length > 0 && (
        <Notice tone="failed">
          {t('panel.errors')}
          <span className="mt-1 block font-code text-xs text-ink-faint">{errors[0]}</span>
        </Notice>
      )}
    </>
  )

  return (
    <>
    {strip ? (
    <>
    {/*
      Folded rather than unmounted, so a run finishing closes it instead of
      snapping it out. Inert while closed, so nothing in it takes focus.
    */}
    <div
      inert={!stripOpen}
      className={`grid transition-[grid-template-rows] duration-300 ease-[var(--ease-out)] ${
        stripOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] overflow-hidden'
      }`}
    >
    {/*
      Generation is a background fact, not a destination: this states where
      the book is, offers the one action, and otherwise stays out of the way
      of the text below it. Ruled rather than boxed - a card here would read
      as the page's subject, which it is not.
    */}
    {/* The fold's item carries no padding: a padded item cannot shrink
        below its padding, and the strip folded to a 21px ruled sliver.
        min-w-0 for the same reason across: a grid item is as wide as its
        widest unbreakable line by default, and on a phone the one-line
        "ready to listen" summary pushed Generate off the screen. */}
    <div className="min-h-0 min-w-0">
    <section className="border-b border-rule py-2.5">
      {stripContent}
    </section>
    </div>
    </div>
    </>
    ) : null}
      {/*
        The page the reader just watched reload was the browser ending the
        tab - on a phone, almost always for memory while the voice model
        loaded. Nothing else on screen said so, and the reload looked like
        the app breaking.

        Fixed above the transport rather than in this strip: the reload
        lands wherever the reading position is, and a notice up here was
        scrolled out of view by the very restore that put the reader back.
      */}
      {crashed && !crashDismissed && !running && shownReady < total && (
        <div
          role="alert"
          style={{ bottom: `calc(var(${PLAYER_BAR_HEIGHT_VAR}, 0px) + 1rem)` }}
          className="m-rise fixed inset-x-4 z-40 mx-auto flex max-w-[34rem] gap-3 rounded-float border border-rule bg-ground p-4 shadow-float"
        >
          <span aria-hidden className="w-px shrink-0 bg-failed" />
          <div className="min-w-0 flex-1">
            <p className="font-text text-[0.9375rem] font-semibold text-ink">
              {t('panel.crashed.title')}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              {t(phoneLike ? 'panel.crashed.phone' : 'panel.crashed.device', {
                phase: crashed.phase === 'generating' ? 'generating' : 'loading',
              })}
            </p>
            {/* No retry on a phone: Kokoro generation is not offered there. */}
            {phoneLike ? null : (
            <button
              type="button"
              onClick={() => void beginRun(crashed.voiceId)}
              disabled={generateBlockedReason !== null}
              data-tip={generateBlockedReason ?? undefined}
              className="press mt-3 inline-flex h-8 items-center rounded-control bg-ink px-3.5 font-text text-[0.875rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('panel.crashed.tryAgain')}
            </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCrashDismissed(true)}
            aria-label={t('panel.dismiss')}
            data-tip={t('panel.dismiss')}
            className="press grid h-7 w-7 shrink-0 place-items-center self-start rounded-control text-ink-faint hover:bg-ground-sunk hover:text-ink"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Outside the fold: a dialog inside an inert subtree is inert too,
          and the Studio has to open from the head on a whole book. */}
      <AudioStudioDrawer
        unnarratable={unnarratable}
        formatNote={formatNote}
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        bookTitle={bookTitle ?? t('panel.untitledBook')}
        ready={shownReady}
        total={total}
        running={running}
        voices={voices}
        voiceId={voiceId}
        onVoiceChange={setVoiceId}
        providerId={providerId}
        modelSizeLabel={modelSizeLabel}
        modelCached={modelHere}
        handheld={handheld}
        deviceBlockedReason={deviceBlockedReason}
        tour={studioTour}
        onStart={() => void beginRun()}
        // Everything playable, not just whole chapters: a stopped run with
        // a few passages made still has minutes to listen to.
        presenceChecked={presenceChecked}
        readyMs={liveTimeline.slots.reduce((sum, s) => sum + (s.generated ? s.durationMs : 0), 0)}
        onStop={stop}
        onStopAndWait={stopAndWait}
        generateDisabled={local.unavailable}
        generateDisabledReason={generateBlockedReason}
        exportNode={exportNode}
        formattingNode={formattingNode}
        narration={narration}
        alerts={strip ? undefined : stripContent}
        deleteBookNode={deleteBookNode}
        manageAudioNode={
          inventory && inventory.all.passages > 0 ? (
            <ManageAudio
              voiceName={voiceName}
              voice={voiceTally}
              all={inventory.all}
              blockedReason={deleteBlockedReason}
              onDelete={deleteAudioHere}
            />
          ) : null
        }
        bookId={bookId}
        userId={userId}
        presence={presence}
        refreshPresence={refreshPresence}
        onGenerateHereInstead={() => void generateHereInstead()}
        onFreeThisBrowsersCopy={() => void freeThisBrowsersCopy()}
        cloudUsage={storage?.usage ?? null}
        bookHome={bookHome}
        bookDeviceLabel={bookStorageEntry?.deviceLabel ?? null}
        // Fix round 2: the transfer panel only offers Cancel for an UP
        // transfer when this book's live reservation is actually a real
        // move (not a generate-to-cloud run showing as 'up' through the
        // same store - see cancelMoveToCloud's own doc comment).
        bookReservationKind={bookStorageEntry?.reservation?.kind ?? null}
        deviceAudioBytes={deviceAudioBytes}
        refreshStorage={() => void refreshStorage()}
        generateStoreChoice={generateStoreChoice}
        onGenerateStoreChoice={(to) => {
          setStoreChoiceOverride(to)
          // Finding 2 (Task 16A review): a fit error from a previous Cloud
          // attempt must not keep showing once the reader has switched away
          // from Cloud - it names a shortfall that no longer applies to
          // what is now selected.
          if (to === 'device') setGenerateFitError(null)
        }}
        cloudEstimateBytes={cloudEstimateBytes}
        generateFitError={generateFitError}
        onCloudFull={() => setLimitSheet('cloud')}
        transferLines={transferLines}
        transferChapters={transferChapters}
        resumingLeft={resumingLeft}
      />
      {/* Always mounted: closing an open dialog must run its close(), or focus is lost. */}
      <LimitSheet reason={limitSheet} open={limitSheet !== null} onClose={() => setLimitSheet(null)} />
    </>
  )
}

/**
 * I6 (final review): why Generate is off right now, or null when it is not.
 * A `done` entry is not live (I9) - it is only kept for the panel's exit.
 */
function whyGenerateIsBlocked(
  s: {
    status: 'running' | 'offline' | 'blocked' | 'done' | null
    direction: 'up' | 'down' | null
    presenceKind: string | null
    reservationKind: string | null
  },
  t: Translator,
): string | null {
  const live = s.status === 'running' || s.status === 'offline' || s.status === 'blocked'
  if (s.presenceKind === 'moving' || (live && s.direction === 'down')) {
    return s.status === 'blocked' ? t('panel.generateBlocked.moveStopped') : t('panel.generateBlocked.moving')
  }
  if (s.reservationKind === 'move-to-cloud') return t('panel.generateBlocked.movingToAccount')
  if (live && s.status === 'blocked') return t('panel.generateBlocked.uploadStopped')
  if (live) return t('panel.generateBlocked.uploading')
  return null
}

/** One shape for every thing that went sideways, marked by rule not by fill. */
function Notice({
  tone,
  children,
  onDismiss,
}: {
  tone: 'cut' | 'failed' | 'rule'
  children: React.ReactNode
  /** For news that needs no action: read it, then put it away. */
  onDismiss?: () => void
}) {
  const t = useTranslations('synthesis')
  const rule =
    tone === 'failed' ? 'bg-failed' : tone === 'cut' ? 'bg-cut' : 'bg-rule-strong'
  return (
    // Rises in rather than appearing: a notice is news, and news should
    // not simply be there when the eye comes back to the strip.
    <div className="m-rise mt-3 flex gap-3">
      <span aria-hidden className={`w-px shrink-0 ${rule}`} />
      <p className="max-w-[62ch] text-sm leading-relaxed text-ink-soft">{children}</p>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('panel.dismiss')}
          data-tip={t('panel.dismiss')}
          className="press ml-auto grid h-7 w-7 shrink-0 place-items-center self-start rounded-control text-ink-faint hover:bg-ground-sunk hover:text-ink"
        >
          <X aria-hidden className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  )
}
