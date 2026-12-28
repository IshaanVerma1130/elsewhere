# Elsewhere

**Read the books you own, and listen along when you like.**

Elsewhere is an online reader for EPUB, MOBI, AZW3, FB2, PDF and comics. It turns
any book with real text into an audiobook, and the words light up as they are spoken.

The narration is made in your own browser, by voice models running on your own device.
There is no charge per book, and no speech company sees what you read.

Use it at **[listenelsewhere.com](https://listenelsewhere.com)**, hear a
[sample](https://listenelsewhere.com/try) without signing in, or run it yourself.

## What it does

- **Reads** seven formats and keeps the book's own formatting, in six themes.
- **Narrates** in 75 voices across 24 languages, and starts playing while the rest is
  still being made.
- **Follows** the voice, sentence by sentence and word by word.
- **Remembers** your place, highlights, notes and bookmarks on every device.
- **Exports** an M4B audiobook with chapters, and your notes as PDF or Markdown.
- **Finds** free books through a built-in Project Gutenberg store.

## How it works

```mermaid
flowchart LR
  A["Your book"] -->|opened in the browser| B["Text and formatting"]
  B -->|stored| S[("Your account")]
  B --> C["Passages of<br/>150 to 250 words"]
  C --> D["Voice model<br/>on your device"]
  D --> E["Audio in<br/>your browser"]
  E --> F["Read along"]
```

The book's text is stored on the server so that it can sync. The original file is not.
Audio stays in the browser unless you move a book to the cloud.

## Documentation

| Page | Read it for |
|---|---|
| [Features](docs/features.md) | Everything a reader can do, and what it does not do |
| [System architecture](docs/architecture.md) | The parts, the data model and the life of a book |
| [Chunking](docs/chunking.md) | How a book becomes passages |
| [Text to speech](docs/text-to-speech.md) | Voices, narration rules, word timing and playback |
| [UI principles](docs/ui-principles.md) | Why it looks and behaves as it does |
| [Self-hosting](docs/self-hosting.md) | Configuration, deployment, backups |
| [Development](docs/development.md) | Commands, tests and common traps |

Also: [DESIGN.md](DESIGN.md) is the full design system,
[RELEASES.md](RELEASES.md) the release history, and [TODO.md](TODO.md) the open work.

## Quick start

You need Node 24, Docker, and a Google OAuth client for signing in.

```bash
cp .env.example .env
docker compose up -d postgres
npm ci
npm run db:migrate
npm run dev
```

Then open <http://localhost:3000/try>, which needs no account.

To sign in, fill these in `.env`:

| Variable | Value |
|---|---|
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | From [Google Cloud](https://console.cloud.google.com/apis/credentials), with the redirect URI `http://localhost:3000/api/auth/callback/google` |
| `ALLOW_PUBLIC_SIGNUP` | `true`. Without it nobody can sign in, on purpose |

Voice models download from Hugging Face the first time you use a voice.

## Contributing

Bug reports and pull requests are welcome. Start with
[CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

## Licence

[AGPL-3.0](LICENSE). You may use, change and share this. If you run a modified version
for other people over a network, you must offer them its source.

Some parts have their own terms:

| Part | Licence |
|---|---|
| [foliate-js](vendor/foliate-js), book parsing | MIT |
| [kokoro-js](vendor/kokoro-js) | Apache-2.0 |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng), pronunciation | GPL-3.0-or-later |
| [GSAP](https://gsap.com/standard-license), landing page animation | GSAP standard licence, not open source |
| Literata and Archivo, [fonts](public/fonts) | SIL Open Font License |
| Agent skills in `.agents/skills` | MIT, from [emilkowalski/skills](https://github.com/emilkowalski/skills) |
| Piper voices | Each has its own. See `lib/adapters/tts/piper-voices.ts` |
| Supertonic voices | OpenRAIL-M, which restricts some uses |

The name Elsewhere and its logo are not covered by the code's licence. If you publish
your own version, please give it another name: it is one file, `lib/brand.ts`.
