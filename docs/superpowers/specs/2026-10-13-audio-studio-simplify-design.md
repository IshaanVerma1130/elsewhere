# Audio Studio: one state, one button

Part 2 of three (reader → **audio studio** → library and store). Part 1
shipped as Release 2. This part rebuilds the inside of the Audio Studio
sheet (`AudioStudioDrawer`), which every route into audio already opens:
- the reader's Audio button and phone menu row;
- the player's "Listen to this book" and "Audio settings".

The mockup was agreed in the design session
(`.superpowers/brainstorm/94129-1791900035/content/studio-states.html`,
not committed). Two amendments came after it: a prominent Delete book
button, and no doubled rules.

## 1. Why

The owner: the Studio "feels too complicated to use" for someone who is
not technical, and once audio exists there is no reason to offer the voice
again. Today the sheet shows all of this at once, top to bottom:

- a progress line in passages
- a 7-row hardware table (device, processor threads, memory, free space,
  voice model…)
- three numbered steps (voice, storage, generate), each with its own
  Select button
- two Generate buttons: the rest, and this chapter only
- "Where it lives", with moves between the cloud and the device
- Export
- Manage audio
- Delete book behind a disclosure

Success: someone who has never heard of TTS opens the Studio and can see
what to do in one glance:
- before any audio: pick a voice and say where it lives, then press Start;
- while making: watch it, or stop it;
- partly made: continue;
- finished: download it.

Nothing the Studio can do today is lost; it is reordered.

## 2. Decisions

