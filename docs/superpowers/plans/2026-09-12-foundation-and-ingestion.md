# Foundation & Ingestion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the project skeleton, data layer, authentication, storage adapter, and a complete EPUB ingestion pipeline, ending with a working app where a signed-in user uploads an EPUB and browses its chapters and text.

**Architecture:** Next.js App Router with an environment-adapter pattern — interfaces in `lib/adapters/` selected at boot by `getAdapters()` from environment variables. EPUB parsing is pure computation split into four focused modules (OPF, navigation, HTML-to-text, orchestration) that run in the browser; the server receives already-extracted chapter text, chunks it, and persists it. Drizzle over plain Postgres so the same schema runs on Supabase or a self-hosted box.

**Tech Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Drizzle ORM, Postgres, Auth.js v5, JSZip, fast-xml-parser, node-html-parser, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-12-epub-to-audiobook-design.md`

## Global Constraints

- **EPUB only.** PDF support is an explicit non-goal (spec §1). Do not add PDF handling.
- **Chunk size target: 150–250 words.** Never split mid-sentence or mid-word; never cross a chapter boundary (spec §6).
- **Normalization length guardrail: 70%.** (Spec §7 — enforced in plan 2, not this plan.)
- **Database is plain Postgres.** No Supabase-specific SQL, extensions, or RLS — the schema must run unchanged on a self-hosted Postgres (spec §3).
- **Adapters are selected by environment variables only.** No manual mode flag (spec §2.1).
- **All book, chapter, chunk, and rendition queries are scoped by `userId`** (spec §4).
- **Providers return raw PCM, never encoded files** (spec §8.1 — plan 2).
- **Misconfigured adapters fail fast at boot** with a specific message (spec §2.1).

## Deviation from spec (requires awareness)

Spec §12 places EPUB parsing server-side (`POST /api/books` = "upload+parse"). **This plan parses the EPUB in the browser instead**, and POSTs extracted chapter text to the server in batches.

Reason: Vercel serverless functions cap request bodies at **4.5 MB**, and EPUBs routinely exceed that (embedded cover art and illustrations). Uploading the raw file would fail on the default deployment profile. EPUB parsing is pure computation with no server-side dependency — JSZip, fast-xml-parser, and node-html-parser all run in the browser — so moving it client-side sidesteps the limit entirely, works identically on both deployment profiles, consumes no serverless CPU, and lets the UI show real parse progress. Extracted text for a large book is roughly 1 MB, which batching keeps comfortably under the cap.

Chunking stays server-side, since plan 2's pipeline depends on it.

---

### Task 1: Project scaffold and test tooling

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `app/layout.tsx`, `app/page.tsx`, `app/globals.css`
- Test: `lib/__tests__/smoke.test.ts`

**Interfaces:**
- Consumes: nothing (first task)
- Produces: a working `npm test` (Vitest) and `npm run dev`. Path alias `@/*` → repo root.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "epub-to-audiobook",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "test:watch": "vitest",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate"
  },
  "dependencies": {
    "next": "^15.1.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "drizzle-orm": "^0.38.0",
    "postgres": "^3.4.5",
    "next-auth": "^5.0.0-beta.25",
    "@auth/drizzle-adapter": "^1.7.4",
    "jszip": "^3.10.1",
    "fast-xml-parser": "^4.5.0",
    "node-html-parser": "^6.1.13",
    "lucide-react": "^0.468.0",
    "zustand": "^5.0.2"
  },
  "devDependencies": {
    "typescript": "^5.7.2",
    "@types/node": "^22.10.2",
    "@types/react": "^19.0.2",
    "@types/react-dom": "^19.0.2",
    "tailwindcss": "^4.0.0",
    "@tailwindcss/postcss": "^4.0.0",
    "drizzle-kit": "^0.30.1",
    "vitest": "^2.1.8",
    "@vitejs/plugin-react": "^4.3.4",
    "jsdom": "^25.0.1",
    "@testing-library/react": "^16.1.0",
    "@testing-library/jest-dom": "^6.6.3"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "ES2022"],
    "allowJs": false,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Create config files**

`next.config.ts`:
```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {}

export default nextConfig
```

`postcss.config.mjs`:
```js
export default {
  plugins: { '@tailwindcss/postcss': {} },
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    environmentMatchGlobs: [['**/*.tsx', 'jsdom']],
    globals: true,
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
})
```

`.gitignore`:
```
node_modules
.next
.env
.env.local
.DS_Store
storage
drizzle/meta
*.tsbuildinfo
next-env.d.ts
```

- [ ] **Step 4: Create `.env.example`**

```bash
# Required
DATABASE_URL=postgres://postgres:postgres@localhost:5432/audiobook
AUTH_SECRET=generate-with-openssl-rand-base64-32
ENCRYPTION_KEY=generate-with-openssl-rand-hex-32

# Google OAuth
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=

# Optional: sign-in allowlist. Empty means open registration.
ALLOWED_EMAILS=

# Storage: set exactly one group
LOCAL_STORAGE_DIR=./storage
# SUPABASE_URL=
# SUPABASE_SERVICE_KEY=

# Optional (plan 2+)
# GEMINI_API_KEY=
# REDIS_URL=
# TTS_PROVIDER=gemini
# NORMALIZER_PROVIDER=rules

# Integration tests
DATABASE_URL_TEST=postgres://postgres:postgres@localhost:5432/audiobook_test
```

- [ ] **Step 5: Create the app shell**

`app/globals.css`:
```css
@import "tailwindcss";
```

`app/layout.tsx`:
```tsx
import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Audiobook',
  description: 'Turn EPUBs into audiobooks',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-neutral-950 text-neutral-100 antialiased">{children}</body>
    </html>
  )
}
```

`app/page.tsx`:
```tsx
import { redirect } from 'next/navigation'

export default function Home() {
  redirect('/library')
}
```

- [ ] **Step 6: Write the smoke test**

`lib/__tests__/smoke.test.ts`:
```ts
import { describe, it, expect } from 'vitest'

describe('test tooling', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2)
  })

  it('has Intl.Segmenter available for sentence segmentation', () => {
    expect(typeof Intl.Segmenter).toBe('function')
  })
})
```

- [ ] **Step 7: Install and verify**

Run: `npm install && npm test`
Expected: PASS, 2 tests.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs vitest.config.ts .gitignore .env.example app lib
git commit -m "chore: scaffold Next.js project with Vitest and Tailwind"
```

---

### Task 2: Database schema and Drizzle client

**Files:**
- Create: `lib/db/schema.ts`, `lib/db/index.ts`, `drizzle.config.ts`
- Test: `lib/db/__tests__/schema.test.ts`

**Interfaces:**
- Consumes: Task 1 scaffold
- Produces: `db` (Drizzle client), and tables `users`, `accounts`, `sessions`, `verificationTokens`, `userSettings`, `books`, `chapters`, `chunks`, `audioRenditions`, `playbackPositions`. Types `Book`, `Chapter`, `Chunk`, `NewBook`, `NewChapter`, `NewChunk`, `SentenceOffset`.

The full schema from spec §3 is created in one migration, including tables used only by later plans. One migration is cleaner than repeated schema churn.

- [ ] **Step 1: Write the failing test**

`lib/db/__tests__/schema.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { books, chunks, audioRenditions, chapters } from '../schema'
import { getTableConfig } from 'drizzle-orm/pg-core'

describe('schema', () => {
  it('scopes books to a user', () => {
    const cfg = getTableConfig(books)
    expect(cfg.columns.map((c) => c.name)).toContain('user_id')
  })

  it('stores sentence offsets as jsonb on chunks', () => {
    const cfg = getTableConfig(chunks)
    const col = cfg.columns.find((c) => c.name === 'sentence_offsets')
    expect(col?.columnType).toBe('PgJsonb')
  })

  it('makes renditions unique per chunk, provider and voice', () => {
    const cfg = getTableConfig(audioRenditions)
    const names = cfg.uniqueConstraints.flatMap((u) => u.columns.map((c) => c.name))
    expect(names).toEqual(
      expect.arrayContaining(['chunk_id', 'provider_id', 'voice_id']),
    )
  })

  it('orders chapters within a book', () => {
    const cfg = getTableConfig(chapters)
    expect(cfg.columns.map((c) => c.name)).toContain('index')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/db/__tests__/schema.test.ts`
Expected: FAIL — cannot resolve `../schema`.

- [ ] **Step 3: Write the schema**

`lib/db/schema.ts`:
```ts
import {
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  primaryKey,
  unique,
  index,
} from 'drizzle-orm/pg-core'
import type { AdapterAccountType } from 'next-auth/adapters'

export type SentenceOffset = { start: number; end: number }

export type BookStatus =
  | 'uploaded'
  | 'parsing'
  | 'ready'
  | 'failed'
  | 'quota_exhausted'

export type ChunkStatus =
  | 'pending'
  | 'normalizing'
  | 'normalized'
  | 'synthesizing'
  | 'ready'
  | 'failed'

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID())

// --- Auth.js tables -------------------------------------------------------

export const users = pgTable('user', {
  id: id(),
  name: text('name'),
  email: text('email').notNull(),
  emailVerified: timestamp('email_verified', { mode: 'date' }),
  image: text('image'),
})

export const accounts = pgTable(
  'account',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<AdapterAccountType>().notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })],
)

export const sessions = pgTable('session', {
  sessionToken: text('session_token').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expires: timestamp('expires', { mode: 'date' }).notNull(),
})

export const verificationTokens = pgTable(
  'verification_token',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: timestamp('expires', { mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
)

// --- Application tables ---------------------------------------------------

export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  geminiApiKeyEncrypted: text('gemini_api_key_encrypted'),
  openrouterApiKeyEncrypted: text('openrouter_api_key_encrypted'),
  defaultVoice: text('default_voice'),
  defaultSpeed: text('default_speed').default('1.0'),
  defaultProvider: text('default_provider'),
})

export const books = pgTable(
  'books',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    author: text('author'),
    sourceFilename: text('source_filename').notNull(),
    status: text('status').$type<BookStatus>().notNull().default('uploaded'),
    ttsProviderId: text('tts_provider_id'),
    voiceId: text('voice_id'),
    jobId: text('job_id'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('books_user_idx').on(t.userId)],
)

export const chapters = pgTable(
  'chapters',
  {
    id: id(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    title: text('title').notNull(),
    charStart: integer('char_start').notNull(),
    charEnd: integer('char_end').notNull(),
  },
  (t) => [
    index('chapters_book_idx').on(t.bookId),
    unique('chapters_book_index_uq').on(t.bookId, t.index),
  ],
)

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    rawText: text('raw_text').notNull(),
    normalizedText: text('normalized_text'),
    wordCount: integer('word_count').notNull(),
    charStart: integer('char_start').notNull(),
    charEnd: integer('char_end').notNull(),
    sentenceOffsets: jsonb('sentence_offsets')
      .$type<SentenceOffset[]>()
      .notNull(),
    status: text('status').$type<ChunkStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    errorMessage: text('error_message'),
  },
  (t) => [
    index('chunks_book_idx').on(t.bookId),
    unique('chunks_book_index_uq').on(t.bookId, t.index),
  ],
)

export const audioRenditions = pgTable(
  'audio_renditions',
  {
    id: id(),
    chunkId: text('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').notNull(),
    voiceId: text('voice_id').notNull(),
    storageKey: text('storage_key').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('renditions_chunk_provider_voice_uq').on(
      t.chunkId,
      t.providerId,
      t.voiceId,
    ),
  ],
)

export const playbackPositions = pgTable(
  'playback_positions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull().default(0),
    offsetMs: integer('offset_ms').notNull().default(0),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] })],
)

export type Book = typeof books.$inferSelect
export type NewBook = typeof books.$inferInsert
export type Chapter = typeof chapters.$inferSelect
export type NewChapter = typeof chapters.$inferInsert
export type Chunk = typeof chunks.$inferSelect
export type NewChunk = typeof chunks.$inferInsert
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/db/__tests__/schema.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Write the Drizzle client**

`lib/db/index.ts`:
```ts
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

const url = process.env.DATABASE_URL
if (!url) {
  throw new Error(
    'DATABASE_URL is not set. Point it at Supabase Postgres or a self-hosted Postgres instance.',
  )
}

