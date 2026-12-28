'use client'

import { NarrationRange, type RangeChapter } from '@/components/book/NarrationRange'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExportEmphasis } from '@/components/export/ExportControls'
import { Loader2 } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import type { Voice } from '@/lib/adapters/tts/types'
import { Sheet } from '@/components/chrome/Sheet'
import { DeviceSpecs } from './DeviceSpecs'
import { madePercent, studioState } from '@/lib/synthesis/studio-state'
import { useRunPace } from '@/hooks/useRunPace'
import { formatMinutes } from '@/lib/reader/chapter-readiness'
import { Tour } from '@/components/tour/Tour'
import { MoreOptions, OptionGroup, PRIMARY, Progress, SECONDARY, SECTION, StorageRows, StudioFacts, StudioHeader, VoiceRows } from './studio/parts'
import { useDeviceSpecs } from '@/hooks/useDeviceSpecs'
import { voiceCompute, voiceModelCost } from '@/lib/adapters/tts/engines'
import { usePresence } from '@/hooks/usePresence'
import { formatBytes } from '@/lib/storage/format'
import { StorageBand } from '@/components/storage/StorageBand'
import { AudioBackup } from '@/components/storage/AudioBackup'
import type { CloudUsage } from '@/lib/storage/quota'
import type { Presence } from '@/lib/audio/presence'
import { moveToCloud, moveToDevice, cancelMoveToCloud, type MoveOutcome } from '@/lib/audio/moves'
import { useTransferStore } from '@/stores/transferStore'
import { useRunStore } from '@/stores/runStore'
import { TransferPanel, type Chapter } from '@/components/storage/TransferPanel'
import type { RollLine } from '@/components/storage/TransferRoll'
import type { Translator } from '@/i18n/types'


/**
 * Everything about this book's audio that is not reading it: the voice,
 * the run, the device, the export, removing the audio, and deleting the
 * book.
 *
 * Built on Sheet, so Esc, the focus trap, focus restore and the inert page
 * behind it are the platform's job rather than this component's.
 *
 * Nothing mounts until the studio is first opened: the voice selector's
 * audition probes for a clip the moment it mounts, and a page load should
 * not pay for a control nobody has asked to see. Once opened, the Sheet
 * stays mounted while closed, like Contents and Notes. That is load-bearing
 * for Export: an M4B export collects every passage first, and unmounting it
 * on close would throw away a collection the reader only stepped away from.
 */
