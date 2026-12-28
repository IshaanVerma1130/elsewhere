'use client'

import { useEffect } from 'react'
import { clientLog } from '@/lib/log/client'

/**
 * Catches an error thrown by the root layout itself, which app/error.tsx
 * cannot: a boundary can't catch a throw from the segment that renders it.
 * Next.js replaces the ENTIRE document with this component when that
 * happens, so it must render its own <html>/<body> rather than relying on
 * app/layout.tsx.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    clientLog({
      level: 'error',
      event: 'app.react.error',
      msg: error.message,
      err: { name: error.name, message: error.message, stack: error.stack },
      digest: error.digest,
      origin: 'root-layout',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

  // The root layout itself failed, so neither its fonts nor its stylesheet
  // can be relied on: this page carries its own few styles, in the paper
  // palette, rather than a dark slab of framework greys.
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#f4f1ea', color: '#15130f', fontFamily: 'Georgia, serif' }}>
        <main
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            padding: '2rem',
            textAlign: 'left',
          }}
        >
          <div style={{ maxWidth: '28rem', border: '1px solid #d5cec0' }}>
            <p
              style={{
                margin: 0,
                padding: '10px 20px',
                background: '#9f1239',
                color: '#fdfcf9',
                font: '600 13px/1.3 Georgia, serif',
              }}
            >
              Something went wrong
            </p>
            <div style={{ padding: '28px 20px' }}>
              <h1 style={{ margin: 0, font: '600 20px/1.2 system-ui, sans-serif' }}>
                The app didn’t load
              </h1>
              <p style={{ margin: '12px 0 24px', lineHeight: 1.6, color: '#4b463d' }}>
                Your place in the book and the audio in this browser are safe. Trying again
                usually works.
              </p>
              <button
                type="button"
                onClick={() => reset()}
                style={{
                  height: 36,
                  padding: '0 16px',
                  border: 0,
                  borderRadius: 2,
                  background: '#15130f',
                  color: '#f4f1ea',
                  font: '600 14px system-ui, sans-serif',
                  cursor: 'pointer',
                }}
              >
                Try again
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  )
}