const client = postgres(url, { max: 5 })

export const db = drizzle(client, { schema })
export { schema }
```

`drizzle.config.ts`:
```ts
import type { Config } from 'drizzle-kit'

export default {
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL! },
} satisfies Config
```

- [ ] **Step 6: Generate the migration**

Run: `npx drizzle-kit generate`
Expected: a new SQL file under `drizzle/`.

- [ ] **Step 7: Commit**

```bash
git add lib/db drizzle.config.ts drizzle
git commit -m "feat: add Drizzle schema for books, chapters, chunks and renditions"
```

---

### Task 3: API key encryption

**Files:**
- Create: `lib/crypto.ts`
- Test: `lib/__tests__/crypto.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `encryptSecret(plaintext: string, keyHex?: string): string`, `decryptSecret(payload: string, keyHex?: string): string`, `maskSecret(plaintext: string): string`. Both read `ENCRYPTION_KEY` when `keyHex` is omitted.

- [ ] **Step 1: Write the failing test**

`lib/__tests__/crypto.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { encryptSecret, decryptSecret, maskSecret } from '../crypto'

const KEY = 'a'.repeat(64) // 32 bytes hex

describe('crypto', () => {
  it('round-trips a secret', () => {
    const secret = 'AIzaSyExampleKey1234'
    expect(decryptSecret(encryptSecret(secret, KEY), KEY)).toBe(secret)
  })

  it('produces a different ciphertext each time', () => {
    expect(encryptSecret('same', KEY)).not.toBe(encryptSecret('same', KEY))
  })

  it('rejects a tampered payload', () => {
    const payload = encryptSecret('secret', KEY)
    const bytes = Buffer.from(payload, 'base64')
    bytes[bytes.length - 1] ^= 0xff
    expect(() => decryptSecret(bytes.toString('base64'), KEY)).toThrow()
  })

  it('rejects a key of the wrong length', () => {
    expect(() => encryptSecret('secret', 'abcd')).toThrow(/ENCRYPTION_KEY/)
  })

  it('masks all but the last four characters', () => {
    expect(maskSecret('AIzaSyExampleKey1234')).toBe('••••1234')
  })

  it('masks a short secret entirely', () => {
    expect(maskSecret('abc')).toBe('••••')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/__tests__/crypto.test.ts`
Expected: FAIL — cannot resolve `../crypto`.

- [ ] **Step 3: Write the implementation**

`lib/crypto.ts`:
```ts
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'

const IV_BYTES = 12
const TAG_BYTES = 16

function resolveKey(keyHex?: string): Buffer {
  const hex = keyHex ?? process.env.ENCRYPTION_KEY
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      'ENCRYPTION_KEY must be 64 hex characters (32 bytes). Generate one with: openssl rand -hex 32',
    )
  }
  return Buffer.from(hex, 'hex')
}

export function encryptSecret(plaintext: string, keyHex?: string): string {
  const key = resolveKey(keyHex)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

export function decryptSecret(payload: string, keyHex?: string): string {
  const key = resolveKey(keyHex)
  const bytes = Buffer.from(payload, 'base64')
  if (bytes.length <= IV_BYTES + TAG_BYTES) {
    throw new Error('Encrypted payload is malformed')
  }
  const iv = bytes.subarray(0, IV_BYTES)
  const tag = bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const ciphertext = bytes.subarray(IV_BYTES + TAG_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    'utf8',
  )
}

export function maskSecret(plaintext: string): string {
  return plaintext.length <= 4 ? '••••' : `••••${plaintext.slice(-4)}`
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/__tests__/crypto.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/crypto.ts lib/__tests__/crypto.test.ts
git commit -m "feat: add AES-GCM encryption for stored API keys"
```

---

### Task 4: Authentication with sign-in allowlist

**Files:**
- Create: `lib/auth-allowlist.ts`, `lib/auth.ts`, `types/next-auth.d.ts`, `app/api/auth/[...nextauth]/route.ts`, `app/(auth)/signin/page.tsx`, `middleware.ts`
- Test: `lib/__tests__/auth-allowlist.test.ts`

**Interfaces:**
- Consumes: `db` and auth tables from Task 2
- Produces: `isEmailAllowed(email: string | null | undefined, raw: string | undefined): boolean`; `auth()`, `signIn()`, `signOut()`, `handlers` from `lib/auth.ts`; `requireUserId(): Promise<string>`.

The allowlist decision is extracted as a pure function so it can be tested without standing up NextAuth.

- [ ] **Step 1: Write the failing test**

`lib/__tests__/auth-allowlist.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { isEmailAllowed } from '../auth-allowlist'

describe('isEmailAllowed', () => {
  it('allows anyone when the allowlist is empty', () => {
    expect(isEmailAllowed('anyone@example.com', '')).toBe(true)
    expect(isEmailAllowed('anyone@example.com', undefined)).toBe(true)
  })

  it('allows a listed address', () => {
    expect(isEmailAllowed('me@example.com', 'me@example.com')).toBe(true)
  })

  it('rejects an unlisted address', () => {
    expect(isEmailAllowed('stranger@example.com', 'me@example.com')).toBe(false)
  })

  it('ignores case and surrounding whitespace', () => {
    expect(isEmailAllowed('Me@Example.com', ' me@example.com , b@x.com ')).toBe(
      true,
    )
  })

  it('rejects a missing email when the allowlist is populated', () => {
    expect(isEmailAllowed(null, 'me@example.com')).toBe(false)
    expect(isEmailAllowed(undefined, 'me@example.com')).toBe(false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/__tests__/auth-allowlist.test.ts`
Expected: FAIL — cannot resolve `../auth-allowlist`.

- [ ] **Step 3: Write the implementation**

`lib/auth-allowlist.ts`:
```ts
export function isEmailAllowed(
  email: string | null | undefined,
  raw: string | undefined,
): boolean {
  const allowed = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

  if (allowed.length === 0) return true
  if (!email) return false
  return allowed.includes(email.toLowerCase())
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/__tests__/auth-allowlist.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Wire up NextAuth**

`types/next-auth.d.ts` — without this augmentation, `session.user.id` is a TypeScript error and `npm run build` fails:
```ts
import type { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: { id: string } & DefaultSession['user']
  }
}
```

`lib/auth.ts`:
```ts
import NextAuth from 'next-auth'
import Google from 'next-auth/providers/google'
import { DrizzleAdapter } from '@auth/drizzle-adapter'
import { db } from '@/lib/db'
import {
  users,
  accounts,
  sessions,
  verificationTokens,
} from '@/lib/db/schema'
import { isEmailAllowed } from './auth-allowlist'

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  providers: [Google],
  pages: { signIn: '/signin' },
  callbacks: {
    signIn({ user }) {
      return isEmailAllowed(user.email, process.env.ALLOWED_EMAILS)
    },
    session({ session, user }) {
      session.user.id = user.id
      return session
    },
  },
})

export async function requireUserId(): Promise<string> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('UNAUTHORIZED')
  return session.user.id
}
```

`app/api/auth/[...nextauth]/route.ts`:
```ts
import { handlers } from '@/lib/auth'

export const { GET, POST } = handlers
```

`middleware.ts`:
```ts
export { auth as middleware } from '@/lib/auth'

export const config = {
  matcher: ['/library/:path*', '/books/:path*', '/settings/:path*'],
}
```

- [ ] **Step 6: Build the sign-in page**

`app/(auth)/signin/page.tsx`:
```tsx
import { signIn } from '@/lib/auth'
import { BookAudio } from 'lucide-react'

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-8">
        <BookAudio className="mb-4 h-8 w-8 text-neutral-400" />
        <h1 className="mb-1 text-xl font-semibold">Audiobook</h1>
        <p className="mb-6 text-sm text-neutral-400">
          Sign in to upload books and listen.
        </p>
        <form
          action={async () => {
            'use server'
            await signIn('google', { redirectTo: '/library' })
          }}
        >
          <button
            type="submit"
            className="w-full rounded-lg bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-white"
          >
            Continue with Google
          </button>
        </form>
      </div>
    </main>
  )
}
```

- [ ] **Step 7: Run the full suite**

Run: `npm test`
Expected: PASS, all tests.

- [ ] **Step 8: Commit**

```bash
git add lib/auth.ts lib/auth-allowlist.ts lib/__tests__/auth-allowlist.test.ts types/next-auth.d.ts app/api/auth app/\(auth\) middleware.ts
git commit -m "feat: add Google authentication with sign-in allowlist"
```

---

### Task 5: Storage adapter interface and local filesystem implementation

**Files:**
- Create: `lib/adapters/storage/types.ts`, `lib/adapters/storage/local.ts`
- Test: `lib/adapters/storage/__tests__/local.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
interface AudioStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  url(key: string): Promise<string>
}
```
plus `class LocalAudioStorage implements AudioStorage` (constructor takes a root directory) and `assertSafeKey(key: string): void`.

Path traversal is a real risk here because keys reach this code from request parameters, so it is tested explicitly.

- [ ] **Step 1: Write the failing test**

`lib/adapters/storage/__tests__/local.test.ts`:
```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalAudioStorage } from '../local'

