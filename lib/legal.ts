/**
 * The facts the legal pages need, in one place.
 *
 * Who runs a deployment, and where they can be served papers, is a fact
 * about the deployment and not about the code, so those come from the
 * environment: this repository is public, and a copy of it must never
 * publish somebody else's name and address as its own operator. A value not
 * set reads as a capitalised placeholder in square brackets, which `npm run
 * launch:check` refuses to launch past. A legal page naming the wrong
 * entity, the wrong jurisdiction or an address that does not receive post is
 * worse than no page at all - a DMCA agent who cannot be reached forfeits
 * the safe harbour the page is there to claim.
 *
 * Read by server components only. The three values are not NEXT_PUBLIC_, so
 * in a client component they would always be the placeholders.
 */
export function legalFrom(env: Record<string, string | undefined>) {
  const address = (env.LEGAL_ADDRESS ?? "")
    .split("|")
    .map((line) => line.trim())
    .filter((line) => line !== "")

  return {
    /** The name the service goes by. */
    service: "this service",

    /** The legal name of the person or company operating it. */
    operator: env.LEGAL_OPERATOR?.trim() || "[OPERATOR NAME]",

    /** A monitored inbox. Used for privacy requests and legal notices. */
    email: "contact@listenelsewhere.com",

    /** Where disputes are heard, e.g. "the courts of England and Wales". */
    jurisdiction: "India",

    /** Postal address for legal notices, one entry per line. Shown on the DMCA and privacy pages. */
    address: address.length > 0 ? address : ["[POSTAL ADDRESS]"],

    /** The U.S. Copyright Office's number for the designated agent. Renew it every three years. */
    dmcaRegistration: env.LEGAL_DMCA_REGISTRATION?.trim() || "[DMCA REGISTRATION]",

    /** The real arrangement: a rented server, with Cloudflare in front of it for DNS, TLS and caching. */
    hosting:
      "The service runs on a server rented from Contabo, in the European Union, and Cloudflare sits in front of it for DNS, TLS and caching. Both necessarily process data in transit, and Contabo at rest, on our behalf.",

    /** Bumped by hand when a page materially changes. */
    updated: "24 November 2026",
  }
}

export const LEGAL = legalFrom(process.env)

/** The placeholders still standing in, for the launch check to refuse. */
export function unfilledLegal(legal: ReturnType<typeof legalFrom>): string[] {
  return Object.values(legal)
    .flat()
    .filter((value) => /^\[[A-Z][A-Z ]+\]$/.test(value))
}
