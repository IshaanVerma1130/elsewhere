# Elsewhere

**Read the books you own, and listen along when you like.**

Elsewhere is a self-hosted reader for EPUB, MOBI, AZW3, FB2, PDF and comics. It turns
any book with real text into an audiobook, and the words light up as they are spoken.

The narration is made in your own browser, by voice models running on your own device.
There is no speech service, no API key and no account with anyone but your own server.

## Run it

You need Docker.

```bash
git clone https://github.com/IshaanVerma1130/elsewhere.git
cd elsewhere
docker compose up -d
```

Open <http://localhost:3000> and create the first account. It is the administrator, and
nobody else can sign up unless you [allow it](docs/self-hosting.md#accounts).

To reach it from other devices, put it behind HTTPS. [Self-hosting](docs/self-hosting.md)
covers that, updates and backups.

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
  A["Your book"] --> B["Opened in<br/>your browser"]
  B --> C["Passages of<br/>150 to 250 words"]
  C --> D["Voice model<br/>on your device"]
  D --> E["Audio in<br/>your browser"]
  E --> F["Read along"]
```

The book's text is stored on your server so that it can sync. The original file is not.
Audio stays in the browser unless you move a book to the server.

Two things come from elsewhere on the internet: voice models, downloaded once from
Hugging Face, and the Store, which reads Project Gutenberg's catalogue.

## Documentation

| Page | Read it for |
|---|---|
| [Self-hosting](docs/self-hosting.md) | Settings, HTTPS, updates, backups |
| [Features](docs/features.md) | Everything a reader can do, and what it does not do |
| [Architecture](docs/architecture.md) | The parts, the data model and the life of a book |
| [Chunking](docs/chunking.md) | How a book becomes passages |
| [Text to speech](docs/text-to-speech.md) | Voices, narration rules, word timing and playback |
| [UI principles](docs/ui-principles.md) | Why it looks and behaves as it does |
| [Development](docs/development.md) | Running from source, tests and common traps |

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Licence

[AGPL-3.0](LICENSE). You may use, change and share this. If you run a modified version
for other people over a network, you must offer them its source.

Some parts have their own terms:

| Part | Licence |
|---|---|
| [foliate-js](vendor/foliate-js), book parsing | MIT |
| [kokoro-js](vendor/kokoro-js) | Apache-2.0 |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng), pronunciation | GPL-3.0-or-later |
| Literata and Archivo, [fonts](public/fonts) | SIL Open Font License |
| Piper voices | Each has its own. See `lib/adapters/tts/piper-voices.ts` |
| Supertonic voices | OpenRAIL-M, which restricts some uses |

The name Elsewhere and its logo are not covered by the code's licence. If you publish
your own version, please give it another name: it is one file, `lib/brand.ts`.