let root: string
let storage: LocalAudioStorage

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'storage-'))
  storage = new LocalAudioStorage(root)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('LocalAudioStorage', () => {
  it('round-trips bytes', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    await storage.put('books/abc/0.mp3', bytes, 'audio/mpeg')
    expect(await storage.get('books/abc/0.mp3')).toEqual(bytes)
  })

  it('creates nested directories', async () => {
    await storage.put('books/abc/def/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    expect(await readdir(path.join(root, 'books', 'abc'))).toContain('def')
  })

  it('reports existence', async () => {
    expect(await storage.exists('books/abc/0.mp3')).toBe(false)
    await storage.put('books/abc/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    expect(await storage.exists('books/abc/0.mp3')).toBe(true)
  })

  it('deletes a key', async () => {
    await storage.put('books/abc/0.mp3', new Uint8Array([1]), 'audio/mpeg')
    await storage.delete('books/abc/0.mp3')
    expect(await storage.exists('books/abc/0.mp3')).toBe(false)
  })

  it('ignores deleting a missing key', async () => {
    await expect(storage.delete('books/missing.mp3')).resolves.toBeUndefined()
  })

  it('returns an app route as the url', async () => {
    expect(await storage.url('books/abc/0.mp3')).toBe(
      '/api/audio/books%2Fabc%2F0.mp3',
    )
  })

  it('rejects path traversal', async () => {
    await expect(
      storage.put('../escape.mp3', new Uint8Array([1]), 'audio/mpeg'),
    ).rejects.toThrow(/invalid storage key/i)
    await expect(storage.get('books/../../etc/passwd')).rejects.toThrow(
      /invalid storage key/i,
    )
  })

  it('rejects absolute keys', async () => {
    await expect(storage.get('/etc/passwd')).rejects.toThrow(
      /invalid storage key/i,
    )
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/storage/__tests__/local.test.ts`
Expected: FAIL — cannot resolve `../local`.

- [ ] **Step 3: Write the interface**

`lib/adapters/storage/types.ts`:
```ts
export interface AudioStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  url(key: string): Promise<string>
}
```

- [ ] **Step 4: Write the implementation**

`lib/adapters/storage/local.ts`:
```ts
import { mkdir, readFile, writeFile, unlink, access } from 'node:fs/promises'
import path from 'node:path'
import type { AudioStorage } from './types'

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/_-]*\.[a-z0-9]+$/

export function assertSafeKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.includes('..')) {
    throw new Error(`Invalid storage key: ${key}`)
  }
}

export class LocalAudioStorage implements AudioStorage {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    assertSafeKey(key)
    const full = path.resolve(this.root, key)
    const root = path.resolve(this.root)
    if (full !== root && !full.startsWith(root + path.sep)) {
      throw new Error(`Invalid storage key: ${key}`)
    }
    return full
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const full = this.resolve(key)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, bytes)
  }

  async get(key: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.resolve(key)))
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.resolve(key))
      return true
    } catch {
      return false
    }
  }

  async url(key: string): Promise<string> {
    assertSafeKey(key)
    return `/api/audio/${encodeURIComponent(key)}`
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/adapters/storage/__tests__/local.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/adapters/storage
git commit -m "feat: add storage adapter interface with local filesystem backend"
```

---

### Task 6: Adapter factory with fail-fast configuration

**Files:**
- Create: `lib/adapters/index.ts`
- Test: `lib/adapters/__tests__/index.test.ts`

**Interfaces:**
- Consumes: `AudioStorage`, `LocalAudioStorage` from Task 5
- Produces: `selectStorageKind(env: NodeJS.ProcessEnv): 'local' | 'supabase'` (throws on ambiguous or missing configuration) and `getAdapters(): { storage: AudioStorage }`.

Only the local backend exists in this plan; Supabase arrives in plan 4. `selectStorageKind` already recognises it so the failure message is accurate rather than misleading.

- [ ] **Step 1: Write the failing test**

`lib/adapters/__tests__/index.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { selectStorageKind } from '../index'

describe('selectStorageKind', () => {
  it('selects local when LOCAL_STORAGE_DIR is set', () => {
    expect(selectStorageKind({ LOCAL_STORAGE_DIR: './storage' })).toBe('local')
  })

  it('selects supabase when both Supabase variables are set', () => {
    expect(
      selectStorageKind({
        SUPABASE_URL: 'https://x.supabase.co',
        SUPABASE_SERVICE_KEY: 'key',
      }),
    ).toBe('supabase')
  })

  it('fails when nothing is configured', () => {
    expect(() => selectStorageKind({})).toThrow(/LOCAL_STORAGE_DIR/)
  })

  it('fails when both backends are configured', () => {
    expect(() =>
      selectStorageKind({
        LOCAL_STORAGE_DIR: './storage',
        SUPABASE_URL: 'https://x.supabase.co',
        SUPABASE_SERVICE_KEY: 'key',
      }),
    ).toThrow(/both/i)
  })

  it('fails when Supabase configuration is partial', () => {
    expect(() =>
      selectStorageKind({ SUPABASE_URL: 'https://x.supabase.co' }),
    ).toThrow(/SUPABASE_SERVICE_KEY/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: FAIL — cannot resolve `../index`.

- [ ] **Step 3: Write the implementation**

`lib/adapters/index.ts`:
```ts
import { LocalAudioStorage } from './storage/local'
import type { AudioStorage } from './storage/types'

export type StorageKind = 'local' | 'supabase'

export function selectStorageKind(env: NodeJS.ProcessEnv): StorageKind {
  const hasLocal = Boolean(env.LOCAL_STORAGE_DIR)
  const hasSupabaseUrl = Boolean(env.SUPABASE_URL)
  const hasSupabaseKey = Boolean(env.SUPABASE_SERVICE_KEY)

  if (hasSupabaseUrl !== hasSupabaseKey) {
    throw new Error(
      'Supabase storage is partially configured. Set both SUPABASE_URL and SUPABASE_SERVICE_KEY, or neither.',
    )
  }
  if (hasLocal && hasSupabaseUrl) {
    throw new Error(
      'Storage is configured for both backends. Set LOCAL_STORAGE_DIR or the SUPABASE_* pair, not both.',
    )
  }
  if (hasSupabaseUrl) return 'supabase'
  if (hasLocal) return 'local'

  throw new Error(
    'No storage backend configured. Set LOCAL_STORAGE_DIR for filesystem storage, or SUPABASE_URL and SUPABASE_SERVICE_KEY for Supabase Storage.',
  )
}

let cached: { storage: AudioStorage } | null = null

export function getAdapters(): { storage: AudioStorage } {
  if (cached) return cached

  const kind = selectStorageKind(process.env)
  if (kind === 'supabase') {
    throw new Error(
      'Supabase Storage is not implemented yet. Set LOCAL_STORAGE_DIR to use filesystem storage.',
    )
  }

  cached = { storage: new LocalAudioStorage(process.env.LOCAL_STORAGE_DIR!) }
  return cached
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/adapters/__tests__/index.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/adapters/index.ts lib/adapters/__tests__
git commit -m "feat: add adapter factory with fail-fast storage configuration"
```

---

### Task 7: EPUB package parsing (container and OPF)

**Files:**
- Create: `lib/epub/xml.ts`, `lib/epub/opf.ts`
- Test: `lib/epub/__tests__/opf.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
type ManifestItem = { id: string; href: string; mediaType: string; properties: string[] }
type OpfPackage = {
  title: string
  author: string | null
  manifest: Map<string, ManifestItem>   // keyed by item id
  spine: ManifestItem[]                 // in reading order
  navItem: ManifestItem | null          // EPUB3 nav document
  ncxItem: ManifestItem | null          // EPUB2 toc.ncx
  opfDir: string
}
function findOpfPath(containerXml: string): string
function parseOpf(opfXml: string, opfPath: string): OpfPackage
function resolveHref(dir: string, href: string): string
function toArray<T>(v: T | T[] | undefined): T[]
function textOf(node: unknown): string
```

- [ ] **Step 1: Write the failing test**

`lib/epub/__tests__/opf.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { findOpfPath, parseOpf, resolveHref, toArray, textOf } from '../opf'

const CONTAINER = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

const OPF3 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title id="t">A Tale</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`

const OPF2 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Old Book</dc:title>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="ch1.html" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
  </spine>
</package>`

describe('helpers', () => {
  it('wraps a single value as an array', () => {
    expect(toArray(1)).toEqual([1])
    expect(toArray([1, 2])).toEqual([1, 2])
    expect(toArray(undefined)).toEqual([])
  })

  it('extracts text from a plain value or an attributed node', () => {
    expect(textOf('A Tale')).toBe('A Tale')
    expect(textOf({ '#text': 'A Tale', '@_id': 't' })).toBe('A Tale')
    expect(textOf(undefined)).toBe('')
  })

  it('resolves hrefs relative to the OPF directory', () => {
    expect(resolveHref('OEBPS', 'text/ch1.xhtml')).toBe('OEBPS/text/ch1.xhtml')
    expect(resolveHref('OEBPS/text', '../images/a.png')).toBe('OEBPS/images/a.png')
    expect(resolveHref('', 'ch1.xhtml')).toBe('ch1.xhtml')
  })

  it('decodes percent-encoded hrefs', () => {
    expect(resolveHref('OEBPS', 'text/ch%201.xhtml')).toBe('OEBPS/text/ch 1.xhtml')
  })
})

describe('findOpfPath', () => {
  it('reads the rootfile path', () => {
    expect(findOpfPath(CONTAINER)).toBe('OEBPS/content.opf')
  })

  it('throws on a container without a rootfile', () => {
    expect(() => findOpfPath('<container/>')).toThrow(/rootfile/i)
  })
})

describe('parseOpf', () => {
  it('extracts title and author', () => {
    const pkg = parseOpf(OPF3, 'OEBPS/content.opf')
    expect(pkg.title).toBe('A Tale')
    expect(pkg.author).toBe('Ada Lovelace')
  })

  it('returns null author when absent', () => {
    expect(parseOpf(OPF2, 'content.opf').author).toBeNull()
  })

  it('resolves spine items in reading order with absolute hrefs', () => {
    const pkg = parseOpf(OPF3, 'OEBPS/content.opf')
    expect(pkg.spine.map((i) => i.href)).toEqual([
      'OEBPS/text/ch1.xhtml',
      'OEBPS/text/ch2.xhtml',
    ])
  })

  it('finds the EPUB3 nav document by its nav property', () => {
    expect(parseOpf(OPF3, 'OEBPS/content.opf').navItem?.href).toBe(
      'OEBPS/nav.xhtml',
    )
  })

  it('finds the EPUB2 ncx by media type', () => {
    const pkg = parseOpf(OPF2, 'content.opf')
    expect(pkg.ncxItem?.href).toBe('toc.ncx')
    expect(pkg.navItem).toBeNull()
  })

  it('throws when the spine is empty', () => {
    const empty = OPF3.replace(/<spine>[\s\S]*<\/spine>/, '<spine></spine>')
    expect(() => parseOpf(empty, 'OEBPS/content.opf')).toThrow(/spine/i)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/epub/__tests__/opf.test.ts`
Expected: FAIL — cannot resolve `../opf`.

- [ ] **Step 3: Write the shared XML helper**

`lib/epub/xml.ts`:
```ts
import { XMLParser } from 'fast-xml-parser'

export function createParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
  })
}
```

- [ ] **Step 4: Write the implementation**

`lib/epub/opf.ts`:
```ts
import { createParser } from './xml'

export type ManifestItem = {
  id: string
  href: string
  mediaType: string
  properties: string[]
}

export type OpfPackage = {
  title: string
  author: string | null
  manifest: Map<string, ManifestItem>
  spine: ManifestItem[]
  navItem: ManifestItem | null
  ncxItem: ManifestItem | null
  opfDir: string
}

export function toArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

export function textOf(node: unknown): string {
  if (typeof node === 'string') return node
  if (node && typeof node === 'object' && '#text' in node) {
    return String((node as Record<string, unknown>)['#text'] ?? '')
  }
  return ''
}

export function resolveHref(dir: string, href: string): string {
  const decoded = decodeURIComponent(href.split('#')[0])
  const segments = dir ? dir.split('/') : []
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return segments.join('/')
}

export function findOpfPath(containerXml: string): string {
  const doc = createParser().parse(containerXml)
  const rootfile = toArray(doc?.container?.rootfiles?.rootfile)[0]
  const fullPath = rootfile?.['@_full-path']
  if (!fullPath) {
    throw new Error('EPUB is malformed: no rootfile found in META-INF/container.xml')
  }
  return String(fullPath)
}

export function parseOpf(opfXml: string, opfPath: string): OpfPackage {
  const doc = createParser().parse(opfXml)
  const pkg = doc?.package
  if (!pkg) throw new Error('EPUB is malformed: OPF has no package element')

  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/'))
    : ''

  const title = textOf(pkg.metadata?.title) || 'Untitled'
  const author = textOf(pkg.metadata?.creator) || null

  const manifest = new Map<string, ManifestItem>()
  for (const raw of toArray(pkg.manifest?.item)) {
    const item: ManifestItem = {
      id: String(raw['@_id']),
      href: resolveHref(opfDir, String(raw['@_href'])),
      mediaType: String(raw['@_media-type'] ?? ''),
      properties: String(raw['@_properties'] ?? '').split(/\s+/).filter(Boolean),
    }
    manifest.set(item.id, item)
  }

  const spine = toArray(pkg.spine?.itemref)
    .map((ref) => manifest.get(String(ref['@_idref'])))
    .filter((i): i is ManifestItem => Boolean(i))

  if (spine.length === 0) {
    throw new Error('EPUB is malformed: the spine contains no readable documents')
  }

  const navItem =
    [...manifest.values()].find((i) => i.properties.includes('nav')) ?? null

  const tocId = pkg.spine?.['@_toc']
  const ncxItem =
    (tocId ? manifest.get(String(tocId)) : undefined) ??
    [...manifest.values()].find(
      (i) => i.mediaType === 'application/x-dtbncx+xml',
    ) ??
    null

  return { title, author, manifest, spine, navItem, ncxItem, opfDir }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/epub/__tests__/opf.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/epub/xml.ts lib/epub/opf.ts lib/epub/__tests__/opf.test.ts
git commit -m "feat: parse EPUB container and OPF package"
```

---

### Task 8: EPUB navigation parsing (nav.xhtml and toc.ncx)

**Files:**
- Create: `lib/epub/nav.ts`
- Test: `lib/epub/__tests__/nav.test.ts`

**Interfaces:**
- Consumes: `resolveHref`, `toArray`, `createParser` from Task 7
- Produces:
```ts
type NavEntry = { title: string; href: string; fragment: string | null }
function parseNavDocument(xhtml: string, navDir: string): NavEntry[]
function parseNcx(ncxXml: string, ncxDir: string): NavEntry[]
```
`href` is resolved and fragment-free; `fragment` holds the id when the target pointed into a document.

- [ ] **Step 1: Write the failing test**

`lib/epub/__tests__/nav.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { parseNavDocument, parseNcx } from '../nav'

const NAV = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="text/ch1.xhtml">One</a></li>
        <li><a href="text/ch2.xhtml#part2">Two</a>
          <ol><li><a href="text/ch2.xhtml#sub">Two point one</a></li></ol>
        </li>
      </ol>
    </nav>
    <nav epub:type="landmarks">
      <ol><li><a href="text/ch1.xhtml">Start</a></li></ol>
    </nav>
  </body>
</html>`

const NCX = `<?xml version="1.0"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/">
  <navMap>
    <navPoint playOrder="2">
      <navLabel><text>Second</text></navLabel>
      <content src="ch2.html"/>
    </navPoint>
    <navPoint playOrder="1">
      <navLabel><text>First</text></navLabel>
      <content src="ch1.html"/>
      <navPoint playOrder="3">
        <navLabel><text>Nested</text></navLabel>
        <content src="ch1.html#mid"/>
      </navPoint>
    </navPoint>
  </navMap>
</ncx>`

describe('parseNavDocument', () => {
  it('reads the toc nav and ignores other nav elements', () => {
    const entries = parseNavDocument(NAV, 'OEBPS')
    expect(entries.map((e) => e.title)).toEqual([
      'One',
      'Two',
      'Two point one',
    ])
  })

  it('resolves hrefs and separates fragments', () => {
    const entries = parseNavDocument(NAV, 'OEBPS')
    expect(entries[0]).toEqual({
      title: 'One',
      href: 'OEBPS/text/ch1.xhtml',
      fragment: null,
    })
    expect(entries[1]).toEqual({
      title: 'Two',
      href: 'OEBPS/text/ch2.xhtml',
      fragment: 'part2',
    })
  })

  it('returns an empty list when there is no toc nav', () => {
    expect(parseNavDocument('<html><body/></html>', 'OEBPS')).toEqual([])
  })
})

describe('parseNcx', () => {
  it('reads nav points in playOrder', () => {
    expect(parseNcx(NCX, '').map((e) => e.title)).toEqual([
      'First',
      'Second',
      'Nested',
    ])
  })

  it('resolves src and separates fragments', () => {
    const nested = parseNcx(NCX, '').find((e) => e.title === 'Nested')
    expect(nested).toEqual({
      title: 'Nested',
      href: 'ch1.html',
      fragment: 'mid',
    })
  })

  it('returns an empty list for an empty navMap', () => {
    expect(parseNcx('<ncx><navMap/></ncx>', '')).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/epub/__tests__/nav.test.ts`
Expected: FAIL — cannot resolve `../nav`.

- [ ] **Step 3: Write the implementation**

`lib/epub/nav.ts`:
```ts
import { parse as parseHtml } from 'node-html-parser'
import { createParser } from './xml'
import { resolveHref, toArray, textOf } from './opf'

export type NavEntry = {
  title: string
  href: string
  fragment: string | null
}

function splitTarget(dir: string, raw: string): { href: string; fragment: string | null } {
  const hash = raw.indexOf('#')
  const fragment = hash >= 0 ? decodeURIComponent(raw.slice(hash + 1)) : null
  return { href: resolveHref(dir, raw), fragment }
}

export function parseNavDocument(xhtml: string, navDir: string): NavEntry[] {
  const root = parseHtml(xhtml)
  const navs = root.querySelectorAll('nav')
  const toc =
    navs.find((n) => (n.getAttribute('epub:type') ?? '').split(/\s+/).includes('toc')) ??
    null
  if (!toc) return []

  const entries: NavEntry[] = []
  for (const anchor of toc.querySelectorAll('a')) {
    const raw = anchor.getAttribute('href')
    const title = anchor.text.replace(/\s+/g, ' ').trim()
    if (!raw || !title) continue
    entries.push({ title, ...splitTarget(navDir, raw) })
  }
  return entries
}

type NcxPoint = {
  '@_playOrder'?: string
  navLabel?: { text?: unknown }
  content?: { '@_src'?: string }
  navPoint?: unknown
}

export function parseNcx(ncxXml: string, ncxDir: string): NavEntry[] {
  const doc = createParser().parse(ncxXml)
  const collected: { order: number; entry: NavEntry }[] = []
  let fallbackOrder = 0

  const walk = (points: NcxPoint[]): void => {
    for (const point of points) {
      const src = point.content?.['@_src']
      const title = textOf(point.navLabel?.text).replace(/\s+/g, ' ').trim()
      fallbackOrder += 1
      if (src && title) {
        const order = point['@_playOrder']
          ? Number(point['@_playOrder'])
          : fallbackOrder
        collected.push({ order, entry: { title, ...splitTarget(ncxDir, src) } })
      }
      walk(toArray(point.navPoint) as NcxPoint[])
    }
  }

  walk(toArray(doc?.ncx?.navMap?.navPoint) as NcxPoint[])
  collected.sort((a, b) => a.order - b.order)
  return collected.map((c) => c.entry)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/epub/__tests__/nav.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/epub/nav.ts lib/epub/__tests__/nav.test.ts
git commit -m "feat: parse EPUB3 nav documents and EPUB2 ncx tables of contents"
```

---

### Task 9: HTML to text with anchor offsets

**Files:**
- Create: `lib/epub/html-to-text.ts`
- Test: `lib/epub/__tests__/html-to-text.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `htmlToText(html: string): { text: string; anchors: Record<string, number> }`

Paragraphs are separated by `\n\n`. `anchors` maps each element `id` to the character offset in `text` where that element's content begins — this is what lets a single spine document be split into multiple chapters at fragment targets. Elements marked `epub:type="noteref"` are dropped here, which is the structural way to remove footnote markers (spec §5); regex cleanup in Task 11 is only a backstop.

- [ ] **Step 1: Write the failing test**

`lib/epub/__tests__/html-to-text.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { htmlToText } from '../html-to-text'

describe('htmlToText', () => {
  it('separates block elements into paragraphs', () => {
    const { text } = htmlToText('<body><p>One.</p><p>Two.</p></body>')
    expect(text).toBe('One.\n\nTwo.')
  })

  it('collapses whitespace inside a paragraph', () => {
    const { text } = htmlToText('<p>One\n   two\t three</p>')
    expect(text).toBe('One two three')
  })

  it('keeps inline elements inline', () => {
    const { text } = htmlToText('<p>A <em>bold</em> claim.</p>')
    expect(text).toBe('A bold claim.')
  })

  it('decodes HTML entities', () => {
    const { text } = htmlToText('<p>Tom &amp; Jerry &#8212; friends</p>')
    expect(text).toBe('Tom & Jerry — friends')
  })

  it('drops script, style and pagebreak content', () => {
    const { text } = htmlToText(
      '<body><script>var a=1</script><style>p{}</style>' +
        '<span epub:type="pagebreak">12</span><p>Real.</p></body>',
    )
    expect(text).toBe('Real.')
  })

  it('drops footnote reference markers', () => {
    const { text } = htmlToText(
      '<p>A claim<a epub:type="noteref" href="#n1">1</a> follows.</p>',
    )
    expect(text).toBe('A claim follows.')
  })

  it('records anchor offsets for elements with ids', () => {
    const { text, anchors } = htmlToText(
      '<body><p id="a">First.</p><p id="b">Second.</p></body>',
    )
    expect(anchors.a).toBe(0)
    expect(anchors.b).toBe(text.indexOf('Second.'))
  })

  it('ignores empty blocks', () => {
    const { text } = htmlToText('<body><p></p><p>  </p><p>Real.</p></body>')
    expect(text).toBe('Real.')
  })

  it('returns empty text for an image-only document', () => {
    const { text } = htmlToText('<body><img src="page1.png"/></body>')
    expect(text).toBe('')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/epub/__tests__/html-to-text.test.ts`
Expected: FAIL — cannot resolve `../html-to-text`.

- [ ] **Step 3: Write the implementation**

`lib/epub/html-to-text.ts`:
```ts
import { parse as parseHtml, HTMLElement, NodeType } from 'node-html-parser'

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'aside', 'blockquote', 'pre',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'tr', 'td', 'th', 'figcaption', 'header', 'footer', 'main', 'br', 'hr',
])

const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'svg', 'img', 'audio', 'video'])

const SKIP_EPUB_TYPES = new Set(['pagebreak', 'noteref', 'footnote', 'rearnote', 'endnote'])

export function htmlToText(html: string): {
  text: string
  anchors: Record<string, number>
} {
  const root = parseHtml(html)
  const paragraphs: string[] = []
  const anchors: Record<string, number> = {}
  let buffer = ''
  let committed = 0

  const nextOffset = (): number =>
    paragraphs.length === 0 ? 0 : committed + 2

  const flush = (): void => {
    const cleaned = buffer.replace(/\s+/g, ' ').trim()
    buffer = ''
    if (!cleaned) return
    if (paragraphs.length > 0) committed += 2
    paragraphs.push(cleaned)
    committed += cleaned.length
  }

  const visit = (node: HTMLElement): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === NodeType.TEXT_NODE) {
        buffer += child.text
        continue
      }
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue

      const el = child as HTMLElement
      const tag = el.rawTagName?.toLowerCase() ?? ''
      if (SKIP_TAGS.has(tag)) continue

      const epubType = (el.getAttribute('epub:type') ?? '').split(/\s+/)
      if (epubType.some((t) => SKIP_EPUB_TYPES.has(t))) continue

      const isBlock = BLOCK_TAGS.has(tag)
      if (isBlock) flush()

      const id = el.getAttribute('id')
      if (id) anchors[id] = nextOffset()

      visit(el)
      if (isBlock) flush()
    }
  }

  visit(root)
  flush()

  return { text: paragraphs.join('\n\n'), anchors }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/epub/__tests__/html-to-text.test.ts`
Expected: PASS, 9 tests.

**Known risk on the namespaced attribute.** `getAttribute('epub:type')` depends on node-html-parser preserving the colon in attribute names. If the pagebreak or noteref test fails, read the attribute defensively instead of changing the tests:

```ts
const epubTypeAttr =
  el.getAttribute('epub:type') ?? el.getAttribute('epubtype') ?? el.getAttribute('type') ?? ''
```

Keep the `type` fallback last — it is only consulted when neither namespaced form is present.

- [ ] **Step 5: Commit**

```bash
git add lib/epub/html-to-text.ts lib/epub/__tests__/html-to-text.test.ts
git commit -m "feat: convert EPUB xhtml to text with anchor offsets"
```

---

### Task 10: EPUB parse orchestration

**Files:**
- Create: `lib/epub/parse.ts`
- Test: `lib/epub/__tests__/parse.test.ts`, `lib/epub/__tests__/fixtures.ts`

**Interfaces:**
- Consumes: Tasks 7–9
- Produces:
```ts
type ParsedChapter = { index: number; title: string; text: string }
type ParsedBook = { title: string; author: string | null; chapters: ParsedChapter[] }
function parseEpub(data: ArrayBuffer | Uint8Array, onProgress?: (done: number, total: number) => void): Promise<ParsedBook>
class EpubParseError extends Error {}
```

Chapter assembly: each spine document is converted to text. A nav entry without a fragment starts a new chapter at that document; nav entries with fragments split the document's text at the recorded anchor offsets. A spine document with no nav entry appends to the previous chapter (front matter before the first entry becomes its own "Front Matter" chapter). If total text is near-zero, `EpubParseError` is thrown — the image-only EPUB guard from spec §5.

- [ ] **Step 1: Write the fixture builder**

`lib/epub/__tests__/fixtures.ts`:
```ts
import JSZip from 'jszip'

export function chapterHtml(paragraphs: string[], ids: string[] = []): string {
  const body = paragraphs
    .map((p, i) => `<p${ids[i] ? ` id="${ids[i]}"` : ''}>${p}</p>`)
    .join('')
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>${body}</body></html>`
}

export async function buildEpub3(files: {
  chapters: { href: string; html: string }[]
  nav: { title: string; target: string }[]
  title?: string
  author?: string
}): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip')
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  )

  const manifest = files.chapters
    .map((c, i) => `<item id="c${i}" href="${c.href}" media-type="application/xhtml+xml"/>`)
    .join('')
  const spine = files.chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')
  const navList = files.nav
    .map((n) => `<li><a href="${n.target}">${n.title}</a></li>`)
    .join('')

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>${files.title ?? 'Test Book'}</dc:title>
<dc:creator>${files.author ?? 'Test Author'}</dc:creator>
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest}</manifest>
<spine>${spine}</spine>
</package>`,
  )

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body><nav epub:type="toc"><ol>${navList}</ol></nav></body></html>`,
  )

  for (const c of files.chapters) zip.file(`OEBPS/${c.href}`, c.html)
  return zip.generateAsync({ type: 'uint8array' })
}
```

- [ ] **Step 2: Write the failing test**

`lib/epub/__tests__/parse.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { parseEpub, EpubParseError } from '../parse'
import { buildEpub3, chapterHtml } from './fixtures'

describe('parseEpub', () => {
  it('extracts metadata and chapters', async () => {
    const epub = await buildEpub3({
      title: 'A Tale',
      author: 'Ada Lovelace',
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml(['Chapter one text.']) },
        { href: 'ch2.xhtml', html: chapterHtml(['Chapter two text.']) },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Two', target: 'ch2.xhtml' },
      ],
    })

    const book = await parseEpub(epub)
    expect(book.title).toBe('A Tale')
    expect(book.author).toBe('Ada Lovelace')
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(book.chapters[0].text).toBe('Chapter one text.')
    expect(book.chapters.map((c) => c.index)).toEqual([0, 1])
  })

  it('appends a spine document with no nav entry to the previous chapter', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml(['Part one.']) },
        { href: 'ch1b.xhtml', html: chapterHtml(['Part two.']) },
      ],
      nav: [{ title: 'One', target: 'ch1.xhtml' }],
    })

    const book = await parseEpub(epub)
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0].text).toBe('Part one.\n\nPart two.')
  })

  it('puts documents before the first nav entry into front matter', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'cover.xhtml', html: chapterHtml(['Cover page.']) },
        { href: 'ch1.xhtml', html: chapterHtml(['Chapter one.']) },
      ],
      nav: [{ title: 'One', target: 'ch1.xhtml' }],
    })

    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['Front Matter', 'One'])
  })

  it('splits one document at fragment targets', async () => {
    const epub = await buildEpub3({
      chapters: [
        {
          href: 'all.xhtml',
          html: chapterHtml(
            ['First part.', 'Second part.'],
            ['start', 'mid'],
          ),
        },
      ],
      nav: [
        { title: 'One', target: 'all.xhtml#start' },
        { title: 'Two', target: 'all.xhtml#mid' },
      ],
    })

    const book = await parseEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(book.chapters[0].text).toBe('First part.')
    expect(book.chapters[1].text).toBe('Second part.')
  })

  it('reports progress per spine document', async () => {
    const epub = await buildEpub3({
      chapters: [
        { href: 'ch1.xhtml', html: chapterHtml(['One.']) },
        { href: 'ch2.xhtml', html: chapterHtml(['Two.']) },
      ],
      nav: [
        { title: 'One', target: 'ch1.xhtml' },
        { title: 'Two', target: 'ch2.xhtml' },
      ],
    })

    const seen: number[] = []
    await parseEpub(epub, (done, total) => {
      expect(total).toBe(2)
      seen.push(done)
    })
    expect(seen).toEqual([1, 2])
  })

  it('rejects an image-only EPUB', async () => {
    const epub = await buildEpub3({
      chapters: [{ href: 'p1.xhtml', html: '<html><body><img src="p1.png"/></body></html>' }],
      nav: [{ title: 'Page 1', target: 'p1.xhtml' }],
    })

    await expect(parseEpub(epub)).rejects.toThrow(EpubParseError)
    await expect(parseEpub(epub)).rejects.toThrow(/no readable text/i)
  })

  it('rejects a non-EPUB file', async () => {
    await expect(parseEpub(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      EpubParseError,
    )
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/epub/__tests__/parse.test.ts`
Expected: FAIL — cannot resolve `../parse`.

- [ ] **Step 4: Write the implementation**

`lib/epub/parse.ts`:
```ts
import JSZip from 'jszip'
import { findOpfPath, parseOpf } from './opf'
import { parseNavDocument, parseNcx, type NavEntry } from './nav'
import { htmlToText } from './html-to-text'

export type ParsedChapter = { index: number; title: string; text: string }
export type ParsedBook = {
  title: string
  author: string | null
  chapters: ParsedChapter[]
}

export class EpubParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EpubParseError'
  }
}

const MIN_TOTAL_CHARS = 200

function dirOf(p: string): string {
  return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
}

async function readText(zip: JSZip, path: string): Promise<string> {
  const file = zip.file(path)
  if (!file) throw new EpubParseError(`EPUB is missing a declared file: ${path}`)
  return file.async('string')
}

export async function parseEpub(
  data: ArrayBuffer | Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<ParsedBook> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new EpubParseError('This file is not a valid EPUB archive.')
  }

  const containerXml = zip.file('META-INF/container.xml')
  if (!containerXml) {
    throw new EpubParseError(
      'This file is not a valid EPUB: META-INF/container.xml is missing.',
    )
  }

  const opfPath = findOpfPath(await containerXml.async('string'))
  const pkg = parseOpf(await readText(zip, opfPath), opfPath)

  let nav: NavEntry[] = []
  if (pkg.navItem) {
    nav = parseNavDocument(
      await readText(zip, pkg.navItem.href),
      dirOf(pkg.navItem.href),
    )
  } else if (pkg.ncxItem) {
    nav = parseNcx(await readText(zip, pkg.ncxItem.href), dirOf(pkg.ncxItem.href))
  }

  const navByHref = new Map<string, NavEntry[]>()
  for (const entry of nav) {
    const list = navByHref.get(entry.href) ?? []
    list.push(entry)
    navByHref.set(entry.href, list)
  }

  const chapters: { title: string; parts: string[] }[] = []
  const pushPart = (title: string | null, text: string): void => {
    if (!text) return
    if (title === null && chapters.length > 0) {
      chapters[chapters.length - 1].parts.push(text)
      return
    }
    chapters.push({ title: title ?? 'Front Matter', parts: [text] })
  }

  const total = pkg.spine.length
  for (let i = 0; i < total; i += 1) {
    const doc = pkg.spine[i]
    const { text, anchors } = htmlToText(await readText(zip, doc.href))
    const entries = navByHref.get(doc.href) ?? []

    if (entries.length === 0) {
      pushPart(null, text)
    } else if (entries.length === 1 || entries.every((e) => !e.fragment)) {
      pushPart(entries[0].title, text)
    } else {
      const cuts = entries
        .map((e) => ({
          title: e.title,
          at: e.fragment != null ? (anchors[e.fragment] ?? null) : 0,
        }))
        .filter((c): c is { title: string; at: number } => c.at !== null)
        .sort((a, b) => a.at - b.at)

      if (cuts.length === 0 || cuts[0].at > 0) {
        pushPart(cuts.length === 0 ? entries[0].title : null, text.slice(0, cuts[0]?.at ?? text.length))
      }
      for (let c = 0; c < cuts.length; c += 1) {
        const end = c + 1 < cuts.length ? cuts[c + 1].at : text.length
        pushPart(cuts[c].title, text.slice(cuts[c].at, end).trim())
      }
    }

    onProgress?.(i + 1, total)
  }

  const assembled: ParsedChapter[] = chapters
    .map((c, index) => ({ index, title: c.title, text: c.parts.join('\n\n').trim() }))
    .filter((c) => c.text.length > 0)
    .map((c, index) => ({ ...c, index }))

  const totalChars = assembled.reduce((sum, c) => sum + c.text.length, 0)
  if (totalChars < MIN_TOTAL_CHARS) {
    throw new EpubParseError(
      'This EPUB contains no readable text. Image-only books (such as comics or scanned pages) cannot be narrated.',
    )
  }

  return { title: pkg.title, author: pkg.author, chapters: assembled }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/epub/__tests__/parse.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/epub/parse.ts lib/epub/__tests__/parse.test.ts lib/epub/__tests__/fixtures.ts
git commit -m "feat: assemble EPUB chapters from spine and navigation"
```

---

### Task 11: Shared text cleanup

**Files:**
- Create: `lib/text/cleanup.ts`
- Test: `lib/text/__tests__/cleanup.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `cleanupText(text: string): string`

Scope is deliberately narrow: bracketed citations and bare URLs. Footnote markers are removed structurally in Task 9 via `epub:type="noteref"`, so no digit-stripping heuristics are used here — stripping stray digits from prose would corrupt legitimate numbers.

- [ ] **Step 1: Write the failing test**

`lib/text/__tests__/cleanup.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { cleanupText } from '../cleanup'

describe('cleanupText', () => {
  it('removes bracketed numeric citations', () => {
    expect(cleanupText('A claim [12] follows.')).toBe('A claim follows.')
  })

  it('removes multi-reference citations', () => {
    expect(cleanupText('A claim [3, 4] and [5-9] follow.')).toBe(
      'A claim and follow.',
    )
  })

  it('keeps bracketed prose', () => {
    expect(cleanupText('He [the author] wrote it.')).toBe(
      'He [the author] wrote it.',
    )
  })

  it('removes bare URLs', () => {
    expect(cleanupText('See https://example.com/a?b=1 for details.')).toBe(
      'See for details.',
    )
    expect(cleanupText('See www.example.com for details.')).toBe(
      'See for details.',
    )
  })

  it('collapses the whitespace it leaves behind', () => {
    expect(cleanupText('A  claim   follows.')).toBe('A claim follows.')
  })

  it('preserves paragraph breaks', () => {
    expect(cleanupText('One.\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('normalises three or more newlines to a paragraph break', () => {
    expect(cleanupText('One.\n\n\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('repairs spacing left before punctuation', () => {
    expect(cleanupText('A claim [12].')).toBe('A claim.')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/text/__tests__/cleanup.test.ts`
Expected: FAIL — cannot resolve `../cleanup`.

- [ ] **Step 3: Write the implementation**

`lib/text/cleanup.ts`:
```ts
const CITATION = /\[\s*\d+(?:\s*[,;–—-]\s*\d+)*\s*\]/g
const URL = /\b(?:https?:\/\/|www\.)\S+/gi

export function cleanupText(text: string): string {
  return text
    .replace(CITATION, '')
    .replace(URL, '')
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .replace(/[ \t]*\n[ \t]*/g, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([.,;:!?])/g, '$1')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n')
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/text/__tests__/cleanup.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/text/cleanup.ts lib/text/__tests__/cleanup.test.ts
git commit -m "feat: strip citations and bare URLs from extracted text"
```

---

### Task 12: Sentence segmentation

**Files:**
- Create: `lib/text/sentences.ts`
- Test: `lib/text/__tests__/sentences.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
```ts
type Sentence = { text: string; start: number; end: number; endsParagraph: boolean }
function segmentSentences(text: string): Sentence[]
```
Offsets are absolute into the input text. Sentences never span a paragraph break — each paragraph is segmented independently, which is what makes `endsParagraph` reliable for the chunker.

- [ ] **Step 1: Write the failing test**

`lib/text/__tests__/sentences.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { segmentSentences } from '../sentences'

describe('segmentSentences', () => {
  it('splits on sentence boundaries', () => {
    const s = segmentSentences('One. Two. Three.')
    expect(s.map((x) => x.text)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('does not split on common abbreviations', () => {
    const s = segmentSentences('Dr. Smith arrived. He was late.')
    expect(s.map((x) => x.text)).toEqual([
      'Dr. Smith arrived.',
      'He was late.',
    ])
  })

  it('reports offsets that slice back to the sentence', () => {
    const text = 'One. Two.'
    for (const s of segmentSentences(text)) {
      expect(text.slice(s.start, s.end)).toBe(s.text)
    }
  })

  it('never spans a paragraph break', () => {
    const s = segmentSentences('One.\n\nTwo.')
    expect(s.map((x) => x.text)).toEqual(['One.', 'Two.'])
  })

  it('marks the last sentence of each paragraph', () => {
    const s = segmentSentences('One. Two.\n\nThree.')
    expect(s.map((x) => x.endsParagraph)).toEqual([false, true, true])
  })

  it('handles text with no terminal punctuation', () => {
    const s = segmentSentences('A heading with no period')
    expect(s).toHaveLength(1)
    expect(s[0].endsParagraph).toBe(true)
  })

  it('returns nothing for empty or blank input', () => {
    expect(segmentSentences('')).toEqual([])
    expect(segmentSentences('   \n\n  ')).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/text/__tests__/sentences.test.ts`
Expected: FAIL — cannot resolve `../sentences`.

- [ ] **Step 3: Write the implementation**

`lib/text/sentences.ts`:
```ts
export type Sentence = {
  text: string
  start: number
  end: number
  endsParagraph: boolean
}

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })

export function segmentSentences(text: string): Sentence[] {
  const sentences: Sentence[] = []
  const paragraphPattern = /\n{2,}/g

  let cursor = 0
  const bounds: { start: number; end: number }[] = []
  let match: RegExpExecArray | null
  while ((match = paragraphPattern.exec(text)) !== null) {
    bounds.push({ start: cursor, end: match.index })
    cursor = match.index + match[0].length
  }
  bounds.push({ start: cursor, end: text.length })

  for (const bound of bounds) {
    const paragraph = text.slice(bound.start, bound.end)
    if (!paragraph.trim()) continue

    const inParagraph: Sentence[] = []
    for (const part of segmenter.segment(paragraph)) {
      const trimmedStart = part.segment.search(/\S/)
      if (trimmedStart === -1) continue
      const raw = part.segment.slice(trimmedStart)
      const trimmed = raw.replace(/\s+$/, '')
      if (!trimmed) continue

      const start = bound.start + part.index + trimmedStart
      inParagraph.push({
        text: trimmed,
        start,
        end: start + trimmed.length,
        endsParagraph: false,
      })
    }

    if (inParagraph.length > 0) {
      inParagraph[inParagraph.length - 1].endsParagraph = true
      sentences.push(...inParagraph)
    }
  }

  return sentences
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/text/__tests__/sentences.test.ts`
Expected: PASS, 7 tests.

**Known risk on the abbreviation test.** `Intl.Segmenter` relies on ICU sentence-break suppressions for cases like `Dr.`, and coverage varies by runtime. If only the "does not split on common abbreviations" test fails, do not weaken the test — add a merge pass to `segmentSentences` that joins a sentence to the following one when it ends with a known title or abbreviation:

```ts
const ABBREVIATIONS = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e|cf|al)\.$/i

// after building `inParagraph`, before marking endsParagraph:
for (let i = inParagraph.length - 2; i >= 0; i -= 1) {
  if (!ABBREVIATIONS.test(inParagraph[i].text)) continue
  const merged = inParagraph[i]
  const next = inParagraph[i + 1]
  merged.text = paragraph.slice(merged.start - bound.start, next.end - bound.start)
  merged.end = next.end
  inParagraph.splice(i + 1, 1)
}
```

- [ ] **Step 5: Commit**

```bash
git add lib/text/sentences.ts lib/text/__tests__/sentences.test.ts
git commit -m "feat: segment text into sentences with absolute offsets"
```

---

### Task 13: Semantic chunker

**Files:**
- Create: `lib/text/chunk.ts`
- Test: `lib/text/__tests__/chunk.test.ts`

**Interfaces:**
- Consumes: `segmentSentences`, `Sentence` from Task 12
- Produces:
```ts
type TextChunk = {
  text: string
  charStart: number
  charEnd: number
  wordCount: number
  sentenceOffsets: { start: number; end: number }[]  // relative to chunk.text
}
function chunkText(text: string, opts?: { minWords?: number; maxWords?: number }): TextChunk[]
```
Defaults `minWords: 150`, `maxWords: 250` (spec §6). Chunking is per chapter — the caller never passes text spanning chapters, which is how the "never cross a chapter" invariant holds.

- [ ] **Step 1: Write the failing test**

`lib/text/__tests__/chunk.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { chunkText } from '../chunk'

const sentence = (n: number, words = 10) =>
  `${Array.from({ length: words - 1 }, (_, i) => `w${n}x${i}`).join(' ')} end${n}.`

const paragraph = (start: number, count: number, words = 10) =>
  Array.from({ length: count }, (_, i) => sentence(start + i, words)).join(' ')

describe('chunkText', () => {
  it('returns one chunk for short text', () => {
    const chunks = chunkText('One. Two. Three.')
    expect(chunks).toHaveLength(1)
    expect(chunks[0].text).toBe('One. Two. Three.')
  })

  it('returns nothing for blank text', () => {
    expect(chunkText('')).toEqual([])
    expect(chunkText('   ')).toEqual([])
  })

  it('keeps every chunk at or under the maximum word count', () => {
    const text = [paragraph(0, 30), paragraph(30, 30), paragraph(60, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(chunk.wordCount).toBeLessThanOrEqual(250)
    }
  })

  it('never splits mid-sentence', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(chunk.text.trim()).toMatch(/(\.|\?|!)$/)
    }
  })

  it('prefers to break at paragraph boundaries', () => {
    const text = [paragraph(0, 18), paragraph(18, 18)].join('\n\n')
    const chunks = chunkText(text)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].text).not.toContain('\n\n')
  })

  it('splits a single oversized paragraph at sentence boundaries', () => {
    const chunks = chunkText(paragraph(0, 60))
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.wordCount).toBeLessThanOrEqual(250)
    }
  })

  it('reports offsets that slice back to the chunk text', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    for (const chunk of chunkText(text)) {
      expect(text.slice(chunk.charStart, chunk.charEnd)).toBe(chunk.text)
    }
  })

  it('covers the text in order without overlapping', () => {
    const text = [paragraph(0, 30), paragraph(30, 30)].join('\n\n')
    const chunks = chunkText(text)
    for (let i = 1; i < chunks.length; i += 1) {
      expect(chunks[i].charStart).toBeGreaterThanOrEqual(chunks[i - 1].charEnd)
    }
  })

  it('records sentence offsets relative to the chunk', () => {
    const chunks = chunkText('One. Two. Three.')
    const chunk = chunks[0]
    expect(chunk.sentenceOffsets[0]).toEqual({ start: 0, end: 4 })
    for (const offset of chunk.sentenceOffsets) {
      expect(chunk.text.slice(offset.start, offset.end).length).toBeGreaterThan(0)
    }
    expect(chunk.text.slice(chunk.sentenceOffsets[1].start, chunk.sentenceOffsets[1].end)).toBe('Two.')
  })

  it('honours custom bounds', () => {
    const chunks = chunkText(paragraph(0, 20), { minWords: 20, maxWords: 40 })
    for (const chunk of chunks) {
      expect(chunk.wordCount).toBeLessThanOrEqual(40)
    }
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/text/__tests__/chunk.test.ts`
Expected: FAIL — cannot resolve `../chunk`.

- [ ] **Step 3: Write the implementation**

`lib/text/chunk.ts`:
```ts
import { segmentSentences, type Sentence } from './sentences'

export type TextChunk = {
  text: string
  charStart: number
  charEnd: number
  wordCount: number
  sentenceOffsets: { start: number; end: number }[]
}

function countWords(text: string): number {
  const matches = text.match(/\S+/g)
  return matches ? matches.length : 0
}

export function chunkText(
  text: string,
  opts: { minWords?: number; maxWords?: number } = {},
): TextChunk[] {
  const minWords = opts.minWords ?? 150
  const maxWords = opts.maxWords ?? 250

  const sentences = segmentSentences(text)
  if (sentences.length === 0) return []

  const chunks: TextChunk[] = []
  let current: Sentence[] = []
  let words = 0

  const flush = (): void => {
    if (current.length === 0) return
    const charStart = current[0].start
    const charEnd = current[current.length - 1].end
    const slice = text.slice(charStart, charEnd)
    chunks.push({
      text: slice,
      charStart,
      charEnd,
      wordCount: countWords(slice),
      sentenceOffsets: current.map((s) => ({
        start: s.start - charStart,
        end: s.end - charStart,
      })),
    })
    current = []
    words = 0
  }

  for (const sentence of sentences) {
    const sentenceWords = countWords(sentence.text)

    if (current.length > 0 && words + sentenceWords > maxWords) flush()

    current.push(sentence)
    words += sentenceWords

    if (words >= maxWords) flush()
    else if (words >= minWords && sentence.endsParagraph) flush()
  }

  flush()
  return chunks
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/text/__tests__/chunk.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/text/chunk.ts lib/text/__tests__/chunk.test.ts
git commit -m "feat: add semantic chunker with paragraph-preferred boundaries"
```

---

### Task 14: Ingest persistence

**Files:**
- Create: `lib/pipeline/ingest.ts`
- Test: `lib/pipeline/__tests__/ingest.test.ts`

**Interfaces:**
- Consumes: `db`, schema from Task 2; `cleanupText` from Task 11; `chunkText` from Task 13
- Produces:
```ts
type ChapterInput = { index: number; title: string; text: string }
function createBook(userId: string, input: { title: string; author: string | null; sourceFilename: string }): Promise<string>
function addChapters(userId: string, bookId: string, input: ChapterInput[]): Promise<{ chapters: number; chunks: number }>
function finalizeBook(userId: string, bookId: string): Promise<void>
function listBooks(userId: string): Promise<(Book & { chunkCount: number })[]>
function getBookWithContent(userId: string, bookId: string): Promise<{ book: Book; chapters: Chapter[]; chunks: Chunk[] } | null>
```

Every function takes `userId` and scopes its queries by it (spec §4). Chunk `index` is global across the book and continues from the highest existing index, so batched chapter uploads stay correctly ordered.

- [ ] **Step 1: Write the failing test**

`lib/pipeline/__tests__/ingest.test.ts`:
```ts
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'

const TEST_DB = process.env.DATABASE_URL_TEST
// Requires Postgres. Start one with:
//   docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
//   createdb audiobook_test  (or: psql -c 'create database audiobook_test')
// then: DATABASE_URL=$DATABASE_URL_TEST npx drizzle-kit migrate

describe.skipIf(!TEST_DB)('ingest', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let ingest: typeof import('../ingest')
  let userId: string

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    ingest = await import('../ingest')
  })

  beforeEach(async () => {
    await db.delete(schema.books)
    await db.delete(schema.users)
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
  })

  it('creates a book in the uploaded state', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: 'Ada',
      sourceFilename: 'tale.epub',
    })
    const books = await ingest.listBooks(userId)
    expect(books).toHaveLength(1)
    expect(books[0].id).toBe(bookId)
    expect(books[0].status).toBe('uploaded')
  })

  it('persists chapters and chunks', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    const result = await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence. Second sentence.' },
      { index: 1, title: 'Two', text: 'Third sentence.' },
    ])
    expect(result.chapters).toBe(2)
    expect(result.chunks).toBeGreaterThanOrEqual(2)

    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    expect(content?.chunks.every((c) => c.status === 'pending')).toBe(true)
  })

  it('numbers chunks sequentially across batches', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence.' },
    ])
    await ingest.addChapters(userId, bookId, [
      { index: 1, title: 'Two', text: 'Second sentence.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chunks.map((c) => c.index)).toEqual([0, 1])
  })

  it('applies cleanup before chunking', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'A claim [12] follows. See https://example.com now.' },
    ])
    const content = await ingest.getBookWithContent(userId, bookId)
    expect(content?.chunks[0].rawText).not.toContain('[12]')
    expect(content?.chunks[0].rawText).not.toContain('example.com')
  })

  it('marks the book ready on finalize', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    await ingest.addChapters(userId, bookId, [
      { index: 0, title: 'One', text: 'First sentence.' },
    ])
    await ingest.finalizeBook(userId, bookId)
    const books = await ingest.listBooks(userId)
    expect(books[0].status).toBe('ready')
  })

  it('refuses to touch another user’s book', async () => {
    const bookId = await ingest.createBook(userId, {
      title: 'A Tale',
      author: null,
      sourceFilename: 'tale.epub',
    })
    const other = crypto.randomUUID()
    await db.insert(schema.users).values({ id: other, email: `${other}@test.dev` })

    await expect(
      ingest.addChapters(other, bookId, [
        { index: 0, title: 'One', text: 'Text.' },
      ]),
    ).rejects.toThrow(/not found/i)
    expect(await ingest.getBookWithContent(other, bookId)).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/pipeline/__tests__/ingest.test.ts`
Expected: FAIL — cannot resolve `../ingest` (or SKIPPED if `DATABASE_URL_TEST` is unset; start Postgres per the comment in the test and re-run before proceeding).

- [ ] **Step 3: Write the implementation**

`lib/pipeline/ingest.ts`:
```ts
import { and, eq, asc, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  books,
  chapters,
  chunks,
  type Book,
  type Chapter,
  type Chunk,
  type NewChunk,
} from '@/lib/db/schema'
import { cleanupText } from '@/lib/text/cleanup'
import { chunkText } from '@/lib/text/chunk'

export type ChapterInput = { index: number; title: string; text: string }

async function ownedBook(userId: string, bookId: string): Promise<Book> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) throw new Error('Book not found')
  return book
}

