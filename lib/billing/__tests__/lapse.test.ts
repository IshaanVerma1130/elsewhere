import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST
const DAY = 86_400_000
const MB = 1_000_000
// Where "now" is in every test. Dates below are offsets from it.
const T0 = new Date('2026-11-20T04:30:00Z')
const ago = (ms: number) => new Date(T0.getTime() - ms)

// This code deletes people's books, so these run the real thing against the
// test database: real rows, real deleteBook, real file storage. Only Paddle
// and the mail transport are injected.
describe.skipIf(!TEST_DB)('the lapse job', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let lapse: typeof import('../lapse')
  let hook: typeof import('../paddle-webhook')
  let quota: typeof import('@/lib/storage/quota')
  let adapters: typeof import('@/lib/adapters')
  let createdUserIds: string[]
  let mails: { to: string; subject: string; text: string }[]
  let stateCalls: number
  let listCalls: { customerId: string; email: string }[]
  let stateIds: string[]

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    lapse = await import('../lapse')
    hook = await import('../paddle-webhook')
    quota = await import('@/lib/storage/quota')
    adapters = await import('@/lib/adapters')
  })

  beforeEach(() => {
    createdUserIds = []
    mails = []
    stateCalls = 0
    listCalls = []
    stateIds = []
    // The defaults, whatever the developer's own .env says.
    delete process.env.LIMIT_BOOKS
    delete process.env.LIMIT_CLOUD_AUDIO_BYTES
    delete process.env.ADMIN_EMAILS
  })

  afterEach(async () => {
    delete process.env.ADMIN_EMAILS
    if (createdUserIds.length > 0) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds))
  })

  /**
   * Paddle's answer, a customer's other subscriptions, and a mail transport
   * that records. `state` of an Error is a Paddle that fails.
   */
  function deps(state: string | Error = 'canceled', dryRun = false, others: { id: string; status: string }[] = []) {
    return {
      dryRun,
      getSubscriptionState: async (id: string) => {
        stateCalls++
        stateIds.push(id)
        if (state instanceof Error) throw state
        return { status: state, scheduledCancel: false }
      },
      getCustomerSubscriptions: async (customerId: string, email: string) => {
        listCalls.push({ customerId, email })
        return others
      },
      sendMail: async (to: string, subject: string, text: string) => {
        mails.push({ to, subject, text })
      },
    }
  }

  /** Runs the job over only the accounts this test made, so other rows in the shared database cannot matter. */
  const run = (now: Date, d: import('../lapse').LapseDeps = deps()) => lapse.runLapse(now, d, { onlyUserIds: createdUserIds })

  async function newUser(email?: string): Promise<string> {
    const id = crypto.randomUUID()
    await db.insert(schema.users).values({ id, email: email ?? `${id}@test.dev` })
    createdUserIds.push(id)
    return id
  }

  /** A lapsed subscription. Defaults to day 14 of the notice: all three mails out, the last one a day ago. */
  async function lapsedSub(userId: string, over: Partial<typeof schema.subscriptions.$inferInsert> = {}) {
    await db.insert(schema.subscriptions).values({
      userId,
      providerSubscriptionId: `sub_${userId}`,
      providerCustomerId: `ctm_${userId}`,
      status: 'canceled',
      interval: 'month',
      lapsedAt: ago(15 * DAY),
      warned0At: ago(14 * DAY),
      warned7At: ago(7 * DAY),
      warned13At: ago(1 * DAY),
      lastEventAt: ago(15 * DAY),
      ...over,
    })
  }

  /** What the day-13 mail told this account would go, by title. Cleanup acts only on this. */
  async function announce(userId: string, del: string[], clear: string[] = []) {
    const rows = await db.select({ id: schema.books.id, title: schema.books.title }).from(schema.books).where(eq(schema.books.userId, userId))
    const ids = (titles: string[]) => rows.filter((r) => titles.includes(r.title)).map((r) => r.id)
    await db
      .update(schema.subscriptions)
      .set({ warned13Plan: { deleteBookIds: ids(del), clearAudioBookIds: ids(clear) } })
      .where(eq(schema.subscriptions.userId, userId))
  }

  /** A Paddle webhook, through the real handler. */
  const webhook = (userId: string, id: string, type: string, at: Date, status: string, extra: object = {}) =>
    hook.applyPaddleEvent({
      eventId: `${userId}:${id}`,
      eventType: type,
      occurredAt: at.toISOString(),
      data: { id: `sub_${userId}`, customerId: `ctm_${userId}`, status, customData: { userId }, billingCycle: { interval: 'month' }, ...extra },
    })

  /**
   * One book. `cloudBytes` makes it a cloud-home book with one stored file
   * of that size; `device` makes it a device-home book whose rendition row
   * has no file on the server. `age` is days before T0 it was uploaded, so a
   * larger one is older.
   */
  async function book(userId: string, title: string, age: number, opts: { cloudBytes?: number; device?: boolean } = {}) {
    const [row] = await db
      .insert(schema.books)
      .values({ userId, title, sourceFilename: `${title}.epub`, createdAt: ago(age * DAY) })
      .returning({ id: schema.books.id })
    if (opts.cloudBytes === undefined && !opts.device) return { id: row.id, key: null as string | null }
    const [chapter] = await db
      .insert(schema.chapters)
      .values({ bookId: row.id, index: 0, title: 'One', charStart: 0, charEnd: 10 })
      .returning({ id: schema.chapters.id })
    const [chunk] = await db
      .insert(schema.chunks)
      .values({ bookId: row.id, chapterId: chapter.id, index: 0, rawText: 'Hello there.', wordCount: 2, charStart: 0, charEnd: 10, sentenceOffsets: [] })
      .returning({ id: schema.chunks.id })
    let key: string | null = null
    if (opts.cloudBytes !== undefined) {
      key = `renditions/lapse-test/${crypto.randomUUID()}.mp3`
      await adapters.getFileStorage().put(key, new TextEncoder().encode('audio'), 'audio/mpeg')
      await db.update(schema.books).set({ audioHome: 'cloud' }).where(eq(schema.books.id, row.id))
    } else {
      await db.update(schema.books).set({ audioHome: 'device', audioDeviceId: 'phone' }).where(eq(schema.books.id, row.id))
    }
    await db.insert(schema.audioRenditions).values({
      chunkId: chunk.id,
      providerId: 'mock',
      voiceId: 'test',
      storageKey: key,
      sizeBytes: key ? opts.cloudBytes : null,
      durationMs: 1000,
    })
    return { id: row.id, key }
  }

  /** Eight books, B1 the oldest. */
  async function eightBooks(userId: string) {
    const out = []
    for (let i = 1; i <= 8; i++) out.push(await book(userId, `B${i}`, 30 - i))
    return out
  }

  const titlesOf = async (userId: string) =>
    (await db.select({ t: schema.books.title }).from(schema.books).where(eq(schema.books.userId, userId))).map((r) => r.t).sort()
  const subOf = async (userId: string) =>
    (await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId)))[0]

  it('on day 14 keeps the 5 newest books and deletes the other 3', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0)).toEqual({ warned: 0, cleaned: 1, skipped: 0 })

    expect(await titlesOf(userId)).toEqual(['B4', 'B5', 'B6', 'B7', 'B8'])
    // Paddle was asked about this account's own subscription.
    expect(stateIds).toEqual([`sub_${userId}`])
    const sub = await subOf(userId)
    expect(sub.cleanedAt).not.toBeNull()
    expect(sub.cleanupSummary).toMatchObject({ deletedBooks: expect.arrayContaining(['B1', 'B2', 'B3']), clearedAudio: [] })
    expect(sub.cleanupSeenAt).toBeNull()
  })

  it('clears the oldest kept book\'s cloud audio until the rest fit, and leaves a device book\'s renditions alone', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    // 1100 MB against 1 GiB: dropping the oldest 600 MB is enough.
    const a = await book(userId, 'A', 20, { cloudBytes: 600 * MB })
    const b = await book(userId, 'B', 19, { cloudBytes: 300 * MB })
    const c = await book(userId, 'C', 18, { cloudBytes: 200 * MB })
    const d = await book(userId, 'D', 17, { device: true })
    await book(userId, 'E', 16)
    await announce(userId, [], ['A'])

    expect(await run(T0)).toMatchObject({ cleaned: 1 })

    expect(await titlesOf(userId)).toEqual(['A', 'B', 'C', 'D', 'E'])
    const sub = await subOf(userId)
    expect(sub.cleanupSummary).toMatchObject({ deletedBooks: [], clearedAudio: ['A'] })
    const storage = adapters.getFileStorage()
    expect(await storage.exists(a.key!)).toBe(false)
    expect(await storage.exists(b.key!)).toBe(true)
    expect(await storage.exists(c.key!)).toBe(true)
    const [{ audioHome }] = await db.select({ audioHome: schema.books.audioHome }).from(schema.books).where(eq(schema.books.id, a.id))
    expect(audioHome).toBeNull()
    expect((await quota.cloudUsage(userId)).storedBytes).toBe(500 * MB)
    // The device book keeps its home and its rendition row.
    const [deviceBook] = await db.select().from(schema.books).where(eq(schema.books.id, d.id))
    expect(deviceBook.audioHome).toBe('device')
    const rows = await db
      .select({ id: schema.audioRenditions.id })
      .from(schema.audioRenditions)
      .innerJoin(schema.chunks, eq(schema.chunks.id, schema.audioRenditions.chunkId))
      .where(eq(schema.chunks.bookId, d.id))
    expect(rows).toHaveLength(1)
  })

  it('does nothing when Paddle says the subscription is active again, and clears the lapse', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0, deps('active'))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await titlesOf(userId)).toHaveLength(8)
    const sub = await subOf(userId)
    expect(sub).toMatchObject({ status: 'active', lapsedAt: null, warned0At: null, warned7At: null, warned13At: null, cleanedAt: null })
  })

  it.each(['the subscription', 'the customer\'s subscriptions'])('deletes nothing when Paddle cannot be asked for %s', async (what) => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])
    const down = new Error('Paddle did not answer')
    const d =
      what === 'the subscription'
        ? deps(down)
        : { ...deps(), getCustomerSubscriptions: async (): Promise<never> => { throw down } }

    expect(await run(T0, d)).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await titlesOf(userId)).toHaveLength(8)
    expect((await subOf(userId)).cleanedAt).toBeNull()
  })

  // past_due is Paddle still retrying the card, so it is not a lapse worth
  // deleting for; a status we have never heard of is not one either.
  it.each(['past_due', 'a_new_paddle_status'])('deletes nothing when Paddle reports %s', async (status) => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0, deps(status))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await titlesOf(userId)).toHaveLength(8)
    expect((await subOf(userId)).cleanedAt).toBeNull()
  })

  // Regression guard: a new checkout makes a NEW Paddle subscription for
  // the same customer, and until its webhook lands our row still names the
  // old one, which Paddle truthfully says is canceled. Deleting then
  // deletes a paying member's books, and the last-chance mail would have
  // told them it was about to.
  it('skips an account whose customer is paying on another subscription, before every mail and before the delete', async () => {
    const day14 = await newUser()
    await lapsedSub(day14)
    await eightBooks(day14)
    await announce(day14, ['B1', 'B2', 'B3'])
    const day13 = await newUser()
    await lapsedSub(day13, { warned13At: null, warned13Plan: null })
    await eightBooks(day13)
    // The first two mails go to a paying member too, if the check were left to the last ones.
    const day7 = await newUser()
    await lapsedSub(day7, { warned0At: ago(8 * DAY), warned7At: null, warned13At: null, warned13Plan: null })
    const day0 = await newUser()
    await lapsedSub(day0, { warned0At: null, warned7At: null, warned13At: null, warned13Plan: null, lapsedAt: ago(DAY) })

    for (const status of ['active', 'trialing', 'past_due']) {
      const others = [
        { id: `sub_${day14}`, status: 'canceled' },
        { id: 'sub_new_checkout', status },
      ]
      expect(await run(T0, deps('canceled', false, others))).toEqual({ warned: 0, cleaned: 0, skipped: 4 })
    }

    expect(await titlesOf(day14)).toHaveLength(8)
    expect(await titlesOf(day13)).toHaveLength(8)
    expect(mails).toHaveLength(0)
    for (const id of [day13, day7, day0]) expect(await subOf(id)).toMatchObject({ warned13At: null })
    expect((await subOf(day7)).warned7At).toBeNull()
    expect((await subOf(day0)).warned0At).toBeNull()
    // Asked about the account's stored customer id and its own email.
    expect(listCalls).toContainEqual({ customerId: `ctm_${day14}`, email: `${day14}@test.dev` })
  })

  it('in a dry run deletes nothing and mails the plan to the operator', async () => {
    // Quoted, as docker's --env-file hands it over.
    process.env.ADMIN_EMAILS = '"ops@test.dev"'
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0, deps('canceled', true))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await titlesOf(userId)).toHaveLength(8)
    const sub = await subOf(userId)
    expect(sub.cleanedAt).toBeNull()
    expect(sub.cleanupSummary).toBeNull()
    expect(mails.map((m) => m.to)).toEqual(['ops@test.dev'])
    expect(mails[0].text).toContain('B1')
  })

  // Regression guard: the stamp is written under a row lock that a second
  // run skips, and only if the row is still unstamped. Two overlapping runs
  // (a cron and a hand-run, or a slow job still going at the next tick)
  // must not both mail the same person.
  it('sends each mail once when the job runs twice at the same moment', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { warned0At: null, warned7At: null, warned13At: null, lapsedAt: ago(DAY) })

    // A slow Resend, so the second run arrives while the first is still sending.
    const slow = {
      ...deps(),
      sendMail: async (to: string, subject: string, text: string) => {
        await new Promise((resolve) => setTimeout(resolve, 250))
        mails.push({ to, subject, text })
      },
    }
    await Promise.all([run(T0, slow), run(T0, slow)])
    await run(T0)

    expect(mails).toHaveLength(1)
    expect(mails[0].to).toMatch(/@test\.dev$/)
    expect((await subOf(userId)).warned0At).toEqual(T0)
  })

  // Regression guard: the stamp used to commit before the send, so a crash
  // between the two left a "sent" stamp and no mail - and the cleanup then
  // went ahead for someone who was never told. Now the stamp is invisible
  // until the mail has gone, and a failed send leaves none.
  it('stamps a mail only after it was sent, so a failed send means no deletion until one has gone', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { warned13At: null, warned13Plan: null })
    await eightBooks(userId)
    const seenWhileSending: (Date | null)[] = []
    const sender = (fail: boolean) => ({
      ...deps(),
      sendMail: async (to: string, subject: string, text: string) => {
        seenWhileSending.push((await subOf(userId)).warned13At)
        if (fail) throw new Error('Resend is down')
        mails.push({ to, subject, text })
      },
    })

    // Day 14 with no last-chance mail, and Resend failing twice.
    expect(await run(T0, sender(true))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })
    expect(await run(new Date(T0.getTime() + DAY), sender(true))).toMatchObject({ warned: 0, cleaned: 0 })
    expect((await subOf(userId)).warned13At).toBeNull()
    expect(await titlesOf(userId)).toHaveLength(8)

    // It goes through; that run still deletes nothing.
    expect(await run(new Date(T0.getTime() + 2 * DAY), sender(false))).toEqual({ warned: 1, cleaned: 0, skipped: 0 })
    expect((await subOf(userId)).warned13At).not.toBeNull()
    expect(await titlesOf(userId)).toHaveLength(8)

    // Only now may the next run trim.
    expect(await run(new Date(T0.getTime() + 3 * DAY), sender(false))).toMatchObject({ cleaned: 1 })
    expect(await titlesOf(userId)).toHaveLength(5)
    // No run ever saw its own stamp before the send finished.
    expect(seenWhileSending.every((stamp) => stamp === null)).toBe(true)
  })

  it('sends nothing and deletes nothing once the webhook has put the account back to active', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { warned0At: ago(5 * DAY), warned7At: null, warned13At: null, lapsedAt: ago(5 * DAY) })
    await eightBooks(userId)
    // An earlier cleanup's record: a resubscribe clears the cleaned flag so the
    // next lapse is handled afresh, but leaves the banner's summary alone.
    const bystander = await newUser()
    const summary = { deletedBooks: ['Old'], clearedAudio: [] }
    await lapsedSub(bystander, { cleanedAt: ago(100 * DAY), cleanupSummary: summary })

    await webhook(userId, 'back', 'subscription.updated', new Date(T0.getTime() - 3 * DAY), 'active')
    await webhook(bystander, 'back', 'subscription.updated', new Date(T0.getTime() - 3 * DAY), 'active')
    expect(await subOf(userId)).toMatchObject({ lapsedAt: null, warned0At: null })
    expect(await subOf(bystander)).toMatchObject({ lapsedAt: null, cleanedAt: null, cleanupSummary: summary })

    // Well past day 14 of the old notice.
    for (const days of [0, 9, 10]) await run(new Date(T0.getTime() + days * DAY))

    expect(mails).toHaveLength(0)
    expect(stateCalls).toBe(0)
    expect(await titlesOf(userId)).toHaveLength(8)
  })

  // Regression guard: the notice clock is the first mail, and the last
  // warning must be at least 20 hours old before anything goes. A job that
  // was down for days used to be able to send "last chance" and delete in
  // the same run.
  it('sends the last-chance mail first when day 14 arrives without it, and deletes nothing until a later run', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { warned13At: null, warned13Plan: null })
    const books = await eightBooks(userId)

    expect(await run(T0)).toEqual({ warned: 1, cleaned: 0, skipped: 0 })
    expect(mails).toHaveLength(1)
    expect(mails[0].text).toContain('Resubscribing after this date restores Member limits, not the removed books.')
    expect(mails[0].text).toContain('B1')
    expect(await titlesOf(userId)).toHaveLength(8)
    // What the mail announced is on the row.
    const plan = (await subOf(userId)).warned13Plan
    expect(plan?.deleteBookIds.sort()).toEqual([books[0].id, books[1].id, books[2].id].sort())

    // An hour later is too soon after the mail.
    expect(await run(new Date(T0.getTime() + 3_600_000))).toMatchObject({ cleaned: 0 })
    expect(await titlesOf(userId)).toHaveLength(8)

    // Tomorrow's run is the one that trims.
    expect(await run(new Date(T0.getTime() + DAY))).toMatchObject({ cleaned: 1 })
    expect(await titlesOf(userId)).toHaveLength(5)
    expect(mails).toHaveLength(1)
  })

  // Regression guard: a book the last-chance mail never named is never
  // deleted, however the books have changed since.
  it('deletes only the books the last-chance mail announced', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    // The fresh plan would delete B1, B2 and B3; the mail named B1 and B2.
    await announce(userId, ['B1', 'B2'])

    expect(await run(T0)).toMatchObject({ cleaned: 1 })

    expect(await titlesOf(userId)).toEqual(['B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
  })

  it('removes nothing when there is no record of what the last-chance mail announced', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { warned13Plan: null })
    await eightBooks(userId)

    expect(await run(T0)).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await titlesOf(userId)).toHaveLength(8)
    expect((await subOf(userId)).cleanedAt).toBeNull()
  })

  // Regression guard: a last-chance mail goes stale. After weeks in dry run, a
  // long outage, or a past_due account that only now turned canceled, the
  // list in that mail may be long out of date. The first live run must warn
  // afresh and only a later one (20 h+) may delete.
  it.each([
    { what: 'ten days old, after weeks of dry run', days: 10, status: 'canceled' },
    { what: 'four days old, on an account that was past_due when mailed', days: 4, status: 'past_due' },
  ])('does not delete on a last-chance mail that is $what, and mails afresh first', async ({ days, status }) => {
    const userId = await newUser()
    await lapsedSub(userId, { status: status as 'canceled', warned13At: ago(days * DAY) })
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0, deps('canceled'))).toEqual({ warned: 1, cleaned: 0, skipped: 0 })
    expect(mails).toHaveLength(1)
    expect(mails[0].text).toContain('Last chance')
    expect(await titlesOf(userId)).toHaveLength(8)
    expect((await subOf(userId)).warned13At).toEqual(T0)

    expect(await run(new Date(T0.getTime() + 3_600_000), deps('canceled'))).toMatchObject({ cleaned: 0 })
    expect(await titlesOf(userId)).toHaveLength(8)
    expect(await run(new Date(T0.getTime() + DAY), deps('canceled'))).toMatchObject({ cleaned: 1 })
    expect(await titlesOf(userId)).toHaveLength(5)
  })

  it('in a dry run keeps planning on a stale last-chance mail without mailing the reader again, and shows the fresh list', async () => {
    process.env.ADMIN_EMAILS = 'ops@test.dev'
    const userId = await newUser()
    await lapsedSub(userId, { warned13At: ago(10 * DAY) })
    await eightBooks(userId)
    // The old notice named only B1 and B2; today's list also has B3.
    await announce(userId, ['B1', 'B2'])

    expect(await run(T0, deps('canceled', true))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(mails.map((m) => m.to)).toEqual(['ops@test.dev'])
    expect(mails[0].text).toContain('re-send the last-chance notice with this list')
    expect(mails[0].text).toContain('B3')
    expect((await subOf(userId)).warned13At).toEqual(ago(10 * DAY))
  })

  // Regression guard: a past_due account (Paddle still retrying the card) used
  // to get a fresh "Last chance" every few days for the whole retry period.
  // It stays quietly stale until Paddle cancels or pauses it.
  it('sends nothing to a past_due account with a stale last-chance stamp while Paddle is still retrying', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { status: 'past_due', warned13At: ago(4 * DAY) })
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])

    expect(await run(T0, deps('past_due'))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(mails).toHaveLength(0)
    expect((await subOf(userId)).warned13At).toEqual(ago(4 * DAY))
    expect(await titlesOf(userId)).toHaveLength(8)
  })

  // Regression guard: the mail used to take its reason from our row, which can
  // be behind. It follows what Paddle just confirmed.
  it('words the first mail from the status Paddle confirms, not the row\'s', async () => {
    const userId = await newUser()
    await lapsedSub(userId, { status: 'past_due', warned0At: null, warned7At: null, warned13At: null, lapsedAt: ago(DAY) })

    expect(await run(T0, deps('canceled'))).toMatchObject({ warned: 1 })

    expect(mails[0].text).toContain('has ended')
    expect(mails[0].text).not.toContain('could not take your latest payment')
  })

  it('does not bring a lapse back in a dry run when Paddle says the subscription is active', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)

    expect(await run(T0, deps('active', true))).toEqual({ warned: 0, cleaned: 0, skipped: 1 })

    expect(await subOf(userId)).toMatchObject({ status: 'canceled' })
    expect((await subOf(userId)).lapsedAt).not.toBeNull()
  })

  // Regression guard: a lapse whose cleanup removes nothing used to write an
  // empty summary over an earlier lapse's, hiding titles the reader had not
  // yet been told about.
  it('keeps an unseen summary when a later lapse removes nothing', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])
    expect(await run(T0)).toMatchObject({ cleaned: 1 })
    const first = (await subOf(userId)).cleanupSummary

    await webhook(userId, 'back', 'subscription.updated', new Date(T0.getTime() + 3_600_000), 'active')
    await webhook(userId, 'again', 'subscription.canceled', new Date(T0.getTime() + 2 * DAY), 'canceled')
    const second = new Date(T0.getTime() + 3 * DAY)
    await run(second)
    await run(new Date(second.getTime() + 13 * DAY))
    expect(await run(new Date(second.getTime() + 14 * DAY))).toMatchObject({ cleaned: 1 })

    const sub = await subOf(userId)
    expect(sub.cleanedAt).not.toBeNull()
    expect(sub.cleanupSummary).toEqual(first)
    expect(sub.cleanupSeenAt).toBeNull()
  })

  // Regression guard: cleanedAt used to outlive a resubscribe, so a member
  // who was trimmed, came back and lapsed again was never warned or cleaned
  // a second time - and the banner would have shown the first cleanup's
  // titles as part of the second.
  it('warns and cleans a second lapse afresh, with its own summary', async () => {
    const userId = await newUser()
    await lapsedSub(userId)
    await eightBooks(userId)
    await announce(userId, ['B1', 'B2', 'B3'])
    expect(await run(T0)).toMatchObject({ cleaned: 1 })

    await webhook(userId, 'back', 'subscription.updated', new Date(T0.getTime() + 3_600_000), 'active')
    await webhook(userId, 'again', 'subscription.canceled', new Date(T0.getTime() + 2 * DAY), 'canceled')
    expect(await subOf(userId)).toMatchObject({ cleanedAt: null, warned0At: null, warned13Plan: null })
    // Two more books since: seven, so two have to go this time.
    await book(userId, 'B9', 2)
    await book(userId, 'B10', 1)

    const second = new Date(T0.getTime() + 3 * DAY)
    expect(await run(second)).toEqual({ warned: 1, cleaned: 0, skipped: 0 })
    expect(await run(new Date(second.getTime() + 13 * DAY))).toEqual({ warned: 1, cleaned: 0, skipped: 0 })
    expect(await run(new Date(second.getTime() + 14 * DAY))).toMatchObject({ cleaned: 1 })

    expect(await titlesOf(userId)).toEqual(['B10', 'B6', 'B7', 'B8', 'B9'])
    const sub = await subOf(userId)
    expect(sub.cleanedAt).not.toBeNull()
    expect(sub.cleanupSummary?.deletedBooks.slice().sort()).toEqual(['B4', 'B5'])
    expect(sub.cleanupSeenAt).toBeNull()
    expect(mails).toHaveLength(2)
  })

  it('never touches the operator or an account that is a Member', async () => {
    process.env.ADMIN_EMAILS = 'boss@test.dev'
    const admin = await newUser('boss@test.dev')
    const member = await newUser()
    // A lapse that was never cleared on a subscription that is paying: the
    // row says lapsed, the status says Member.
    await lapsedSub(admin)
    await lapsedSub(member, { status: 'active' })
    await eightBooks(admin)
    await eightBooks(member)
    await announce(admin, ['B1', 'B2', 'B3'])
    await announce(member, ['B1', 'B2', 'B3'])

    expect(await run(T0)).toEqual({ warned: 0, cleaned: 0, skipped: 0 })

    expect(await titlesOf(admin)).toHaveLength(8)
    expect(await titlesOf(member)).toHaveLength(8)
    expect(mails).toHaveLength(0)
    expect(stateCalls).toBe(0)
    expect((await subOf(admin)).cleanedAt).toBeNull()
  })

  it('carries on with the other accounts when one fails unexpectedly', async () => {
    const broken = await newUser()
    const fine = await newUser()
    for (const id of [broken, fine]) {
      await lapsedSub(id)
      await eightBooks(id)
      await announce(id, ['B1', 'B2', 'B3'])
    }
    const d = {
      ...deps(),
      // Not the shape Paddle answers with: this account's check blows up.
      getCustomerSubscriptions: async (customerId: string) =>
        (customerId === `ctm_${broken}` ? undefined : []) as unknown as { id: string; status: string }[],
    }

    expect(await run(T0, d)).toEqual({ warned: 0, cleaned: 1, skipped: 1 })

    expect(await titlesOf(broken)).toHaveLength(8)
    expect(await titlesOf(fine)).toHaveLength(5)
  })

  it('keeps the same five books when several share an upload time', () => {
    const at = new Date('2026-11-01T00:00:00Z')
    const shelf = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, title: id, createdAt: at, cloudBytes: 0 }))
    const deleted = (books: typeof shelf) =>
      lapse.planCleanup(books, { keep: 5, quotaBytes: 1 }).deleteBooks.map((b) => b.id).sort()

    expect(deleted(shelf)).toEqual(['a', 'b'])
    expect(deleted([...shelf].reverse())).toEqual(['a', 'b'])
    expect(deleted([shelf[3], shelf[0], shelf[6], shelf[1], shelf[5], shelf[2], shelf[4]])).toEqual(['a', 'b'])
  })
})