export function AudioStudioDrawer({
  open,
  onClose,
  bookTitle,
  ready,
  total,
  running,
  voices,
  voiceId,
  onVoiceChange,
  providerId,
  modelSizeLabel,
  modelCached,
  handheld = false,
  deviceBlockedReason = null,
  tour = false,
  onStart,
  readyMs = 0,
  presenceChecked = false,
  onStop,
  onStopAndWait,
  generateDisabled,
  generateDisabledReason,
  exportNode,
  formattingNode,
  narration,
  deleteBookNode,
  manageAudioNode,
  bookId,
  userId,
  presence,
  refreshPresence,
  onGenerateHereInstead,
  onFreeThisBrowsersCopy,
  cloudUsage,
  bookHome,
  bookDeviceLabel,
  deviceAudioBytes,
  refreshStorage,
  generateStoreChoice,
  onGenerateStoreChoice,
  alerts,
  cloudEstimateBytes,
  generateFitError,
  onCloudFull,
  transferLines,
  transferChapters,
  bookReservationKind,
  resumingLeft,
  unnarratable = null,
  formatNote = null,
}: {
  /** Why this book cannot be narrated at all (a comic): said instead of Generate. */
  unnarratable?: string | null
  formatNote?: string | null
  open: boolean
  onClose: () => void
  bookTitle: string
  ready: number
  total: number
  running: boolean
  voices: Voice[]
  voiceId: string
  onVoiceChange: (next: string) => void
  providerId: string
  /** The download the chosen voice costs on first use, as a label. */
  modelSizeLabel: string | null
  modelCached: boolean
  /** A phone or touch-only tablet. */
  handheld?: boolean
  /** Why Generate is refused here for the chosen voice (a Kokoro voice on a phone), or null. */
  deviceBlockedReason?: string | null
  /** This account has not been shown round the Studio yet. */
  tour?: boolean
  onStart: () => void
  /** The chapter the player is in, when it has passages without audio; null hides the action. */
  /** Listening time made so far, for "N min ready to listen". */
  readyMs?: number
  /** This browser's check has finished, even if it failed and left presence null. */
  presenceChecked?: boolean
  onStop: () => void
  /** I5 (final review): Stop, then resolve once the run has actually ended and cleared its heartbeat - "Keep it on this device" needs the run gone before it can move. */
  onStopAndWait: () => Promise<void>
  /** True when there is nowhere on this device to put the audio, so Generate would be a click into nothing. */
  generateDisabled: boolean
  /** I6 (final review): set while the book is moving or has a live transfer - Generate is disabled and this is its data-tip. */
  generateDisabledReason: string | null
  exportNode?: ReactNode
  formattingNode?: ReactNode
  /** Where narration can start and end: the book's chapters, all of them. */
  narration?: { bookId: string; chapters: RangeChapter[] }
  deleteBookNode?: ReactNode
  /** "Manage audio" (ManageAudio), built by SynthesisPanel; absent when there is no audio to remove. */
  manageAudioNode?: ReactNode
  /** Needed for moveToCloud's own outbox writes (R12d) - see SynthesisPanel's own comment on the same prop. */
  bookId: string
  userId?: string
  /** From useAudioPresence(bookId) - null until the first read lands. */
  presence: Presence | null
  refreshPresence: () => void
  /** I5's own recovery, reused for the 'elsewhere' presence notice's identical action. */
  onGenerateHereInstead: () => void
  /** 'stale-here' presence's "Free this browser's copy" - store.deleteBook(bookId), then a refresh. */
  onFreeThisBrowsersCopy: () => void
  /** The account's cloud usage (spec §12's band), from GET /api/storage. Null before the first read. */
  cloudUsage: CloudUsage | null
  /** This book's home, from the same GET /api/storage read. Null before a home is chosen. */
  bookHome: 'cloud' | 'device' | null
  bookDeviceLabel: string | null
  /** This device's held bytes for the book (every voice) - the move-to-cloud fit preview's previewBytes. Null until read. */
  deviceAudioBytes: number | null
  refreshStorage: () => void
  /** The "Store in" choice, offered only while presence.kind === 'no-audio'. */
  generateStoreChoice: 'cloud' | 'device'
  onGenerateStoreChoice: (to: 'cloud' | 'device') => void
  /**
   * What the reader's status strip used to say - a stalled run, a quota, a
   * book whose audio is held in another browser - when the page no longer
   * has a strip to say it in.
   */
  alerts?: ReactNode
  /** The client-side fit preview for a first cloud run - see SynthesisPanel's estimate. */
  cloudEstimateBytes: number
  /** Set when reserving ahead of a cloud run answered 409 quota - the band's own refusal line. */
  generateFitError: { needed: number; free: number } | null
  /** The cloud is full: a move up was refused for want of room. Opens the limit sheet. */
  onCloudFull?: () => void
  /** Task 16B: the transfer roll's lines - every passage with generated audio, in chunk order, from the manifest. */
  transferLines: RollLine[]
  /** Task 16B: the transfer panel's chapter breadcrumb source. */
  transferChapters: Chapter[]
  /** Fix round 2: this book's live reservation kind ('move-to-cloud' | 'generate-to-cloud'), from the same GET /api/storage read - null when there is none. Tells the transfer panel whether an 'up' transfer is a real move Cancel can act on. */
  bookReservationKind: string | null
  /** T16C: "Resuming · N passages left" - set once by the seed effect, cleared once the queue is reporting for real again. Null the rest of the time. */
  resumingLeft: number | null
}) {
  const t = useTranslations('synthesis')
  const format = useFormatter()
  const device = useDeviceSpecs(open, voiceModelCost(voiceId))
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  // Counts visits, so "Manage audio" mounts fresh on each one: the sheet
  // stays mounted while closed (see above), and an armed "Delete
  // permanently" must never be waiting on the next visit.
  const [visit, setVisit] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setVisit((v) => v + 1)
  }

  // The danger zone folds away again on every close. Left open, the next
  // visit to the studio would land on a delete control - possibly one
  // already armed at "Delete permanently" from last time.
  const close = () => onClose()

  // Closes when THIS book's run is actually making audio - not when Start
  // is pressed, and not while the voice is still downloading or loading. A
  // start can still be refused or fail before then (wrong device, no cloud
  // reservation, a download that drops), and the reason is shown here, so
  // closing early would hide the one thing the reader needs to read - and
  // the download, the slowest part of a first run, would happen out of
  // sight. Opening the Studio onto a run already making audio (from the
  // dock) is not a start, so it stays open; another book's run is not this
  // one's.
  const startedHere = useRunStore((s) => s.bookId === bookId && s.phase === 'generating')
  const wasStartedHere = useRef(startedHere)
  useEffect(() => {
    if (open && startedHere && !wasStartedHere.current) close()
    wasStartedHere.current = startedHere
    // close only wraps setState and the onClose prop; the transition of
    // startedHere or open is the whole trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startedHere])

  const pace = useRunPace(bookId)
  const modelProgress = useRunStore((s) => (s.bookId === bookId && s.phase !== 'idle' ? s.modelProgress : null))
  const preparingPhase = useRunStore((s) => s.bookId === bookId && s.phase === 'preparing')

  if (!opened) return null

  const pct = madePercent(ready, total)
  // "0% made" over audio you can play reads as nothing made.
  const pctLabel = pct === 0 && ready > 0 ? t('studio.underOnePercent') : format.number(pct / 100, { style: 'percent' })
  const state = studioState({ ready, total, running })
  // Nothing is claimed until this browser has said what it holds: before
  // that, a book whose audio lives here counts 0, and Set up would flash up
  // for a book that is half made.
  // A failed check settles too, onto Set up: waiting on it forever left
  // the reader with nothing to press.
  const settled = presence !== null || presenceChecked || ready > 0 || running
  const firstRun = presence?.kind === 'no-audio'
  const voiceName = voices.find((v) => v.id === voiceId)?.name ?? voiceId
  // Null until the storage read says where this book lives: a guess from
  // the default choice once showed "In your account" for a book kept here.
  const kept =
    bookHome === null
      ? null
      : bookHome === 'cloud'
        ? t('studio.keptCloud')
        : bookDeviceLabel
          ? t('studio.keptIn', { label: bookDeviceLabel })
          : t('studio.keptDevice')
  const facts: [string, string][] = kept
    ? [[t('studio.factVoice'), voiceName], [t('studio.factKept'), kept]]
    : [[t('studio.factVoice'), voiceName]]
  const startBlocked = deviceBlockedReason ?? generateDisabledReason ?? (generateDisabled ? t('studio.cannotStore') : null)
  const accountDisabledReason =
    generateFitError || (cloudUsage && cloudEstimateBytes > cloudUsage.freeBytes)
      ? t('studio.needsAbout', {
          needed: formatBytes(generateFitError?.needed ?? cloudEstimateBytes),
          free: formatBytes(generateFitError?.free ?? cloudUsage?.freeBytes ?? 0),
        })
      : null
  const preparing = running && preparingPhase
  const progressLine = preparing
    ? modelLine(voiceName, modelProgress, voiceModelCost(voiceId).sizeMb, t)
    : pace.leftMs !== null
        ? t('studio.timeLeft', { duration: formatMinutes(pace.leftMs) })
        : t('studio.workingOut')
  // Through context, not cloneElement: the node is made by the book page,
  // a server component, so it arrives as a lazy reference rather than an
  // element. isValidElement said no, the emphasis was never applied, and
  // the element inside kept the server's mark that it sits in a list, which
  // React reported as a missing key under OptionGroup.
  const exportAs = (emphasis: 'primary' | 'secondary') =>
    exportNode ? <ExportEmphasis.Provider value={emphasis}>{exportNode}</ExportEmphasis.Provider> : null

  if (unnarratable) {
    return (
      <Sheet open={open} onClose={close} title={t('studio.title')}>
        <StudioHeader title={bookTitle} line="" />
        <p className="mt-4 font-text text-[0.9375rem] leading-relaxed text-ink-soft">{unnarratable}</p>
        {deleteBookNode ? <div className="mt-6">{deleteBookNode}</div> : null}
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onClose={close} title={state === 'setup' && settled ? t('studio.titleSetup') : t('studio.title')}>
      <StudioHeader
        title={bookTitle}
        // Said once: Making and Paused list the voice and place as facts below.
        line={state === 'ready' && settled ? [voiceName, kept].filter(Boolean).join(' · ') : ''}
      />

      {formatNote ? (
        <p className="mt-3 font-text text-[0.875rem] leading-relaxed text-ink-soft">{formatNote}</p>
      ) : null}

      {/* Anything that needs saying - audio held elsewhere, a quota, a
          stalled run - before the state's own content, one plain sentence
          and its fix each. */}
      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        <PresenceNotice
          presence={presence}
          generateDisabledReason={generateDisabledReason}
          onGenerate={onStart}
          onGenerateHereInstead={onGenerateHereInstead}
          onFreeThisBrowsersCopy={onFreeThisBrowsersCopy}
        />
        {alerts}
      </div>

      <div className="mt-5">
        {!settled ? (
          <p role="status" className="font-text text-[0.9375rem] text-ink-faint">
            {t('studio.checking')}
          </p>
        ) : state === 'setup' ? (
          <div className="flex flex-col gap-6">
            <div data-tour="studio-voice">
              <VoiceRows voices={voices} value={voiceId} onChange={onVoiceChange} providerId={providerId} />
            </div>
            {firstRun ? (
              <div data-tour="studio-storage">
              <StorageRows
                value={generateStoreChoice}
                onChange={onGenerateStoreChoice}
                accountLine={
                  cloudUsage
                    ? t('studio.accountLineOf', { size: formatBytes(cloudEstimateBytes), free: formatBytes(cloudUsage.freeBytes) })
                    : t('studio.accountLine', { size: formatBytes(cloudEstimateBytes) })
                }
                accountDisabledReason={accountDisabledReason}
              />
              </div>
            ) : null}
            <div>
              {deviceBlockedReason ? (
                <DeviceBlocked
                  reason={deviceBlockedReason}
                  specs={
                    <DeviceSpecs
                      specs={device?.specs ?? null}
                      assessment={device?.assessment ?? null}
                      isKokoro={providerId === 'kokoro'}
                      compute={voiceCompute(voiceId)}
                      modelCached={modelCached}
                      modelSizeLabel={modelSizeLabel}
                      blockedReason={deviceBlockedReason}
                    />
                  }
                />
              ) : (
                <button type="button" data-tour="studio-start" onClick={onStart} disabled={startBlocked !== null} className={PRIMARY}>
                  {t('studio.start')}
                </button>
              )}
              {startBlocked && !deviceBlockedReason ? (
                <p className="mt-2 font-text text-[0.875rem] leading-relaxed text-ink-soft">{startBlocked}</p>
              ) : null}
              <ul className="mt-3 flex flex-col gap-1.5 font-text text-[0.875rem] leading-relaxed text-ink-faint">
                <li>{t('studio.startsFromBeginning')}</li>
                {!modelCached && modelSizeLabel ? (
                  <li>{t('studio.firstTimeDownloads', { voice: voiceName, size: modelSizeLabel })}</li>
                ) : null}
                {handheld ? <li>{t('studio.keepAppOpen')}</li> : null}
              </ul>
            </div>
          </div>
        ) : state === 'making' ? (
          <div className="flex flex-col gap-5">
            <div data-tour="studio-progress">
              <Progress
                state="making"
                big={
                  preparing
                    ? { plain: modelProgress !== null && modelProgress < 1 ? t('studio.downloading') : t('studio.loading') }
                    : { figure: pctLabel }
                }
                pct={preparing && modelProgress !== null && modelProgress < 1 ? Math.round(modelProgress * 100) : pct}
                line={progressLine}
              />
            </div>
            <button type="button" data-tour="studio-stop" onClick={onStop} className={SECONDARY}>
              {t('studio.stop')}
            </button>
            <StudioFacts rows={facts} />
            <p className="font-text text-[0.875rem] leading-relaxed text-ink-faint">
              {t('studio.keepTabOpen')}
            </p>
          </div>
        ) : state === 'paused' ? (
          <div className="flex flex-col gap-5">
            <Progress
              state="paused"
              big={{ figure: pctLabel, words: t('studio.made') }}
              pct={pct}
              line={readyMs > 0 ? t('studio.readyToListen', { duration: formatMinutes(readyMs) }) : ''}
            />
            {startBlocked || generateFitError ? (
              <p role="status" className="font-text text-[0.875rem] leading-relaxed text-ink-soft">
                {startBlocked ??
                  t('studio.accountNeeds', {
                    needed: formatBytes(generateFitError!.needed),
                    free: formatBytes(generateFitError!.free),
                  })}
              </p>
            ) : null}
            <button type="button" onClick={onStart} disabled={startBlocked !== null} className={PRIMARY}>
              {t('studio.continueMaking')}
            </button>
            <StudioFacts rows={facts} />
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <Progress state="ready" pct={100} line={readyMs > 0 ? t('studio.ofListening', { duration: formatMinutes(readyMs) }) : ''} />
            {exportAs('primary')}
          </div>
        )}
      </div>

      {settled ? (
        <MoreOptions>
          {bookHome ? (
            <OptionGroup title={t('studio.moveOrBackUp')}>
              <WhereItLives
                bookId={bookId}
                bookTitle={bookTitle}
                userId={userId}
                home={bookHome}
                deviceLabel={bookDeviceLabel}
                usage={cloudUsage}
                deviceAudioBytes={deviceAudioBytes}
                lines={transferLines}
                chapters={transferChapters}
                reservationKind={bookReservationKind}
                resumingLeft={resumingLeft}
                presence={presence}
                running={running}
                onStopAndWait={onStopAndWait}
                onCloudFull={onCloudFull}
                // The Sheet stays mounted while closed: the roll must know
                // the difference, or it keeps ticking behind a closed dialog.
                studioOpen={open}
                onSettled={() => {
                  refreshPresence()
                  refreshStorage()
                }}
              />
            </OptionGroup>
          ) : null}
          {state !== 'setup' ? (
            <OptionGroup title={t('studio.groupVoice')}>
              {running ? (
                <p className="font-text text-[0.875rem] text-ink-soft">{t('studio.stopToChangeVoice')}</p>
              ) : (
                <>
                  <p className="mb-3 font-text text-[0.875rem] leading-relaxed text-ink-soft">
                    {t('studio.voicesKeepAudio')}
                  </p>
                  <VoiceRows voices={voices} value={voiceId} onChange={onVoiceChange} providerId={providerId} />
                </>
              )}
            </OptionGroup>
          ) : null}
          {state !== 'ready' && exportNode ? <OptionGroup title={t('studio.groupDownload')}>{exportAs('secondary')}</OptionGroup> : null}
          {narration ? (
            <OptionGroup title={t('studio.groupNarration')}>
              <NarrationRange bookId={narration.bookId} chapters={narration.chapters} />
            </OptionGroup>
          ) : null}
          {formattingNode ? <OptionGroup title={t('studio.groupFormatting')}>{formattingNode}</OptionGroup> : null}
          {manageAudioNode && ready > 0 ? (
            <OptionGroup title={t('studio.groupDeleteAudio')}>
              <div key={visit}>{manageAudioNode}</div>
            </OptionGroup>
          ) : null}
        </MoreOptions>
      ) : null}

      {/* Always here, never behind More options - and remounted on every
          visit, so it never reopens already armed. */}
      {deleteBookNode ? (
        <div key={visit} className={SECTION}>
          {deleteBookNode}
        </div>
      ) : null}
      <Tour name="studio" pending={tour} active={open && settled} inSheet />
    </Sheet>
  )
}

/** Why this device cannot make audio, in one sentence, with the details a tap away. */
function DeviceBlocked({ reason, specs }: { reason: string; specs: ReactNode }) {
  const t = useTranslations('synthesis')
  const [why, setWhy] = useState(false)
  return (
    <div>
      <p className="font-text text-[0.9375rem] leading-relaxed text-ink">{reason}</p>
      <button
        type="button"
        onClick={() => setWhy((w) => !w)}
        aria-expanded={why}
        className="mt-2 font-text text-[0.875rem] text-ink-soft underline decoration-rule-strong underline-offset-4 hover:text-ink"
      >
        {why ? t('studio.hideDetails') : t('studio.why')}
      </button>
      {why ? <div className="mt-3">{specs}</div> : null}
    </div>
  )
}

/**
 * §8's four ambient notices, from useAudioPresence(bookId) - the honest
 * reconciliation between what the server records and what this browser
 * holds, never what this browser last remembered about itself.
 *
 * Ruled-not-boxed (DESIGN.md): a 3px vertical mark in Cut orange for a
 * notice the reader can act on, Strong Rule for one that is purely
 * informational (uploading), never a tinted box around the sentence.
 */
function PresenceNotice({
  presence,
  generateDisabledReason,
  onGenerate,
  onGenerateHereInstead,
  onFreeThisBrowsersCopy,
}: {
  presence: Presence | null
  generateDisabledReason: string | null
  onGenerate: () => void
  onGenerateHereInstead: () => void
  onFreeThisBrowsersCopy: () => void
}) {
  const t = useTranslations('synthesis')
  if (!presence) return null

  const linkClass =
    'font-text font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-40'
  const mark = (tone: 'cut' | 'rule', children: ReactNode) => (
    <div className="m-fade mt-4 flex gap-3">
      <span aria-hidden className={`w-px shrink-0 ${tone === 'cut' ? 'bg-cut' : 'bg-rule-strong'}`} />
      <p role={tone === 'cut' ? 'alert' : undefined} className="text-sm leading-relaxed text-ink-soft">
        {children}
      </p>
    </div>
  )

  switch (presence.kind) {
    case 'missing-here':
      return mark(
        'cut',
        <>
          {t('studio.presence.missingHere')}{' '}
          <button
            type="button"
            onClick={onGenerate}
            disabled={generateDisabledReason !== null}
            data-tip={generateDisabledReason ?? undefined}
            className={linkClass}
          >
            {t('studio.presence.makeAgain')}
          </button>
        </>,
      )
    case 'elsewhere':
      return mark(
        'cut',
        <>
          {t('studio.presence.elsewhere', { label: presence.label ?? t('studio.presence.anotherBrowser') })}{' '}
          <button type="button" onClick={onGenerateHereInstead} className={linkClass}>
            {t('studio.presence.makeHere')}
          </button>
        </>,
      )
    case 'uploading':
      return mark(
        'rule',
        <>
          {/* P5-7: a generate-to-cloud reservation's `left` is not a
              meaningful count (it covers only the run's own chunks, not
              the whole book) - shown without one rather than printing a
              number that does not describe what is happening. */}
          {t('studio.presence.uploading', { label: presence.label ?? t('studio.presence.anotherBrowser') })}
        </>,
      )
    case 'stale-here':
      return mark(
        'cut',
        <>
          {presence.home === 'cloud'
            ? t('studio.presence.livesCloud')
            : t('studio.presence.livesIn', { label: presence.label ?? t('studio.presence.anotherBrowser') })}{' '}
          <button type="button" onClick={onFreeThisBrowsersCopy} className={linkClass}>
            {t('studio.presence.freeCopy')}
          </button>
        </>,
      )
    default:
      return null
  }
}

/** The kind of this book's live reservation per GET /api/storage, or null when there is none (or the read failed). */
async function liveReservationKind(bookId: string): Promise<string | null> {
  try {
    const res = await fetch('/api/storage', { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as { books: { id: string; reservation: { kind: string } | null }[] }
    return data.books.find((b) => b.id === bookId)?.reservation?.kind ?? null
  } catch {
    return null
  }
}

/**
 * I7 (final review): one sentence per refusal, naming its real cause for
 * the direction it happened in. 'incomplete-here' means opposite things
 * each way: going up, the server knows passages this browser no longer
 * holds (cleared, or evicted), and they have to be generated again before
 * the book can move; coming down, some passages were made in another
 * browser and never uploaded (P5-3's ruled copy).
 */
function moveOutcomeMessage(
  outcome: Extract<MoveOutcome, { ok: false }>,
  direction: 'up' | 'down',
  t: Translator,
): string {
  if (outcome.reason === 'quota') {
    return t('studio.move.quota', {
      needed: formatBytes(outcome.needed),
      free: formatBytes(outcome.free),
      short: formatBytes(Math.max(0, outcome.needed - outcome.free)),
    })
  }
  if (outcome.reason === 'incomplete-here') {
    return direction === 'down' ? t('studio.move.incompleteDown') : t('studio.move.incompleteUp')
  }
  return outcome.message
}

type MoveState =
  | { phase: 'idle' }
  | { phase: 'confirming' }
  /**
   * Finding 1 (Task 16A review) and Fix round 1, issue 2: every non-fitting
   * outcome used to print in plain text with no series-colour mark - and
   * the first fix over-corrected by marking ALL of them. `tone` now
   * follows DESIGN.md and spec §12 precisely: Cut orange for a recoverable
   * notice (busy, wrong-device, server-full - the move can be retried, or
   * is simply waiting on something), Failed Crimson only for
   * `reason === 'failed'` (an attempt that actually failed), and 'none'
   * for `quota`/`incomplete-here` - spec §12 says plainly "not fitting is
   * not a failure: it is drawn, and stated in ink," so those two print
   * with no mark at all, the same as the band's own refusal line.
   */
  | { phase: 'error'; message: string; canCancel: boolean; tone: 'cut' | 'failed' | 'none' }

/** How long the transfer panel keeps showing "In the cloud…"/"On this device…" before it leaves (spec §12: "Done: ... then the panel leaves through usePresence"). */
const DONE_HOLD_MS = 2400

/**
 * "Where it lives" (spec §12): the home glyph and name, the StorageBand,
 * and either the one move action (idle) or the real transfer panel and
 * roll (Task 16B) while a move is running.
 */
function WhereItLives({
  bookId,
  bookTitle,
  userId,
  home,
  deviceLabel,
  usage,
  deviceAudioBytes,
  lines,
  chapters,
  reservationKind,
  studioOpen,
  onSettled,
  resumingLeft,
  presence,
  running,
  onStopAndWait,
  onCloudFull,
}: {
  bookId: string
  /** Task 16b: AudioBackup's downloaded filename and the mismatch refusal's own copy. */
  bookTitle: string
  userId?: string
  home: 'cloud' | 'device'
  deviceLabel: string | null
  usage: CloudUsage | null
  deviceAudioBytes: number | null
  lines: RollLine[]
  chapters: Chapter[]
  /** Fix round 2: null when this book has no live reservation. */
  reservationKind: string | null
  /** T16C: "Resuming · N passages left" - see SynthesisPanel's own comment. */
  resumingLeft: number | null
  /** Fix round 1, issue 5: whether the Studio sheet is actually open, not merely mounted - the transfer roll only ticks while this AND the tab are visible. */
  studioOpen: boolean
  onSettled: () => void
  /** A move up was refused for want of cloud room: the limit sheet is the way to act on it. */
  onCloudFull?: () => void
  /** Task 16b: AudioBackup's own honest reconciliation - same value the presence notices above read. */
  presence: Presence | null
  /** Task 16b, R-B2: a generation run for this book is active in this tab. */
  running: boolean
  /** I5: stops this tab's run and resolves once it has actually ended. */
  onStopAndWait: () => Promise<void>
}) {
  const t = useTranslations('synthesis')
  const [state, setState] = useState<MoveState>({ phase: 'idle' })
  // Minor (final review): the confirm button had no in-flight state - a
  // double click started a second move whose 'busy' outcome surfaced after
  // the first one had already succeeded.
  const [submitting, setSubmitting] = useState(false)
  // I5: "Keep it on this device" in flight, and why it did not go ahead.
  const [keeping, setKeeping] = useState(false)
  // The guards themselves are refs, not the state above: a double press
  // lands before React has re-rendered the disabled attribute.
  const inFlightRef = useRef(false)
  const [choiceMessage, setChoiceMessage] = useState<string | null>(null)
  const confirmArea = usePresence<HTMLDivElement>(state.phase !== 'idle', { direction: 'up' })
  const transfer = useTransferStore((s) => s.byBook[bookId])
  const isTransferring = Boolean(transfer && transfer.status !== 'done')
  // Fix round 1, issue 3: Cancel calls transferStore.clear(), which removes
  // this book's entry SYNCHRONOUSLY - the very next render sees `transfer`
  // as undefined. Rendering straight off `transfer` would drop the panel
  // at once instead of fading it out: `transferPresence.mounted` stays
  // true for the exit, but the `&& transfer` guard below would already be
  // false, so there would be nothing left to animate. This keeps the last
  // real snapshot around for exactly that window.
  const lastTransferRef = useRef<typeof transfer>(undefined)
  if (transfer) lastTransferRef.current = transfer
  const transferSnapshot = transfer ?? lastTransferRef.current
  // A download's Cancel (Task 16B): there is no reservation to DELETE going
  // this direction (§5 has none), so stopping means aborting the fetches
  // moveToDevice is making. Also reused by "Keep it on this device" (§6),
  // which starts a fresh download of its own.
  const moveAbortRef = useRef<AbortController | null>(null)
  // Set just before an in-flight moveToDevice is aborted, so its own
  // outcome handling (below) can tell an intentional Cancel apart from a
  // real failure and quietly clear the transfer rather than show an error
  // for something the reader asked for.
  const cancellingRef = useRef(false)

  // The transfer panel stays visible a beat after `status` reaches 'done' -
  // long enough to read "In the cloud…"/"On this device…" - then closes
  // through usePresence, same as everything else in this drawer that
  // leaves rather than vanishes.
  const [doneHolding, setDoneHolding] = useState(false)
  useEffect(() => {
    if (transfer?.status !== 'done') {
      setDoneHolding(false)
      return
    }
    setDoneHolding(true)
    const id = setTimeout(() => setDoneHolding(false), DONE_HOLD_MS)
    return () => clearTimeout(id)
  }, [transfer?.status])
  const transferOpen = Boolean(transfer) && (transfer!.status !== 'done' || doneHolding)
  const transferPresence = usePresence<HTMLDivElement>(transferOpen, { direction: 'fade' })

  const previewBytes = home === 'device' ? (deviceAudioBytes ?? undefined) : undefined
  const canMove = !(home === 'device' && (presence?.kind === 'elsewhere' || presence?.kind === 'stale-here'))
  const fits = !usage || !previewBytes || previewBytes <= usage.freeBytes

  /**
   * Fix round 2: the actual DELETE-and-drain now lives in
   * `cancelMoveToCloud` (lib/audio/moves.ts), which only ever acts when
   * the book's live reservation is really a move-to-cloud one - see its
   * own doc comment for the data-loss bug this closes (the old inline
   * version here dequeued a generate-to-cloud run's own in-flight
   * passages too). This wrapper is just the UI-side bookkeeping around it.
   */
  async function cancelMove() {
    const outcome = await cancelMoveToCloud(bookId, userId ?? '')
    onSettled()
    // Only clear the transfer state on an actual cancel: a failed DELETE,
    // or "there was never a move to cancel" (the reservation-kind guard in
    // TransferPanel should already have hidden this button for that case,
    // but cancelMoveToCloud's own check is the real guard - defence in
    // depth, not merely a UI convenience), must leave whatever is actually
    // still running exactly as it was.
    if (outcome.ok) {
      useTransferStore.getState().clear(bookId)
    }
    setState({ phase: 'idle' })
  }

  /**
   * TransferPanel's Cancel while a download is running. I4 (final review):
   * the flag is set only when there is a download to abort - set with no
   * controller, it outlived the click and silently swallowed the NEXT real
   * failure as if it were a cancel.
   */
  function cancelDownload() {
    const controller = moveAbortRef.current
    if (!controller) {
      dismissTransfer()
      return
    }
    cancellingRef.current = true
    controller.abort()
  }

  /**
   * I4: a stopped transfer with nothing left to abort - a failed download,
   * or an upload the queue blocked - is put away, and the ordinary move
   * action (the retry) comes back in its place.
   */
  function dismissTransfer() {
    useTransferStore.getState().clear(bookId)
    setChoiceMessage(null)
    setState({ phase: 'idle' })
  }

  /**
   * §6's second choice: bring the uploaded part down rather than free space.
   * I5 (final review): reservation-exceeded stops the upload queue, not the
   * run - its heartbeat kept moveToDevice refusing with "Stop generating
   * first", and the refusal was dropped, so the click did nothing visible.
   * The run is stopped first (the Studio's own Stop), and any outcome that
   * is not a success is printed under the two choices.
   */
  async function keepOnDevice() {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setKeeping(true)
    setChoiceMessage(null)
    cancellingRef.current = false
    try {
      if (running) await onStopAndWait()
      const controller = new AbortController()
      moveAbortRef.current = controller
      const outcome = await moveToDevice(bookId, () => {}, controller.signal)
      moveAbortRef.current = null
      onSettled()
      // Same intentional-cancel handling as confirm(): the reader can still
      // press Cancel on THIS download once it starts.
      if (cancellingRef.current) {
        cancellingRef.current = false
        if (!outcome.ok) {
          useTransferStore.getState().clear(bookId)
          setState({ phase: 'idle' })
        }
        return
      }
      // A download that began and then failed reports through its own
      // transfer entry (the panel shows it, with Dismiss); a refusal before
      // it began leaves the reservation-exceeded panel up, so it is said
      // there.
      if (!outcome.ok) setChoiceMessage(moveOutcomeMessage(outcome, 'down', t))
    } finally {
      moveAbortRef.current = null
      inFlightRef.current = false
      setKeeping(false)
    }
  }

  async function confirm() {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setSubmitting(true)
    try {
      await runConfirm()
    } finally {
      inFlightRef.current = false
      setSubmitting(false)
    }
  }

  async function runConfirm() {
    cancellingRef.current = false
    setChoiceMessage(null)
    let outcome: MoveOutcome
    if (home === 'device') {
      outcome = await moveToCloud(bookId, userId ?? '', lines.map((l) => l.chunkId))
    } else {
      const controller = new AbortController()
      moveAbortRef.current = controller
      outcome = await moveToDevice(bookId, () => {}, controller.signal)
      moveAbortRef.current = null
    }
    onSettled()
    if (cancellingRef.current) {
      cancellingRef.current = false
      // A late abort() after the download had already finished does
      // nothing - the move still succeeded, and falls through to the
      // ordinary `outcome.ok` branch below rather than being treated as a
      // cancellation that never happened.
      if (!outcome.ok) {
        useTransferStore.getState().clear(bookId)
        setState({ phase: 'idle' })
        return
      }
    }
    if (outcome.ok) {
      setState({ phase: 'idle' })
      return
    }
    const direction = home === 'device' ? 'up' : 'down'
    if (outcome.reason === 'quota' || outcome.reason === 'incomplete-here') {
      // Fix round 1, issue 2: no mark at all - "not fitting is not a
      // failure, it is drawn, and stated in ink" (spec §12) - the same
      // refusal line the band itself prints, not a notice. incomplete-here
      // likewise: a fact about what is where, not a recoverable notice.
      setState({ phase: 'error', message: moveOutcomeMessage(outcome, direction, t), canCancel: false, tone: 'none' })
      if (outcome.reason === 'quota' && direction === 'up') onCloudFull?.()
      return
    }
    // P5-2: 'busy' or 'failed' may have left the book's one reservation slot
    // occupied (a crash after reserve(), a retry that raced itself) -
    // re-checked rather than assumed, so Cancel never sits beside an
    // outcome that never reserved anything. Minor (final review): and only
    // for a move-to-cloud reservation - cancelMoveToCloud refuses every
    // other kind, so for a generate run's (or another device's) reservation
    // "Cancel the move" was a button that did nothing.
    const canCancel = (await liveReservationKind(bookId)) === 'move-to-cloud'
    // Finding 1: only 'failed' is an attempt that failed (Failed Crimson);
    // 'busy', 'wrong-device', 'server-full' and 'no-room-here' are all
    // recoverable notices (Cut orange) - the move can be retried, or is
    // simply waiting its turn.
    setState({ phase: 'error', message: outcome.message, canCancel, tone: outcome.reason === 'failed' ? 'failed' : 'cut' })
  }

  return (
    <section>
      {/* Where the book is kept is already a fact above. The account's space
          is shown standing only for a book kept there; a book on this
          device sees it in the move's own confirmation, where it means
          something. */}
      {usage && home === 'cloud' ? (
        <div className="mb-4">
          <StorageBand usage={usage} moving={isTransferring && transfer?.direction === 'up'} />
        </div>
      ) : null}

      {transferPresence.mounted && transferSnapshot ? (
        <div ref={transferPresence.ref} className="m-fade">
          <TransferPanel
            transfer={transferSnapshot}
            lines={lines}
            chapters={chapters}
            showDone={transferSnapshot.status === 'done'}
            active={studioOpen}
            reservationKind={reservationKind}
            resumingLeft={resumingLeft}
            onCancel={transferSnapshot.direction === 'up' ? () => void cancelMove() : cancelDownload}
            onDismiss={dismissTransfer}
            onKeepOnDevice={() => void keepOnDevice()}
            keepingOnDevice={keeping}
            choiceMessage={choiceMessage}
          />
        </div>
      ) : (
        <div>
          {/* Minor (final review): not offered when this browser is not the
              device home - a move to the cloud can only come from the
              device holding the book, so from here it always failed with
              wrong-device. */}
          {state.phase === 'idle' && canMove ? (
            <button
              type="button"
              onClick={() => setState({ phase: 'confirming' })}
              className="press inline-flex h-9 items-center rounded-control border border-rule-strong px-3 font-text text-[0.9375rem] text-ink hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
            >
              {home === 'device' ? t('studio.move.toCloud') : t('studio.move.toDevice')}
            </button>
          ) : null}
          {confirmArea.mounted ? (
            <div ref={confirmArea.ref} className="m-rise mt-3">
              {state.phase === 'confirming' ? (
                <>
                  {home === 'device' && usage ? (
                    <div className="mb-3">
                      <StorageBand usage={usage} previewBytes={previewBytes} />
                    </div>
                  ) : null}
                  <p className="max-w-[52ch] text-sm leading-relaxed text-ink-soft">
                    {home === 'device' ? t('studio.move.confirmToCloud') : t('studio.move.confirmToDevice')}
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void confirm()}
                      disabled={!fits || submitting}
                      className="press inline-flex h-9 items-center gap-2 rounded-control bg-ink px-3.5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                    >
                      {submitting ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
                      {submitting
                        ? t('studio.move.starting')
                        : home === 'device'
                          ? t('studio.move.toCloud')
                          : t('studio.move.toDevice')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setState({ phase: 'idle' })}
                      disabled={submitting}
                      className="press inline-flex h-9 items-center rounded-control px-3 font-text text-[0.9375rem] text-ink-soft hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {t('studio.move.neverMind')}
                    </button>
                  </div>
                </>
              ) : state.phase === 'error' ? (
                // Finding 1 (Task 16A review) + Fix round 1, issue 2: the
                // same 3px-mark convention the presence notices use above -
                // Failed Crimson only for an attempt that actually failed,
                // Cut orange for a recoverable notice (busy, wrong-device,
                // server-full), and NO mark at all for quota/incomplete-
                // here (spec §12: not fitting is drawn and stated in ink,
                // not flagged as a notice).
                <div className="flex gap-3">
                  {state.tone !== 'none' ? (
                    <span aria-hidden className={`w-px shrink-0 ${state.tone === 'failed' ? 'bg-failed' : 'bg-cut'}`} />
                  ) : null}
                  <div>
                    <p role="alert" className="max-w-[52ch] text-sm leading-relaxed text-ink-soft">
                      {state.message}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <button
                        type="button"
                        onClick={() => setState({ phase: 'idle' })}
                        className="font-text text-[0.9375rem] text-ink-soft underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink hover:text-ink"
                      >
                        {t('studio.move.dismiss')}
                      </button>
                      {state.canCancel ? (
                        <button
                          type="button"
                          onClick={() => void cancelMove()}
                          className="font-text text-[0.9375rem] font-semibold text-ink underline decoration-rule-strong underline-offset-4 transition-colors hover:decoration-ink"
                        >
                          {t('studio.move.cancel')}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* Task 16b: the backup/restore escape hatch, device books only - a
          cloud book's audio already has a server copy. I8 (final review):
          mounted for 'stale-here' too. A restore onto a browser that is not
          the home writes the slices first and claims the home last; if that
          claim fails, this browser now holds copies of a book homed
          elsewhere, presence turns 'stale-here', and unmounting here left
          "Free this browser's copy" - which deletes what was just restored -
          as the only action on screen. AudioBackup itself shows only
          Restore (and the claim retry) there, never Save. */}
      {home === 'device' && presence ? (
        <AudioBackup
          bookId={bookId}
          bookTitle={bookTitle}
          presence={presence}
          bookDeviceLabel={deviceLabel}
          running={running}
          transferActive={isTransferring}
          onRestored={onSettled}
        />
      ) : null}
    </section>
  )
}

/**
 * What the voice model is doing before the first passage, in one line.
 * Download progress arrives as a fraction; the size is the catalogue's, so
 * "12 of 63 MB" can be said without waiting on the response's headers. At
 * 1 the bytes are here (or were cached all along) and the model is being
 * started, which takes a second or two of its own.
 */
export function modelLine(voiceName: string, progress: number | null, sizeMb: number, t: Translator): string {
  if (progress === null) return t('studio.modelGetting', { voice: voiceName })
  if (progress >= 1) return t('studio.modelLoading', { voice: voiceName })
  const got = Math.round(progress * sizeMb)
  return t('studio.modelDownloading', { voice: voiceName, got, size: sizeMb, percent: Math.round(progress * 100) })
}
