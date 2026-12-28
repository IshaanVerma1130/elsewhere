import { parse } from 'node-html-parser'
import { describe, expect, it } from 'vitest'
import { applyRules } from '@/lib/adapters/normalizer/rules'
import { MappedText } from '@/lib/adapters/normalizer/mapped-text'
import { LETTER_MARK } from '@/lib/text/letter-name'
import type { WEl } from '../html-to-text'
import { speakMath } from '../math-speech'

const raw = (inner: string): string =>
  speakMath(parse(`<math>${inner}</math>`).querySelector('math') as unknown as WEl)
/** The words, without the mark on a letter "a". */
const say = (inner: string): string => raw(inner).replaceAll(LETTER_MARK, '')

describe('speakMath', () => {
  it('reads the quadratic formula as a fraction over a root, not its symbols in a row', () => {
    // Read symbol by symbol this was narrated "x equals b plus or minus b
    // two four a c two a": the fraction, the root, the square and the
    // leading minus all lost.
    expect(
      say(
        '<mrow><mi>x</mi><mo>=</mo><mfrac><mrow><mo>-</mo><mi>b</mi><mo>&#177;</mo>' +
          '<msqrt><mrow><msup><mi>b</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi></mrow></msqrt></mrow>' +
          '<mrow><mn>2</mn><mi>a</mi></mrow></mfrac></mrow>',
      ),
    ).toBe('x equals the fraction with numerator negative b plus or minus the square root of b squared minus 4 a c, and denominator 2 a')
  })

  it('says where a root, a fraction or a power ends when the formula carries on after it', () => {
    // "the square root of a plus b" is two different formulas.
    expect(say('<msqrt><mi>a</mi><mo>+</mo><mi>b</mi></msqrt><mo>+</mo><mi>c</mi>')).toBe('the square root of a plus b, end root, plus c')
    expect(say('<msqrt><mi>a</mi></msqrt><mo>+</mo><mi>b</mi>')).toBe('the square root of a plus b')
    expect(say('<msup><mi>e</mi><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow></msup><mo>-</mo><mn>1</mn>')).toBe('e to the power of x plus 1, end exponent, minus 1')
  })

  it('reads limits on a sum and an integral, and brackets after a function as its argument', () => {
    expect(
      say('<munderover><mo>&#8721;</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><msub><mi>x</mi><mi>i</mi></msub>'),
    ).toBe('the sum from i equals 1 to n of x sub i')
    expect(say('<mi>f</mi><mo>(</mo><mi>x</mi><mo>)</mo><mo>=</mo><msup><mi>sin</mi><mn>2</mn></msup><mi>&#952;</mi>')).toBe('f of x equals sine squared of theta')
    expect(say('<munder><mi>lim</mi><mrow><mi>x</mi><mo>&#8594;</mo><mn>0</mn></mrow></munder><mfrac><mn>1</mn><mi>x</mi></mfrac>')).toBe('the limit as x approaches 0 of 1 over x')
  })

  it('has the voice say a letter "a" as the letter, not the article', () => {
    // "a squared" was narrated "uh squared" and "4 a c" as "four uh c":
    // eSpeak reads every lone "a" as the article.
    const spoken = raw('<msup><mi>a</mi><mn>2</mn></msup><mo>-</mo><mn>4</mn><mi>a</mi><mi>c</mi>')
    expect(applyRules(new MappedText(spoken)).text).toBe('eigh squared minus four eigh c')
    expect(applyRules(new MappedText('It was a squared circle.')).text).toBe('It was a squared circle.')
  })

  it('reads a bracketed table as a matrix, and bars as an absolute value', () => {
    expect(
      say('<mo>(</mo><mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable><mo>)</mo>'),
    ).toBe('the 2 by 2 matrix, row 1, 1, 2, row 2, 3, 4, end matrix')
    expect(say('<mo>|</mo><mi>x</mi><mo>-</mo><mn>1</mn><mo>|</mo><mo>&lt;</mo><mn>2</mn>')).toBe('the absolute value of x minus 1, end absolute value, is less than 2')
  })
})
