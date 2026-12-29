import { describe, it, expect } from 'vitest'
import { installContext } from '../install-context'

const UA = {
  iosSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iosChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1',
  iosInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0',
  // iPadOS asks for the desktop site and says it is a Mac.
  iPadSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
}

describe('installContext', () => {
  // The button appears only where the browser fired beforeinstallprompt, and
  // where it did not (every iOS browser) the guide is all there is: a button
  // that did nothing would be worse than none. iOS adds Share > Add to Home
  // Screen only in Safari, so anything else on an iPhone is told to switch.
  it.each([
    // [name, userAgent, standalone, hasPrompt, touch, expected]
    ['installed app', UA.windowsChrome, true, false, 0, { installed: true, canPromptInstall: false }],
    ['installed, even if the browser still holds an offer', UA.windowsChrome, true, true, 0, { installed: true, canPromptInstall: false }],
    ['iPhone Safari: guide, no button', UA.iosSafari, false, false, 5, { platform: 'iphone', canPromptInstall: false, openInSafari: false }],
    ['iPad asking for the desktop site', UA.iPadSafari, false, false, 5, { platform: 'iphone', openInSafari: false }],
    ['iPhone Chrome: open in Safari', UA.iosChrome, false, false, 5, { platform: 'iphone', openInSafari: true }],
    ['iPhone in-app browser: open in Safari', UA.iosInstagram, false, false, 5, { platform: 'iphone', openInSafari: true }],
    ['Android Chrome with the offer: button', UA.androidChrome, false, true, 5, { platform: 'android', canPromptInstall: true }],
    ['laptop Chrome with the offer: button', UA.windowsChrome, false, true, 0, { platform: 'laptop', canPromptInstall: true }],
    ['laptop without the offer: guide only', UA.windowsChrome, false, false, 0, { platform: 'laptop', canPromptInstall: false }],
  ])('%s', (_name, ua, standalone, hasPrompt, touch, expected) => {
    expect(installContext(ua, standalone, hasPrompt, touch)).toMatchObject(expected)
  })
})