export async function createBook(
  userId: string,
  input: { title: string; author: string | null; sourceFilename: string },
): Promise<string> {
  const [row] = await db
    .insert(books)
    .values({
      userId,
      title: input.title,
      author: input.author,
      sourceFilename: input.sourceFilename,
      status: 'uploaded',
    })
    .returning({ id: books.id })
  return row.id
}

export async function addChapters(
  userId: string,
  bookId: string,
  input: ChapterInput[],
): Promise<{ chapters: number; chunks: number }> {
  await ownedBook(userId, bookId)

  const [{ next }] = await db
    .select({ next: sql<number>`coalesce(max(${chunks.index}) + 1, 0)` })
    .from(chunks)
    .where(eq(chunks.bookId, bookId))

  let chunkIndex = Number(next)
  let written = 0

  for (const chapter of input) {
    const text = cleanupText(chapter.text)
    const [row] = await db
      .insert(chapters)
      .values({
        bookId,
        index: chapter.index,
        title: chapter.title,
        charStart: 0,
        charEnd: text.length,
      })
      .returning({ id: chapters.id })

    const pieces = chunkText(text)
    if (pieces.length === 0) continue

    const values: NewChunk[] = pieces.map((piece) => ({
      bookId,
      chapterId: row.id,
      index: chunkIndex++,
      rawText: piece.text,
      wordCount: piece.wordCount,
      charStart: piece.charStart,
      charEnd: piece.charEnd,
      sentenceOffsets: piece.sentenceOffsets,
      status: 'pending' as const,
    }))

    await db.insert(chunks).values(values)
    written += values.length
  }

  await db
    .update(books)
    .set({ status: 'parsing', updatedAt: new Date() })
    .where(eq(books.id, bookId))

  return { chapters: input.length, chunks: written }
}

