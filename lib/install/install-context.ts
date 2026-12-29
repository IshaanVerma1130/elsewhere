/**
 * What this browser can do about installing the app, from what it tells us.
 *
 * A hint, never a gate: the install guide's tabs are always switchable, so a
 * wrong guess costs one tap. Pure so the table of user agents it has to get
 * right can be tested without a browser.
 */
export type InstallPlatform = 'iphone' | 'android' | 'laptop'

export type InstallContext = {
  /** Which tab of the guide to open on. */
  platform: InstallPlatform
  /** The browser fired `beforeinstallprompt`, so "Install now" can work. */
  canPromptInstall: boolean
  /** Running as the installed app already. */
  installed: boolean
  /**
   * On an iPhone or iPad, in something other than Safari - another browser,
   * or the browser inside Facebook, Instagram, Google's app and the like.
   * Add to Home Screen is Safari's, so the guide has to say so first.
   */
  openInSafari: boolean
}

// Browsers and apps that put their own name in the user agent on iOS. Every
// iOS browser is WebKit underneath, so "Safari" in the string proves nothing.
const IOS_NOT_SAFARI =
  /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|MicroMessenger|LinkedInApp|Pinterest|TikTok|musical_ly/i

/**
 * Whether this is an iPad. iPadOS asks for desktop sites by default and then
 * calls itself a Mac; the only tell is a touch screen, which no Mac has.
 */
export function isIPad(userAgent: string, maxTouchPoints = 0): boolean {
  return /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
}

export function installContext(
  userAgent: string,
  standalone: boolean,
  hasPrompt: boolean,
  /** Tells an iPad calling itself a Mac from a Mac (isIPad). */
  maxTouchPoints = 0,
): InstallContext {
  const ios = /iPhone|iPod/.test(userAgent) || isIPad(userAgent, maxTouchPoints)
  const android = /Android/.test(userAgent)

  const platform: InstallPlatform = ios ? 'iphone' : android ? 'android' : 'laptop'
  // Safari proper says both "Version/x" and "Safari/x"; a web view says
  // neither or only one.
  const safari = /Version\/[\d.]+/.test(userAgent) && /Safari\//.test(userAgent) && !IOS_NOT_SAFARI.test(userAgent)

  return {
    platform,
    canPromptInstall: hasPrompt && !standalone,
    installed: standalone,
    openInSafari: ios && !safari && !standalone,
  }
}

/** What the page itself can read about how it is being shown. */
export type InstallEnv = { userAgent: string; standalone: boolean; maxTouchPoints: number }

export function readInstallEnv(): InstallEnv {
  const nav = navigator as Navigator & { standalone?: boolean }
  const display = (mode: string) => window.matchMedia?.(`(display-mode: ${mode})`).matches ?? false
  return {
    userAgent: nav.userAgent,
    // iOS has its own flag; everyone else answers the display-mode query.
    standalone: nav.standalone === true || display('standalone') || display('minimal-ui'),
    maxTouchPoints: nav.maxTouchPoints ?? 0,
  }
}
