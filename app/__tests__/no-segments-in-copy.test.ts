import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

// "segment" is the schema's word and the runner's word. It is not a word
// anybody reads a book in, and it leaked into the running head, the shelf,
// the transport and the empty shelf - so a reader was told their book had
// 448 segments. The reader-facing word is "passage".
//
// This walks a real TypeScript AST and checks only the nodes a reader could
// actually see: JSX text, string literals, and template literal text. A
// parser never turns a comment, or anything after a `//` inside a string or
// a URL, into one of those nodes, so there is no text to accidentally scan
// past - unlike a comment-stripping regex over raw source, which discards
// everything after the first `//` on a line, including a live string that
// happens to follow one (e.g. an `href="https://…"` before the copy it
// introduces).

const ROOTS = [path.resolve(__dirname, '..'), path.resolve(__dirname, '../../components')]

function tsxFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...tsxFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

/** True if any user-visible text node in the file's AST contains "segment". */
function hasSegmentInUserVisibleText(file: string, source: string): boolean {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let found = false

  function visit(node: ts.Node) {
    if (found) return
    if (
      ts.isJsxText(node) ||
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (/segment/i.test(node.text)) {
        found = true
        return
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return found
}

describe('the word the reader sees', () => {
  it('never says segment in copy', () => {
    const offenders: string[] = []
    for (const root of ROOTS) {
      for (const file of tsxFiles(root)) {
        const source = fs.readFileSync(file, 'utf8')
        if (hasSegmentInUserVisibleText(file, source)) {
          offenders.push(path.relative(process.cwd(), file))
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('still catches a user-visible string that follows a // on the same line', () => {
    // This is the case a comment-stripping regex misses: the `//` in the
    // href is not a comment, but `source.replace(/\/\/[^\n]*/g, '')` cannot
    // tell the difference and would discard "448 segments" along with it.
    // The AST-based scan only ever looks at JsxText/string/template nodes,
    // so it is never fooled by a `//` that isn't a comment.
    const source = `
      export function Fixture() {
        return <a href="https://example.com//x">448 segments</a>
      }
    `
    expect(hasSegmentInUserVisibleText('fixture.tsx', source)).toBe(true)
  })
})