export async function finalizeBook(userId: string, bookId: string): Promise<void> {
  await ownedBook(userId, bookId)
  await db
    .update(books)
    .set({ status: 'ready', updatedAt: new Date() })
    .where(eq(books.id, bookId))
}

export async function listBooks(
  userId: string,
): Promise<(Book & { chunkCount: number })[]> {
  const rows = await db
    .select({
      book: books,
      chunkCount: sql<number>`count(${chunks.id})::int`,
    })
    .from(books)
    .leftJoin(chunks, eq(chunks.bookId, books.id))
    .where(eq(books.userId, userId))
    .groupBy(books.id)
    .orderBy(asc(books.createdAt))

  return rows.map((r) => ({ ...r.book, chunkCount: r.chunkCount }))
}

export async function getBookWithContent(
  userId: string,
  bookId: string,
): Promise<{ book: Book; chapters: Chapter[]; chunks: Chunk[] } | null> {
  const [book] = await db
    .select()
    .from(books)
    .where(and(eq(books.id, bookId), eq(books.userId, userId)))
    .limit(1)
  if (!book) return null

  const [bookChapters, bookChunks] = await Promise.all([
    db.select().from(chapters).where(eq(chapters.bookId, bookId)).orderBy(asc(chapters.index)),
    db.select().from(chunks).where(eq(chunks.bookId, bookId)).orderBy(asc(chunks.index)),
  ])

  return { book, chapters: bookChapters, chunks: bookChunks }
}
```

- [ ] **Step 4: Run the migration against the test database and run the test**

```bash
DATABASE_URL=$DATABASE_URL_TEST npx drizzle-kit migrate
npx vitest run lib/pipeline/__tests__/ingest.test.ts
```
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/pipeline
git commit -m "feat: persist parsed chapters as chunked, user-scoped rows"
```

