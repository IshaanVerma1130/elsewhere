import { getTranslations } from 'next-intl/server'
import { useTranslations } from 'next-intl'
import { LegalPage } from '@/components/legal/LegalPage'
import { LEGAL } from '@/lib/legal'

export async function generateMetadata() {
  const t = await getTranslations('legal')
  return { title: t('dmca.meta.title') }
}

/**
 * The elements here are the ones 17 U.S.C. § 512 actually requires: the
 * six parts of a notice under § 512(c)(3), the counter-notice under
 * § 512(g), the repeat-infringer policy under § 512(i), and a designated
 * agent whose details must ALSO be filed with the U.S. Copyright Office.
 * Publishing this page alone does not create the safe harbour.
 */
export default function DmcaPage() {
  const t = useTranslations('legal')
  return (
    <LegalPage page="dmca" updated={LEGAL.updated}>
      <p>
        {LEGAL.operator} respects copyright, and this page says how to tell us about material you
        believe infringes yours, and what happens next.
      </p>
      <p>
        Users of this service upload books to read privately. Uploaded text is not published, not
        indexed and not visible to any other user. If you nonetheless believe material stored here
        infringes your copyright, the procedure below applies.
      </p>

      <h2>{t('dmca.headings.designatedAgent')}</h2>
      <p>Send copyright notices to our designated agent:</p>
      <address>
        {LEGAL.operator}
        {LEGAL.address.map((line) => (
          <span key={line}>
            <br />
            {line}
          </span>
        ))}
        <br />
        <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
      </address>
      <p>
        Our designated agent is registered with the U.S. Copyright Office, registration number{' '}
        {LEGAL.dmcaRegistration}.
      </p>

      <h2>{t('dmca.headings.whatNoticeMust')}</h2>
      <p>
        To be effective under 17 U.S.C. § 512(c)(3), your notice must include all six of the
        following. A notice missing any of them may not be actionable.
      </p>
      <ol>
        <li>
          A physical or electronic signature of the copyright owner, or a person authorised to act
          on their behalf.
        </li>
        <li>Identification of the copyrighted work you say has been infringed.</li>
        <li>
          Identification of the material you say is infringing, with enough detail for us to
          locate it.
        </li>
        <li>Your contact details: address, telephone number and email address.</li>
        <li>
          A statement that you believe in good faith that the use is not authorised by the
          copyright owner, its agent, or the law.
        </li>
        <li>
          A statement, <strong>made under penalty of perjury</strong>, that the information in the
          notice is accurate and that you are the owner or authorised to act for the owner.
        </li>
      </ol>
      <p>
        Under § 512(f), knowingly misrepresenting that material is infringing can make you liable
        for damages, including costs and legal fees. If you are unsure whether a use is
        infringing, take advice before sending a notice.
      </p>

      <h2>{t('dmca.headings.whatWeDo')}</h2>
      <p>
        On receiving a valid notice we will remove or disable access to the material
        expeditiously, and take reasonable steps to notify the user who uploaded it, passing on
        your notice.
      </p>

      <h2>{t('dmca.headings.counterNotification')}</h2>
      <p>
        If your material was removed and you believe that was a mistake or a misidentification,
        you may send a counter-notice under § 512(g) containing:
      </p>
      <ol>
        <li>Your physical or electronic signature.</li>
        <li>
          Identification of the material removed and where it appeared before it was removed.
        </li>
        <li>
          A statement <strong>under penalty of perjury</strong> that you believe in good faith the
          material was removed as a result of mistake or misidentification.
        </li>
        <li>
          Your name, address and telephone number, a statement that you consent to the
          jurisdiction of the federal court for the district where you live (or, if you are
          outside the United States, any district in which we may be found), and that you will
          accept service of process from the person who sent the original notice.
        </li>
      </ol>
      <p>
        We will forward a valid counter-notice to the person who complained. If they do not tell
        us within ten business days that they have filed a court action seeking to restrain the
        activity, we may restore the material in ten to fourteen business days.
      </p>

      <h2>{t('dmca.headings.repeatInfringers')}</h2>
      <p>
        We terminate, in appropriate circumstances, the accounts of users who repeatedly infringe
        copyright. An account that is the subject of repeated valid notices will be terminated,
        and we may act sooner where the infringement is flagrant.
      </p>

      <h2>{t('dmca.headings.trademarkOtherComplaints')}</h2>
      <p>
        Send other intellectual property complaints to the same address, with enough detail for us
        to understand and act on them.
      </p>
    </LegalPage>
  )
}
