/**
 * Error classes shared between lib/storage/quota.ts and lib/storage/home.ts.
 *
 * Neither of those two modules defines these: quota.ts needs
 * WrongDeviceError (a move must come from the book's own device - I4) and
 * home.ts needs ReservationBusyError (a reset must not race a live
 * reservation) - each was previously imported from the OTHER module, which
 * made them import each other. Living here instead (residual review, D)
 * breaks that cycle; every consumer imports directly from this file rather
 * than through either module's re-export.
 */

export class ReservationBusyError extends Error {
  constructor() {
    super('This book is already moving or generating to the cloud.')
    this.name = 'ReservationBusyError'
  }
}

export class WrongDeviceError extends Error {
  constructor() {
    super('This book\'s audio lives in another browser.')
    this.name = 'WrongDeviceError'
  }
}

/**
 * P5-1 (Part 5 controller ruling): a device's own ordinary home claim
 * (setDeviceHome, non-reset) succeeds unchanged while that SAME device
 * holds a live move-to-cloud reservation on the book - the "different
 * device" check next to this one never fires, since the reservation's
 * deviceId already matches the claim. Without this, a generate run could
 * start writing new local passages while moveToDevice's own verified-list
 * check (I1) is reading exactly what this device holds, out from under it.
 * The `moving:` IndexedDB marker (browser-runner.ts) already covers a
 * download in the OTHER direction; this covers an upload this same device
 * started.
 */
export class MovingError extends Error {
  constructor() {
    super('This book is being moved to the cloud right now.')
    this.name = 'MovingError'
  }
}