---

### Task 15: Ingestion API routes

**Files:**
- Create: `app/api/books/route.ts`, `app/api/books/[id]/chapters/route.ts`, `app/api/books/[id]/finalize/route.ts`
- Test: `app/api/books/__tests__/validation.test.ts`
- Create: `lib/api/validation.ts`

**Interfaces:**
- Consumes: `requireUserId` from Task 4; `createBook`, `addChapters`, `finalizeBook`, `listBooks` from Task 14
- Produces: `parseCreateBookBody(body: unknown)`, `parseChaptersBody(body: unknown)` (both throw `ValidationError`), `class ValidationError extends Error`, and the three route handlers.

Validation lives in a pure module so it is testable without spinning up route handlers.

- [ ] **Step 1: Write the failing test**

`app/api/books/__tests__/validation.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import {
  parseCreateBookBody,
  parseChaptersBody,
  ValidationError,
} from '@/lib/api/validation'

describe('parseCreateBookBody', () => {
  it('accepts a valid body', () => {
    expect(
      parseCreateBookBody({
        title: 'A Tale',
        author: 'Ada',
        sourceFilename: 'tale.epub',
      }),
    ).toEqual({ title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub' })
  })

  it('defaults a missing author to null', () => {
    expect(
      parseCreateBookBody({ title: 'A Tale', sourceFilename: 'tale.epub' }).author,
    ).toBeNull()
  })

  it('rejects a missing title', () => {
    expect(() => parseCreateBookBody({ sourceFilename: 'a.epub' })).toThrow(
      ValidationError,
    )
  })

  it('rejects a non-epub filename', () => {
    expect(() =>
      parseCreateBookBody({ title: 'A', sourceFilename: 'a.pdf' }),
    ).toThrow(/epub/i)
  })

  it('rejects an over-long title', () => {
    expect(() =>
      parseCreateBookBody({ title: 'x'.repeat(600), sourceFilename: 'a.epub' }),
    ).toThrow(ValidationError)
  })
})

describe('parseChaptersBody', () => {
  it('accepts a valid batch', () => {
    const parsed = parseChaptersBody({
      chapters: [{ index: 0, title: 'One', text: 'Text.' }],
    })
    expect(parsed).toHaveLength(1)
    expect(parsed[0].index).toBe(0)
  })

  it('rejects an empty batch', () => {
    expect(() => parseChaptersBody({ chapters: [] })).toThrow(ValidationError)
  })

  it('rejects a non-array', () => {
    expect(() => parseChaptersBody({ chapters: 'no' })).toThrow(ValidationError)
  })

  it('rejects a negative index', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: -1, title: 'a', text: 'b' }] }),
    ).toThrow(ValidationError)
  })

  it('rejects a chapter with non-string text', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: 0, title: 'a', text: 42 }] }),
    ).toThrow(ValidationError)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/books/__tests__/validation.test.ts`
