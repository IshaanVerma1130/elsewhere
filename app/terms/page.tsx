import { getTranslations } from 'next-intl/server'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { LegalPage } from '@/components/legal/LegalPage'
import { LEGAL } from '@/lib/legal'
import { CREDITED_BY_HAND, HIFI_TTS, PIPER_VOICES } from '@/lib/adapters/tts/piper-voices'

export async function generateMetadata() {
  const t = await getTranslations('legal')
  return { title: t('terms.meta.title') }
}

/**
 * Credit owed by voices beyond the three credited in sentences below,
 * read from the catalogue so a voice added with a licence that asks for
 * credit cannot be left off: its own dataset (one line per dataset, with
 * the voices trained on it), and the Hi-Fi TTS base some were built on.
 */
const credited = PIPER_VOICES.filter((v) => v.credit && !CREDITED_BY_HAND.includes(v.id))
const datasetCredits = [
  ...credited
    .reduce((byUrl, v) => {
      const own = v.credit?.own
      if (!own) return byUrl
      const entry = byUrl.get(own.url) ?? { url: own.url, licence: own.licence, names: [] as string[] }
      entry.names.push(v.name)
      return byUrl.set(own.url, entry)
    }, new Map<string, { url: string; licence: string; names: string[] }>())
    .values(),
]
const hifiNames = credited.filter((v) => v.credit?.viaHifi).map((v) => v.name)

