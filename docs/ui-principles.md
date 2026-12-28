# UI principles

People read here for hours, so every rule below serves that.
[DESIGN.md](../DESIGN.md) is the full design system, with every token,
measurement and component. This page is the reasoning.

The design language is called **Clothbound Edition**: every book is a bound
edition in its own cloth, and the interface around it stays quiet.

## 1. The text never moves

What is being read does not slide, scale or reflow. When narration plays, the
toolbar fades. When a word is spoken, it is painted.

Highlights, notes and the spoken word all use the CSS Custom
Highlight API over ranges. The book's own markup is never rewritten, so its
layout cannot shift.

## 2. The reader's place is sacred

Position survives a reload, a closed tab, a failed passage and a change of voice
or device. It is stored against the words, not the page, so it means the same at
any type size and in either view.

The silk ribbon means one thing everywhere: your place.

## 3. Colour belongs to the book

Backgrounds and controls are neutral. Strong colour comes from the book's cloth,
one of twelve swatches picked from its cover, and appears wherever that book
does.

A cover's colour is never used raw. It is matched to a swatch whose text and
edges have been measured against every background.

## 4. Never colour alone

Every state pairs its colour with a word or a shape. *Ready* has a check mark and
the word. The spoken word has an underline.

## 5. Generation is a background fact

Someone presses Generate and goes back to reading. The first passages are
playable while the rest are made, and progress shrinks to a small ring. Moving to
another page does not stop it.

## 6. Say what will happen, plainly

Before a download, say how big it is. When a limit stops someone, say which limit
and what they can do. When a scanned PDF cannot be read, say so.

If an action destroys something, its confirmation names what will go.

## 7. One of each thing

| | The rule |
|---|---|
| Type | Literata sets every word. Archivo only sets numbers that change in place, so they do not jitter |
| Case | Sentence case. No uppercase labels |
| Shape | Controls are capsules, floating surfaces have 22px corners, covers have 2px |
| Depth | One shadow, for things that float over the page |
| Material | Floating surfaces are neutral glass: 60% opaque for controls, 90% where there is text to read |

A new component that needs a fourth shape or a second shadow is probably the wrong
component.

## 8. Motion explains, then gets out of the way

Movement shows where something came from: a cover opens into its book, a page turns
in the direction you are going. Durations run from 120 ms for a press to 820 ms for
the longest reveal. With reduced motion on, travel is dropped and the feedback
stays.

## Six themes

| Light | Dark |
|---|---|
| **Paper**, the default | **Ink**, neutral dark grey |
| **Newsprint**, grey with no tint | **Night**, true black |
| **Warm**, sepia | **Lamplight**, amber on brown |

Each is designed on its own, not inverted from another. **Auto** follows the device
between one light and one dark theme. A book's own styles are kept, but never its
background, so no book puts a white page in a dark room.

## Two ways to read

**Scroll** works everywhere. **Pages** shows a two-column spread, a page at a time,
on anything wider than a phone. The choice is remembered on each device.

## Accessibility

- Body text has at least 4.5:1 contrast in all six themes, and a text field's edge
  has 3:1. Tests check the tokens (`app/__tests__/theme-tokens.test.ts`).
- Every control can be reached by keyboard and shows a visible focus state.
- Glass becomes solid when the device asks for reduced transparency.
- The reader chooses font, size, spacing, margins, alignment and weight.

## Before you open a UI pull request

- [ ] Looked at in a light theme and a dark one
- [ ] Looked at on a phone width and a wide screen
- [ ] Usable with only a keyboard
- [ ] Still makes sense with reduced motion on
- [ ] No state shown by colour alone
- [ ] New words added to `messages/en` ([i18n.md](i18n.md))