Expected: FAIL — cannot resolve `@/lib/api/validation`.

- [ ] **Step 3: Write the validation module**

`lib/api/validation.ts`:
```ts
export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

const MAX_TITLE = 500

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object')
  }
  return body as Record<string, unknown>
}

export function parseCreateBookBody(body: unknown): {
  title: string
  author: string | null
  sourceFilename: string
} {
  const raw = asRecord(body)

  const title = raw.title
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) {
    throw new ValidationError('title must be a non-empty string under 500 characters')
  }

  const sourceFilename = raw.sourceFilename
  if (typeof sourceFilename !== 'string' || !sourceFilename.toLowerCase().endsWith('.epub')) {
    throw new ValidationError('sourceFilename must be an .epub file')
  }

  const author =
    typeof raw.author === 'string' && raw.author.trim() ? raw.author : null

  return { title: title.trim(), author, sourceFilename }
}

export function parseChaptersBody(
  body: unknown,
): { index: number; title: string; text: string }[] {
  const raw = asRecord(body)
  const list = raw.chapters
  if (!Array.isArray(list) || list.length === 0) {
    throw new ValidationError('chapters must be a non-empty array')
  }

  return list.map((entry) => {
    const chapter = asRecord(entry)
    const index = chapter.index
    const title = chapter.title
    const text = chapter.text

    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
      throw new ValidationError('chapter.index must be a non-negative integer')
    }
    if (typeof title !== 'string' || !title.trim()) {
      throw new ValidationError('chapter.title must be a non-empty string')
    }
    if (typeof text !== 'string') {
      throw new ValidationError('chapter.text must be a string')
    }
    return { index, title: title.trim().slice(0, MAX_TITLE), text }
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/books/__tests__/validation.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Write the route handlers**

`app/api/books/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { createBook, listBooks } from '@/lib/pipeline/ingest'
import { parseCreateBookBody, ValidationError } from '@/lib/api/validation'

export async function GET() {
  try {
    const userId = await requireUserId()
    return NextResponse.json({ books: await listBooks(userId) })
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
}

export async function POST(request: Request) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const input = parseCreateBookBody(await request.json())
    return NextResponse.json({ id: await createBook(userId, input) }, { status: 201 })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to create book' }, { status: 500 })
  }
}
```

`app/api/books/[id]/chapters/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { addChapters } from '@/lib/pipeline/ingest'
import { parseChaptersBody, ValidationError } from '@/lib/api/validation'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  try {
    const input = parseChaptersBody(await request.json())
    return NextResponse.json(await addChapters(userId, id, input))
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof Error && /not found/i.test(err.message)) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to add chapters' }, { status: 500 })
  }
}
```

`app/api/books/[id]/finalize/route.ts`:
```ts
import { NextResponse } from 'next/server'
import { requireUserId } from '@/lib/auth'
import { finalizeBook } from '@/lib/pipeline/ingest'

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let userId: string
  try {
    userId = await requireUserId()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  try {
    await finalizeBook(userId, id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof Error && /not found/i.test(err.message)) {
      return NextResponse.json({ error: 'Book not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Failed to finalize book' }, { status: 500 })
  }
}
```

- [ ] **Step 6: Run the full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/api app/api/books
git commit -m "feat: add ingestion API routes with request validation"
```

---

### Task 16: Library page with client-side upload

**Files:**
- Create: `lib/upload/client.ts`, `components/library/UploadDropzone.tsx`, `components/library/BookCard.tsx`, `app/library/page.tsx`
- Test: `lib/upload/__tests__/batching.test.ts`

**Interfaces:**
- Consumes: `parseEpub`, `ParsedChapter` from Task 10; the routes from Task 15
- Produces: `batchChapters(chapters: ParsedChapter[], maxChars?: number): ParsedChapter[][]` and `uploadBook(file: File, onStage: (stage: UploadStage) => void): Promise<string>` where `type UploadStage = { phase: 'parsing' | 'uploading' | 'done'; done: number; total: number }`.

Batching is the piece that keeps each POST under Vercel's 4.5 MB body cap, so it is unit tested separately from the network call.

- [ ] **Step 1: Write the failing test**

`lib/upload/__tests__/batching.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { batchChapters } from '../client'

const chapter = (index: number, chars: number) => ({
  index,
  title: `Ch ${index}`,
  text: 'x'.repeat(chars),
})

describe('batchChapters', () => {
  it('keeps small books in a single batch', () => {
    const batches = batchChapters([chapter(0, 100), chapter(1, 100)])
    expect(batches).toHaveLength(1)
    expect(batches[0]).toHaveLength(2)
  })

  it('splits when the cumulative size exceeds the limit', () => {
    const batches = batchChapters(
      [chapter(0, 600), chapter(1, 600), chapter(2, 600)],
      1000,
    )
    expect(batches).toHaveLength(3)
  })

  it('never drops or reorders chapters', () => {
    const input = Array.from({ length: 10 }, (_, i) => chapter(i, 400))
    const flat = batchChapters(input, 1000).flat()
    expect(flat.map((c) => c.index)).toEqual(input.map((c) => c.index))
  })

  it('puts an oversized chapter in a batch of its own', () => {
    const batches = batchChapters([chapter(0, 100), chapter(1, 5000)], 1000)
    expect(batches).toHaveLength(2)
    expect(batches[1]).toHaveLength(1)
  })

  it('returns nothing for an empty list', () => {
    expect(batchChapters([])).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/upload/__tests__/batching.test.ts`
Expected: FAIL — cannot resolve `../client`.

- [ ] **Step 3: Write the upload client**

`lib/upload/client.ts`:
```ts
import { parseEpub, type ParsedChapter } from '@/lib/epub/parse'

const MAX_BATCH_CHARS = 1_000_000

export type UploadStage = {
  phase: 'parsing' | 'uploading' | 'done'
  done: number
  total: number
}

export function batchChapters(
  chapters: ParsedChapter[],
  maxChars: number = MAX_BATCH_CHARS,
): ParsedChapter[][] {
  const batches: ParsedChapter[][] = []
  let current: ParsedChapter[] = []
  let size = 0

  for (const chapter of chapters) {
    if (current.length > 0 && size + chapter.text.length > maxChars) {
      batches.push(current)
      current = []
      size = 0
    }
    current.push(chapter)
    size += chapter.text.length
  }

  if (current.length > 0) batches.push(current)
  return batches
}

async function postJson(url: string, body: unknown): Promise<Response> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    throw new Error(detail.error ?? `Request failed (${response.status})`)
  }
  return response
}

export async function uploadBook(
  file: File,
  onStage: (stage: UploadStage) => void,
): Promise<string> {
  const buffer = await file.arrayBuffer()

  const book = await parseEpub(buffer, (done, total) =>
    onStage({ phase: 'parsing', done, total }),
  )

  const created = await postJson('/api/books', {
    title: book.title,
    author: book.author,
    sourceFilename: file.name,
  })
  const { id } = (await created.json()) as { id: string }

  const batches = batchChapters(book.chapters)
  for (let i = 0; i < batches.length; i += 1) {
    await postJson(`/api/books/${id}/chapters`, { chapters: batches[i] })
    onStage({ phase: 'uploading', done: i + 1, total: batches.length })
  }

  await postJson(`/api/books/${id}/finalize`, {})
  onStage({ phase: 'done', done: 1, total: 1 })
  return id
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/upload/__tests__/batching.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Build the dropzone**

`components/library/UploadDropzone.tsx`:
```tsx
'use client'

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Upload, Loader2 } from 'lucide-react'
import { uploadBook, type UploadStage } from '@/lib/upload/client'

