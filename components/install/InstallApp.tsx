'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { Check, Download, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { installContext, type InstallPlatform } from '@/lib/install/install-context'
import {
  captureInstallEvents,
  getInstallEnv,
  getInstallState,
  promptInstall,
  subscribeInstall,
} from '@/lib/install/install-store'
import { MENU_ROW } from '@/components/chrome/menu-row'
import { BRAND } from '@/lib/brand'

/** Listens at the app root so the browser's one offer is not missed. Renders nothing. */
export function InstallCapture() {
  useEffect(() => captureInstallEvents(), [])
  return null
}

export type InstallVariant = 'row' | 'icon' | 'link' | 'section'

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

const TRIGGER: Record<Exclude<InstallVariant, 'section'>, string> = {
  row: MENU_ROW,
  icon: `press grid h-8 w-8 place-items-center rounded-control text-ink-soft hover:bg-ground-sunk hover:text-ink ${FOCUS}`,
  link: `hidden sm:inline font-text text-[0.9375rem] text-ink-soft transition-colors hover:text-ink ${FOCUS}`,
}

const BUTTON = `press inline-flex h-8 items-center rounded-control px-3.5 font-text text-[0.875rem] disabled:opacity-50 ${FOCUS}`

const TABS: { id: InstallPlatform }[] = [{ id: 'iphone' }, { id: 'android' }, { id: 'laptop' }]

// The browsers' own words for the menu items, as of their current releases.
const STEPS: Record<Exclude<InstallPlatform, 'laptop'>, string[]> = {
  iphone: ['share', 'addToHome', 'add'],
  android: ['menu', 'install', 'confirm'],
}

const noSubscribe = () => () => {}

function useInstall() {
  const state = useSyncExternalStore(subscribeInstall, getInstallState, getInstallState)
  // Null on the server and during hydration: the server cannot know the
  // browser, and every entry waits for it rather than flashing a wrong one.
  const env = useSyncExternalStore(noSubscribe, getInstallEnv, () => null)
  if (!env) return null
  return {
    // Open inside the installed app: nothing to offer an entry for.
    inApp: env.standalone,
    ctx: installContext(
      env.userAgent,
      env.standalone || state.installedHere,
      state.prompt !== null,
      env.maxTouchPoints,
    ),
  }
}

/**
 * "Install app", in four shapes that all open the same dialog: a row in the
 * phone's More menu, an icon in the laptop's running head, a quiet link in
 * the landing nav, and a section of Settings.
 *
 * The dialog installs in one tap where the browser has offered to
 * (`beforeinstallprompt`), and otherwise teaches the browser's own menu. It
 * never promises more than installing gives: the app opens in its own window
 * and sits on the home screen or dock. It does not keep generating when the
 * app is in the background - no web app can.
 */
