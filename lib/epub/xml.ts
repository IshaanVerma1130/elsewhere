import { XMLParser } from 'fast-xml-parser'

/**
 * The parser for an EPUB's XML: the OPF package, and the NCX contents list.
 *
 * `htmlEntities` is what decodes numeric character references - `&#x2019;`,
 * `&#8220;` - and named ones like `&nbsp;`. Without it the parser passes
 * them through as literal text, and `processEntities` alone does not cover
 * them: it handles the five XML built-ins and stops.
 *
 * That is not a cosmetic difference. Chapter titles come from the NCX and
 * the book's own title and author come from the OPF, so a contents list
 * read "The Editor&#x2019;s Foreword" while the chapter's prose two inches
 * away - parsed as HTML, which decodes - read correctly. Books typeset
 * with curly quotes and apostrophes are the common case, not the exotic
 * one.
 */
export function createParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: true,
  })
}