export function UploadDropzone() {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<UploadStage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  const busy = stage !== null && stage.phase !== 'done'

  async function handleFile(file: File) {
    setError(null)
    setStage({ phase: 'parsing', done: 0, total: 1 })
    try {
      await uploadBook(file, setStage)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setStage(null)
    }
  }

  const label = !stage
    ? 'Drop an EPUB here, or click to choose one'
    : stage.phase === 'parsing'
      ? `Reading book… ${stage.done}/${stage.total} sections`
      : `Uploading… ${stage.done}/${stage.total} batches`

  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file) void handleFile(file)
        }}
        className={`flex w-full flex-col items-center gap-3 rounded-xl border border-dashed p-10 transition ${
          dragging
            ? 'border-neutral-400 bg-neutral-900'
            : 'border-neutral-700 hover:border-neutral-500'
        } disabled:opacity-60`}
      >
        {busy ? (
          <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
        ) : (
          <Upload className="h-6 w-6 text-neutral-400" />
        )}
        <span className="text-sm text-neutral-400">{label}</span>
      </button>

      <input
        ref={inputRef}
        type="file"
        accept=".epub,application/epub+zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleFile(file)
          e.target.value = ''
        }}
      />

      {error && (
        <p className="mt-3 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  )
}
```

- [ ] **Step 6: Build the book card and library page**

`components/library/BookCard.tsx`:
```tsx
import Link from 'next/link'
import { BookOpen } from 'lucide-react'

export function BookCard({
  id,
  title,
  author,
  chunkCount,
  status,
}: {
  id: string
  title: string
  author: string | null
  chunkCount: number
  status: string
}) {
  return (
    <Link
      href={`/books/${id}`}
      className="flex items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4 transition hover:border-neutral-600"
    >
      <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-neutral-500" />
      <div className="min-w-0">
        <p className="truncate font-medium">{title}</p>
        <p className="truncate text-sm text-neutral-400">
          {author ?? 'Unknown author'}
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          {chunkCount} segments · {status}
        </p>
      </div>
    </Link>
  )
}
```

`app/library/page.tsx`:
```tsx
import { requireUserId } from '@/lib/auth'
import { listBooks } from '@/lib/pipeline/ingest'
import { UploadDropzone } from '@/components/library/UploadDropzone'
import { BookCard } from '@/components/library/BookCard'

export const dynamic = 'force-dynamic'

export default async function LibraryPage() {
  const userId = await requireUserId()
  const books = await listBooks(userId)

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="mb-6 text-2xl font-semibold">Library</h1>
      <UploadDropzone />

      {books.length > 0 ? (
        <div className="mt-8 grid gap-3">
          {books.map((book) => (
            <BookCard
              key={book.id}
              id={book.id}
              title={book.title}
              author={book.author}
              chunkCount={book.chunkCount}
              status={book.status}
            />
          ))}
        </div>
      ) : (
        <p className="mt-8 text-sm text-neutral-500">
          No books yet. Upload an EPUB to get started.
        </p>
      )}
    </main>
  )
}
```

- [ ] **Step 7: Verify in the browser**

Run: `npm run dev`, sign in, and upload a real EPUB.
Expected: progress advances through parsing and uploading, then the book appears in the list with a non-zero segment count.

- [ ] **Step 8: Commit**

```bash
git add lib/upload components/library app/library
git commit -m "feat: add library page with client-side EPUB parsing and batched upload"
```

---

### Task 17: Book reader view

**Files:**
- Create: `components/reader/ChapterNav.tsx`, `components/reader/ReaderPane.tsx`, `app/books/[id]/page.tsx`
- Test: `components/reader/__tests__/ReaderPane.test.tsx`

**Interfaces:**
- Consumes: `getBookWithContent` from Task 14
- Produces: `<ReaderPane chapters={...} chunks={...} />` and `<ChapterNav chapters={...} activeId={...} />`. Chunks render with `id={`chunk-${index}`}` and `data-chunk-index`, which plan 3's player uses as scroll and highlight targets.

- [ ] **Step 1: Write the failing test**

`components/reader/__tests__/ReaderPane.test.tsx`:
```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ReaderPane } from '../ReaderPane'

const chapters = [
  { id: 'ch1', index: 0, title: 'One' },
  { id: 'ch2', index: 1, title: 'Two' },
]

const chunks = [
  { id: 'k1', chapterId: 'ch1', index: 0, rawText: 'First segment.' },
  { id: 'k2', chapterId: 'ch1', index: 1, rawText: 'Second segment.' },
  { id: 'k3', chapterId: 'ch2', index: 2, rawText: 'Third segment.' },
]

describe('ReaderPane', () => {
  it('renders chapter headings', () => {
    render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(screen.getByRole('heading', { name: 'One' })).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Two' })).toBeDefined()
  })

  it('renders every chunk under its chapter', () => {
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(container.querySelectorAll('[data-chunk-index]')).toHaveLength(3)
    expect(screen.getByText('Third segment.')).toBeDefined()
  })

  it('gives each chunk a stable id for scroll targeting', () => {
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(container.querySelector('#chunk-2')?.textContent).toBe('Third segment.')
  })

  it('prefers normalized text when present', () => {
    render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={[{ ...chunks[0], normalizedText: 'Normalized segment.' }]}
      />,
    )
    expect(screen.getByText('Normalized segment.')).toBeDefined()
  })

  it('shows an empty state when there are no chunks', () => {
    render(<ReaderPane chapters={[]} chunks={[]} />)
    expect(screen.getByText(/no text/i)).toBeDefined()
  })
})
```

- [ ] **Step 2: Add the jsdom setup and run the test**

Add to `vitest.config.ts` under `test`: `setupFiles: ['./vitest.setup.ts']`

Create `vitest.setup.ts`:
```ts
import '@testing-library/jest-dom/vitest'
```

Run: `npx vitest run components/reader/__tests__/ReaderPane.test.tsx`
Expected: FAIL — cannot resolve `../ReaderPane`.

- [ ] **Step 3: Write the components**

`components/reader/ReaderPane.tsx`:
```tsx
export type ReaderChapter = { id: string; index: number; title: string }
export type ReaderChunk = {
  id: string
  chapterId: string
  index: number
  rawText: string
  normalizedText?: string | null
}

export function ReaderPane({
  chapters,
  chunks,
  activeChunkIndex,
}: {
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  activeChunkIndex?: number
}) {
  if (chunks.length === 0) {
    return (
      <p className="text-sm text-neutral-500">
        This book has no text to display yet.
      </p>
    )
  }

  return (
    <article className="space-y-10">
      {chapters.map((chapter) => (
        <section key={chapter.id} id={`chapter-${chapter.index}`}>
          <h2 className="mb-4 text-lg font-semibold text-neutral-200">
            {chapter.title}
          </h2>
          <div className="space-y-4">
            {chunks
              .filter((chunk) => chunk.chapterId === chapter.id)
              .map((chunk) => (
                <p
                  key={chunk.id}
                  id={`chunk-${chunk.index}`}
                  data-chunk-index={chunk.index}
                  className={`leading-relaxed transition-colors ${
                    activeChunkIndex === chunk.index
                      ? 'text-neutral-50'
                      : 'text-neutral-400'
                  }`}
                >
                  {chunk.normalizedText ?? chunk.rawText}
                </p>
              ))}
          </div>
        </section>
      ))}
    </article>
  )
}
```

`components/reader/ChapterNav.tsx`:
```tsx
import type { ReaderChapter } from './ReaderPane'

export function ChapterNav({ chapters }: { chapters: ReaderChapter[] }) {
  return (
    <nav className="sticky top-8 space-y-1 text-sm">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">
        Contents
      </p>
      {chapters.map((chapter) => (
        <a
          key={chapter.id}
          href={`#chapter-${chapter.index}`}
          className="block truncate rounded px-2 py-1 text-neutral-400 hover:bg-neutral-900 hover:text-neutral-100"
        >
          {chapter.title}
        </a>
      ))}
    </nav>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/reader/__tests__/ReaderPane.test.tsx`
Expected: PASS, 5 tests.

- [ ] **Step 5: Build the book page**

`app/books/[id]/page.tsx`:
```tsx
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { requireUserId } from '@/lib/auth'
import { getBookWithContent } from '@/lib/pipeline/ingest'
import { ReaderPane } from '@/components/reader/ReaderPane'
import { ChapterNav } from '@/components/reader/ChapterNav'

export const dynamic = 'force-dynamic'

export default async function BookPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const userId = await requireUserId()
  const { id } = await params
  const content = await getBookWithContent(userId, id)
  if (!content) notFound()

  const { book, chapters, chunks } = content

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <Link
        href="/library"
        className="mb-8 inline-flex items-center gap-1 text-sm text-neutral-400 hover:text-neutral-100"
      >
        <ChevronLeft className="h-4 w-4" />
        Library
      </Link>

      <header className="mb-10">
        <h1 className="text-2xl font-semibold">{book.title}</h1>
        <p className="text-sm text-neutral-400">
          {book.author ?? 'Unknown author'} · {chunks.length} segments
        </p>
      </header>

      <div className="grid gap-10 md:grid-cols-[220px_1fr]">
        <aside className="hidden md:block">
          <ChapterNav chapters={chapters} />
        </aside>
        <ReaderPane chapters={chapters} chunks={chunks} />
      </div>
    </main>
  )
}
```

- [ ] **Step 6: Run the full suite and verify in the browser**

Run: `npm test`
Expected: PASS, all tests.

Run: `npm run dev`, open an uploaded book.
Expected: chapter navigation lists the EPUB's own table of contents, and the text renders in segments.

- [ ] **Step 7: Commit**

```bash
git add components/reader app/books vitest.setup.ts vitest.config.ts
git commit -m "feat: add book reader with chapter navigation"
```

---

## Plan Complete

At the end of Task 17 the application supports: signing in with Google behind an allowlist, uploading an EPUB that is parsed in the browser, persisting user-scoped chapters and chunks, and browsing a book by chapter. No audio yet — that is plan 2.

**Verification before declaring the plan done:**

```bash
npm test && npm run build
```

Both must pass. Then manually confirm the full path: sign in → upload a real EPUB → open it → chapter navigation matches the book's own table of contents.