export default function TermsPage() {
  const t = useTranslations('legal')
  return (
    <LegalPage page="terms" updated={LEGAL.updated}>
      <p>
        These terms govern your use of {LEGAL.service}, operated by {LEGAL.operator}. Using the
        service means you accept them. If you do not, do not use it.
      </p>

      <h2>{t('terms.headings.whatServiceDoes')}</h2>
      <p>
        You add a book file you already have: an ebook, a PDF or a comic. We extract its text and
        structure, and you read it in your browser. If you choose, your browser generates narration
        from that text using a speech model that runs on your own machine, and you read along while
        it plays. You can export the result as an audio file.
      </p>

      <h2>{t('terms.headings.yourAccount')}</h2>
      <p>
        You need an account to add books. You must be old enough to form a binding contract where
        you live, and at least 13. Keep your sign-in secure; what happens under your account is
        your responsibility. You may delete your account at any time from your settings.
      </p>

      <h2>{t('terms.headings.whatYouMay')}</h2>
      <p>
        <strong>
          Upload only books you own or are otherwise entitled to make a copy of for your own use.
        </strong>{' '}
        This service is a reading tool for your own library. It is not a place to obtain books,
        distribute them, or make them available to anyone else.
      </p>
      <p>By adding a file, you confirm that:</p>
      <ul>
        <li>you own a lawful copy of it, or you hold the rights, or it is in the public domain;</li>
        <li>
          making a narrated copy for your own use is permitted to you, whether by the licence you
          hold, by an exception for personal or accessibility use where you live, or because the
          work is out of copyright;
        </li>
        <li>you are not circumventing any technical protection measure to get the file;</li>
        <li>the content is not unlawful.</li>
      </ul>
      <p>
        We respond to copyright complaints and terminate repeat infringers. See our{' '}
        <Link href="/dmca">copyright policy</Link>.
      </p>

      <h2>{t('terms.headings.whatYouMay2')}</h2>
      <ul>
        <li>Share your account, or use the service to distribute books or narration to others.</li>
        <li>Upload anything unlawful, or anything you have no right to upload.</li>
        <li>
          Work around the limits on how many books you may add or how much narration you may
          generate, including by making extra accounts.
        </li>
        <li>Attack, probe or disrupt the service, or try to reach another user&rsquo;s data.</li>
        <li>Scrape or automate the service beyond ordinary personal use.</li>
        <li>
          Use a Supertonic voice in a way its licence restricts. The rules are under Voice credits
          below.
        </li>
      </ul>

      <h2>{t('terms.headings.limits')}</h2>
      <p>
        Each account may hold a limited number of books, a limited amount of narration per month and a limited amount of cloud audio. The limits depend on
        your plan, which is described under Billing below. They are enforced by the service and
        may change; if you reach one, you can still read and play everything you already have.
      </p>

      <h2>{t('terms.headings.billing')}</h2>
      <p>
        There are two plans. <strong>Free</strong> allows 5 books, 20 hours of narration a month
        and 1 GB of cloud audio. <strong>Member</strong> raises those limits. What each plan
        includes and what it costs is on the{' '}
        {/* A plain anchor: /pricing drops cross-origin isolation so Paddle.js can
            load, and a soft navigation from this isolated page would keep its headers. */}
        <a href="/pricing">pricing page</a>, and the price is shown again at checkout, with any tax,
        before you pay. A price can change for new purchases; a subscription you already have keeps
        its price until it renews on a new one.
      </p>
      <p>
        <strong>Paddle is the seller.</strong> Paddle.com is the merchant of record and reseller
        for every purchase. Paddle takes your payment, calculates and collects the tax, and issues
        your invoice or receipt, and it is who you buy from. We never see your card or other
        payment details. Tax is calculated at checkout. Where it is added, as US sales tax is, you
        see it before you pay; where the price includes it, as VAT does for buyers in the EU, the
        price shown is what you pay. Paddle&rsquo;s own terms apply to the purchase, and questions about a charge,
        an invoice or a payment method can go to Paddle, or to us at{' '}
        <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>.
      </p>
      <p>
        <strong>Renewal and cancelling.</strong> A Member subscription renews, monthly or yearly
        to match what you chose, until you cancel it. You can cancel at any time, and the
        cancellation takes effect at the end of the period you have paid for: you keep Member
        access until then, and no days you paid for are lost.
      </p>
      <p>
        <strong>Refunds.</strong> You can ask for a refund within 14 days of your first payment,
        on a monthly or a yearly subscription. If you are in the UK and on a yearly plan, you can
        also ask within 14 days after each yearly renewal. See the{' '}
        <Link href="/refunds">refund policy</Link>.
      </p>
      <p>
        <strong>If your membership ends.</strong> Your membership ends when a renewal payment
        fails (Paddle retries it for a while, and if a retry succeeds everything returns as it
        was), when a cancelled subscription reaches the end of its paid
        period, or when a refund is made. Then:
      </p>
      <ul>
        <li>
          <strong>Day 0.</strong> The Free limits apply to your account at once: no sixth book,
          the Free narration allowance, and no new cloud audio beyond the Free amount. Nothing is
          deleted. If payment recovers, or you subscribe again, everything returns as it was. We
          email you to say what happens and when.
        </li>
        <li>
          <strong>Day 7 and day 13.</strong> We email you again. The day 13 email lists which
          books and how much cloud audio will be removed, so you can export what you want to keep.
        </li>
        <li>
          <strong>Day 14.</strong> Your account keeps its 5 newest books, counted by when they
          were added, and the other books are deleted, with their text, chapters, cloud audio and
          images. If the cloud audio of the books you kept is still over 1 GB, we then remove the
          cloud audio of whole books, the oldest-added first, until the account is within 1 GB. A
          book whose cloud audio was removed stays on your shelf, with its text.
        </li>
      </ul>
      <p>
        Audio saved on your devices for the books you keep is never touched. A removed book&rsquo;s audio is cleared from a device the next time it opens your library, so export it first, as an M4B from the book&rsquo;s Audio Studio. Subscribing again after day 14 restores the Member limits, not the books or
        cloud audio that were removed.
      </p>

      <h2>{t('terms.headings.yourContentStays')}</h2>
      <p>
        You keep every right you have in what you upload. You grant us only the permission needed
        to run the service for you: to store your book&rsquo;s text and structure, process it into
        passages, and show it back to you. That permission ends when you delete the book or your
        account. We do not use your books to train models, and we do not show them to anyone else.
      </p>

      <h2>{t('terms.headings.whereYourAudio')}</h2>
      <p>
        Narration is generated in your browser. By default it is stored there too, not on our
        server: it does not follow you to another device, and clearing your browser&rsquo;s site
        data deletes it. If you choose the cloud for a book, its audio is stored in our cloud
        storage instead, within the limit for your plan, and is deleted with the book.{' '}
        <strong>Export anything you want to keep.</strong> We cannot recover audio that your
        browser has discarded.
      </p>

      <h2>{t('terms.headings.voiceCredits')}</h2>
      <p>
        Narration is made by neural voices that run in your browser. Each voice from the Piper
        project was trained on recordings whose licence allows commercial use, and some of those
        licences ask for credit:
      </p>
      <ul>
        <li>
          <strong>Alba, Cori and Jenny</strong> are fine-tuned from the{' '}
          <a href="https://www.openslr.org/109/">Hi-Fi Multi-Speaker English TTS Dataset</a> by
          NVIDIA (the voice of Cori Samuel, a LibriVox reader), licensed CC BY 4.0. Cori&rsquo;s own
          recordings are from the same dataset.
        </li>
        <li>
          <strong>Alba</strong> is trained on a corpus from the Centre for Speech Technology
          Research, University of Edinburgh, licensed{' '}
          <a href="https://datashare.ed.ac.uk/handle/10283/3270">CC BY 4.0</a>.
        </li>
        <li>
          <strong>Jenny (Dioco)</strong> is trained on the{' '}
          <a href="https://github.com/dioco-group/jenny-tts-dataset">Jenny dataset</a> by Dioco
          Group.
        </li>
        {datasetCredits.map((d) => (
          <li key={d.url}>
            <strong>{d.names.join(', ')}</strong>: trained on a dataset licensed {d.licence},{' '}
            <a href={d.url}>{d.url.replace(/^https?:\/\//, '')}</a>.
          </li>
        ))}
        {hifiNames.length > 0 ? (
          <li>
            <strong>{hifiNames.join(', ')}</strong> are also fine-tuned from the{' '}
            <a href={HIFI_TTS.url}>{HIFI_TTS.name}</a> by NVIDIA, licensed CC BY 4.0. Each
            voice&rsquo;s model card, on Hugging Face under rhasspy/piper-voices, names the
            rest of what it was made from.
          </li>
        ) : null}
        <li>
          <strong>Joe and Mike</strong> are released under CC0. <strong>Kristin, John, Norman and
          Linda</strong> are trained on public-domain recordings. No credit is owed, and we are
          grateful anyway.
        </li>
        <li>
          <strong>Felix, Gideon, Rhys, Theo, Silas, Willa, Freya, Ines, Odette and Marta</strong> are
          voices of Supertonic 3, &copy; 2026 Supertone Inc., released under the{' '}
          <a href="https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE">BigScience OpenRAIL-M licence</a>.
          They run on your graphics card. That licence also limits what the voices may be used for
          (its Attachment A lists the restricted uses), and those limits apply to the narration you make.
        </li>
      </ul>
      <p>
        <strong>Rules for the ten Supertonic voices.</strong> The licence requires us to hold
        everyone who uses these voices to its use restrictions, so they are terms of this service.
        If you use a Supertonic voice, you agree not to use it, or the narration it makes, to:
      </p>
      <ul>
        <li>break any law or regulation that applies to you or to us;</li>
        <li>exploit or harm minors, or attempt to;</li>
        <li>create or spread false information meant to harm others;</li>
        <li>create or spread personal information that could be used to harm someone;</li>
        <li>defame, disparage or harass anyone;</li>
        <li>impersonate anyone without their consent;</li>
        <li>
          make fully automated decisions that harm a person&rsquo;s legal rights or create a
          binding obligation;
        </li>
        <li>
          discriminate against or harm people because of their online or offline behaviour, their
          known or predicted characteristics, or a legally protected characteristic;
        </li>
        <li>
          exploit the vulnerabilities of a group of people, because of their age or their social,
          physical or mental characteristics, to distort their behaviour in a way that harms them
          or anyone else;
        </li>
        <li>give medical advice or interpret medical results;</li>
        <li>
          inform the administration of justice, law enforcement, or immigration or asylum
          decisions, such as predicting that someone will commit fraud or a crime.
        </li>
      </ul>
      <p>
        Narration made with these voices is machine-generated speech. If you share, publish or
        post it, or an audiobook exported with it, say plainly where you do that it is machine
        generated. We may stop a voice working for an account that breaks these rules, and the
        licensor may restrict or update the model.
      </p>

      <h2>{t('terms.headings.availability')}</h2>
      <p>
        The service is provided as it is, with no promise that it will be available, uninterrupted
        or error-free. We may change it, suspend it or stop running it. If we stop running it, we
        will give what notice we reasonably can so you can export your work.
      </p>

      <h2>{t('terms.headings.endingIt')}</h2>
      <p>
        You may stop and delete your account at any time. Deleting your account deletes everything
        we store for it, except what the privacy policy says is kept until the end of the month
        so the monthly narration allowance cannot be reset by signing up again. It cancels any Member subscription at once, with no refund for the
        rest of the period unless the <Link href="/refunds">refund policy</Link> covers it. We may suspend or end an account that
        breaks these terms, that is used for repeat copyright infringement, or that puts the
        service or other users at risk.
      </p>

      <h2>{t('terms.headings.disclaimersLiability')}</h2>
      <p>
        To the fullest extent the law allows, the service is provided without warranties of any
        kind, and we are not liable for indirect or consequential loss, or for lost data, lost
        audio or lost profits. Nothing here limits liability that cannot lawfully be limited,
        including for death or personal injury caused by negligence, or for fraud.
      </p>

      <h2>{t('terms.headings.governingLaw')}</h2>
      <p>
        These terms are governed by the laws of {LEGAL.jurisdiction}, and disputes are subject to
        the courts of {LEGAL.jurisdiction}. If you are a consumer, this does not deprive you of
        the protection of mandatory rules where you live.
      </p>

      <h2>{t('terms.headings.changes')}</h2>
      <p>
        We will post changes here and update the date at the top. Continuing to use the service
        after a change means you accept it.
      </p>

      <h2>{t('terms.headings.contact')}</h2>
      <p>
        <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
      </p>
    </LegalPage>
  )
}