| # | Decision | Chosen |
|---|---|---|
| D1 | Layout | **State-driven.** The sheet shows the one state the book is in, with one primary button. |
| D2 | Storage at the start | **Ask once, in plain words** (owner's choice B): "Where should it live? On this computer / In my account". Asked only before a book's first run. |
| D3 | Voice once audio exists | **Shown as a fact.** Changing it lives under More options, with a plain consequence line. |
| D4 | "This chapter only" | **Removed.** Start begins at the chapter being read and wraps round to the start, so audio for where you are comes first. |
| D5 | Delete book | **Always visible** at the foot of the sheet, in every state, with its existing two-step confirmation. Deleting only the audio stays under More options. |
| D6 | Hardware table | **Gone from the front.** It appears only when the device cannot make audio, behind "Why?". |
| D7 | Units | **No "passages."** Percent of the book, and time: listening time ready, making time left. |
| D8 | Rules | **One divider between sections, never two.** Adjacent bordered blocks share a single rule. |

## 3. The four states

The state is computed from facts the panel already has:
- `ready` and `total` (this voice's made passages, and all of them)
- `running` (a run on this book is live)
- the run's `phase`

| State | When | Primary button |
|---|---|---|
| **Set up** | `ready === 0 && !running` | **Start** |
| **Making** | `running` | **Stop** (secondary style; a stop is not destructive) |
| **Paused** | `0 < ready < total && !running` | **Continue making** |
| **Ready** | `ready === total` | **Download MP3** |

Every state has the same header: the book's title (reading face) and one
line under it. That line is the author and the book's listening length in
Set up, the voice and where the audio is kept otherwise.

### 3.1 Set up

1. **Choose a voice.**
   - Three suggested voices as selectable rows: the default (Ryan) and the
     next two in `voicesForBook` order.
   - Each row has a play button (the existing `VoiceAudition` clip), the
     name, and its description (accent and tone).
   - "More voices (N)" expands the full list in the same row style; it
     does not open a dropdown.
   - Selecting a row selects the voice. There is no Select button.
2. **Where should it live?** Two rows, the first preselected:
   - **On this computer**: "Free · plays only in this browser".
   - **In my account**: "Listen on any device · uses about {estimate} of
     your {free} free".
     - Uses `estimateAudioBytes` and the cloud usage the panel already
       fetches.
     - Disabled with the reason when the estimate does not fit, using the
       existing fit-error copy, shortened.
   - Shown only when cloud storage is configured for this deployment
     (today's `storageVisible`). Otherwise the device is used silently.
3. **Start**, full width.
4. A note under it, in this order:
   - "Starts with the chapter you're reading, so you can listen in about a
     minute."
   - When the voice model is not cached: "The first time downloads the
     {voice} voice ({size})."
   - On a phone (`handheld`): "Keep the app open while it works; a phone
     stops it in the background."

If the device cannot make audio (`deviceBlockedReason`), the Start button
is replaced by one sentence of the reason and a "Why?" link that opens the
existing `DeviceSpecs` table inline.

### 3.2 Making

- A large percentage (reading face, display size) and a progress bar.
- Under it, the time left, then "· you can listen to everything made so
  far". The time left comes from this run's own pace:
  - (passages left) × (elapsed time ÷ passages made this run), shown once
    at least 3 passages are made.
  - Before that, "Working out how long this will take…".
  - While the model loads, "Downloading the voice… {n}%".
- **Stop.**
- Facts, as label and value rows: Voice, and Kept (On this computer / In
  your account).
- "Keep this tab open. If you close it, it carries on from here next
  time."

### 3.3 Paused

- "{pct}% made", the bar, and "{time} ready to listen".
- **Continue making** (the same run start; it resumes where it stopped).
- The Voice and Kept facts.

### 3.4 Ready

- "Ready" in the ready colour, with the total length, the voice and where
  it is kept.
- **Download MP3**: the existing `ExportControls` MP3 path, as the primary
  button.
- **Download my notes**: the existing notes export, secondary.

## 4. Always present

In every state, below the state's own content, in this order:

1. **Notices**, when there are any. Each is one plain sentence with its fix
   as a button, at the top of the sheet (above the state). Today these sit
   in `PresenceNotice` and in the strip content Release 2 moved into the
   Studio:
   - quota reached
   - a run stalled
   - audio held in another browser ("Make it here instead")
   - passages cleared ("Make them again")
   - the browser can't store audio
   - another tab is open
   - another book is being made

   Their wording drops "passage" and "generate" in favour of "audio" and
   "make".
2. **More options**: one disclosure row, closed by default. It opens to:
   - **Move to my account / Move to this computer**: the existing
     `WhereItLives` move flow, unchanged inside.
   - **Use a different voice**. It opens the same voice list as Set up,
     with the line "Each voice keeps its own audio. Switching makes new
     audio in that voice; this one stays and you can switch back." Picking
     one switches the voice, which the player follows (Release 2), and the
     state recomputes for that voice.
   - **Download MP3**, in the Making and Paused states. A partial book
     exports what is made, as today.
   - **Download my notes**, in states other than Ready.
   - **Delete this book's audio**: the existing `ManageAudio` delete rows.
3. **Delete book.** A full-width button outlined in the failed colour, at
   the foot of the sheet. It runs the existing `DeleteBook` two-step
   confirmation inline, so the button becomes the confirm row with its
   warning sentence.

**Rules:** sections are separated by one `border-t` on the following
section only. Fact rows use `divide-y` inside their group, with no border
on the group's last row when a divider follows.

## 5. Start order

`beginRun` today receives the book's chunk ids in reading order (or one
chapter's, for "This chapter only"). It will receive them rotated:

- **The pivot:** the first chunk of the chapter on screen
  (`readerStore.viewChapterId`), else the narration's chapter, else the
  start of the book.
- **The order:** chunks from the pivot to the end, then the chunks before
  it.

The runner already skips chunks that have audio, so Continue resumes
naturally. A pure helper, `startOrder(chunkIds, starts, chapterId) →
string[]`, is shared by Start and Continue.

`onStartChapter` and `currentChapter` are removed from the drawer's props.

## 6. What goes away

- The `StudioStep` component, `useStudioSteps` and the numbered-step flow.
- The `SelectButton`s.
- The always-visible `DeviceSpecs` and `DeviceNotice` (the latter's
  warnings fold into the Set up note).
- The "passages ready" line.
- The "This chapter only" button.
- The Export and Manage audio *sections* (their contents move into More
  options and the Ready state).

`WhereItLives`, `ManageAudio`, `ExportControls`, `DeleteBook`,
`VoiceAudition` and the presence and transfer machinery are reused
unchanged inside.

## 7. Error handling and edge cases

- **Another book is making audio:** the primary button is replaced by
  "Making audio for *Title*. Stop it first." with a Stop button for that
  run.
- **A cloud start refused for space:** the storage choice shows the fit
  error, and Start stays disabled until "On this computer" is chosen or
  space is freed.
- **A voice change while Making:** "Use a different voice" is disabled with
  "Stop making audio to change the voice."
- **Kokoro voices** (listen-only, "Premium" later) stay out of the
  suggested three and are marked in More voices, as today.
- **The sample at `/try`:** it has no Studio, so nothing changes there.

## 8. Testing

Few tests, one per decision:

1. **State:** one test over the four states, given `ready`, `total` and
   `running`, asserting the primary button's name.
2. **`startOrder`:** rotates at the chapter on screen and wraps; with no
   chapter it keeps reading order.
3. **Delete book** is present in every state without opening More options.
4. **The voice row** is a fact, not a control, once `ready > 0`.

Update or delete the existing `AudioStudioDrawer`, `StudioStep` and
`useStudioSteps` tests that assert the old step flow; most go with the
code they tested.

**Manual, in Chrome:** a new book through Set up → Making → Stop → Paused →
Continue, one Ready book (a short Gutenberg book), and phone width.

## 9. Out of scope

- The Library and Store (part 3).
- Server-side or Premium voices.
- Any change to how audio is made or stored. Rendition keys are untouched.