export function InstallApp({ variant }: { variant: InstallVariant }) {
  const t = useTranslations('misc')
  const install = useInstall()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [tab, setTab] = useState<InstallPlatform | null>(null)
  const [busy, setBusy] = useState(false)

  if (!install) return null
  const { ctx, inApp } = install
  // Inside the installed app the entry has nothing left to offer, except in
  // Settings, where it says so.
  if (inApp && variant !== 'section') return null

  const shown = tab ?? ctx.platform

  function open() {
    // Preselect what the browser looks like; the tabs stay switchable.
    setTab(null)
    dialog.current?.showModal()
  }

  async function installNow() {
    setBusy(true)
    try {
      await promptInstall()
    } finally {
      setBusy(false)
    }
  }

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const at = TABS.findIndex((entry) => entry.id === shown)
    const next = TABS[(at + step + TABS.length) % TABS.length].id
    setTab(next)
    requestAnimationFrame(() => document.getElementById(`${titleId}-${next}`)?.focus())
  }

  const trigger =
    variant === 'section' ? (
      ctx.installed ? (
        <p className="flex items-center gap-2 text-[15px] leading-relaxed text-ink">
          <Check aria-hidden className="h-4 w-4 shrink-0 text-ready" />
          {t('install.installed')}
        </p>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={open}
          className="press inline-flex h-9 items-center gap-2 rounded-control border border-rule-strong px-3.5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk"
        >
          <Download aria-hidden className="h-4 w-4" />
          {t('install.action')}
        </button>
      )
    ) : (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={variant === 'icon' ? t('install.action') : undefined}
        data-tip={variant === 'icon' ? t('install.action') : undefined}
        onClick={open}
        className={TRIGGER[variant]}
      >
        {variant === 'link' ? (
          t('install.short')
        ) : (
          <>
            <Download aria-hidden className="h-4 w-4" />
            {variant === 'row' ? t('install.action') : null}
          </>
        )}
      </button>
    )

  return (
    // A click inside is never "a choice made in the menu": a menu's own
    // handlers must not treat a press inside this dialog as a choice made
    // in the menu and close it out from under the press. (SignOutConfirm
    // does the same.) display: contents so the wrapper adds no box of its own.
    <div className={variant === 'section' ? undefined : 'contents'} onClick={(e) => e.stopPropagation()}>
      {trigger}
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          // The backdrop is the dialog element itself.
          if (e.target === dialog.current) dialog.current?.close()
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-float border border-rule bg-ground p-5 text-ink shadow-float backdrop:bg-black/40"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="font-text text-lg font-semibold">
            {t('install.title', { name: BRAND.name })}
          </h2>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label={t('install.close')}
            className={`press -mr-1.5 -mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-control text-ink-faint hover:bg-ground-sunk hover:text-ink ${FOCUS}`}
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>

        {ctx.installed ? (
          <p role="status" className="mt-3 flex items-center gap-2 text-sm leading-relaxed text-ink">
            <Check aria-hidden className="h-4 w-4 shrink-0 text-ready" />
            {t('install.installed')}
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              {t('install.intro')}
            </p>

            {ctx.canPromptInstall ? (
              <button
                type="button"
                onClick={() => void installNow()}
                disabled={busy}
                className={`${BUTTON} mt-4 bg-ink font-semibold text-ground hover:opacity-90`}
              >
                {t('install.now')}
              </button>
            ) : (
              <p className="mt-4 text-sm leading-relaxed text-ink">
                {t('install.fromMenu')}
              </p>
            )}

            <div role="tablist" aria-label={t('install.howLabel')} className="mt-4 flex gap-1 border-b border-rule">
              {TABS.map((entry) => (
                <button
                  key={entry.id}
                  id={`${titleId}-${entry.id}`}
                  type="button"
                  role="tab"
                  aria-selected={shown === entry.id}
                  aria-controls={`${titleId}-panel`}
                  tabIndex={shown === entry.id ? 0 : -1}
                  onClick={() => setTab(entry.id)}
                  onKeyDown={onTabKey}
                  className={`press -mb-px border-b-2 px-3 py-2 font-text text-[0.875rem] ${FOCUS} ${
                    shown === entry.id
                      ? 'border-ink font-semibold text-ink'
                      : 'border-transparent text-ink-soft hover:text-ink'
                  }`}
                >
                  {t(`install.tabs.${entry.id}`)}
                </button>
              ))}
            </div>
            <div
              id={`${titleId}-panel`}
              role="tabpanel"
              aria-labelledby={`${titleId}-${shown}`}
              className="pt-3 text-sm leading-relaxed text-ink-soft"
            >
              {shown === 'iphone' && ctx.openInSafari ? (
                <p className="mb-2 text-ink">
                  {t('install.safariOnly')}
                </p>
              ) : null}
              {shown === 'laptop' ? <LaptopSteps /> : <Steps platform={shown} />}
            </div>
          </>
        )}
      </dialog>
    </div>
  )
}

function Steps({ platform }: { platform: Exclude<InstallPlatform, 'laptop'> }) {
  const t = useTranslations('misc')
  return (
    <>
      <p className="mb-1 text-ink">{t(`install.steps.${platform}.lead`)}</p>
      <ol className="list-decimal space-y-1 pl-5">
        {STEPS[platform].map((s) => (
          <li key={s}>{t(`install.steps.${platform}.${s}`)}</li>
        ))}
      </ol>
    </>
  )
}

function LaptopSteps() {
  const t = useTranslations('misc')
  return (
    <dl className="space-y-2">
      <div>
        <dt className="font-semibold text-ink">Chrome</dt>
        <dd>{t('install.laptop.chrome')}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink">Edge</dt>
        <dd>{t('install.laptop.edge')}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink">{t('install.laptop.safariName')}</dt>
        <dd>{t('install.laptop.safari')}</dd>
      </div>
      <div>
        <dt className="font-semibold text-ink">Firefox</dt>
        <dd>{t('install.laptop.firefox')}</dd>
      </div>
    </dl>
  )
}
