import type { useTranslations } from 'next-intl'

/** A translator handed to non-component code (lib/) that builds UI text. */
export type Translator = ReturnType<typeof useTranslations>
