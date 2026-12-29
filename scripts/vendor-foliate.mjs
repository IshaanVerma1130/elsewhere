#!/usr/bin/env node
/**
 * Copies foliate-js from vendor/foliate-js/ (an upstream snapshot, kept
 * unmodified) into public/vendor/foliate/ (gitignored, or the directory
 * given as the first argument), so Next.js serves it to the browser as
 * native ES modules. Runs beside vendor:kokoro and vendor:piper.
 *
 * Only the upload uses it (lib/book/open.ts): foliate opens the file and
 * hands over each section's DOM. The reader never loads it.
 *
 * Why vendor as native ES modules rather than bundle through Next.js / Webpack:
 * 1. Foliate-js uses dynamic imports (e.g. `await import('./vendor/zip.js')`,
 *    `await import('./epub.js')`, `await import('./pdf.js')`) resolved relative
 *    to `import.meta.url`.
 * 2. PDF.js loads `pdf.worker.mjs` and fetches `text_layer_builder.css` /
 *    `annotation_layer_builder.css` dynamically via URLs relative to its own location.
 * 3. Serving them as unbundled static assets from `/vendor/foliate/` preserves
 *    `import.meta.url`, allowing the browser to load format loaders and workers
 *    on demand without Webpack breaking chunk resolutions or falling back to CDNs.
 */
import { mkdir, copyFile, stat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const EXCLUDE_DIRS = new Set(['.git', '.github', 'tests', 'rollup', 'node_modules'])
const EXCLUDE_FILES = new Set(['package.json', 'rollup.config.js', 'README.md'])

async function newer(src, out) {
  try {
    const [a, b] = await Promise.all([stat(src), stat(out)])
    return a.mtimeMs > b.mtimeMs
  } catch {
    return true
  }
}

async function collectFiles(srcDir, subDir = '') {
  const currentDir = path.join(srcDir, subDir)
  const entries = await readdir(currentDir, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const relativePath = subDir ? path.join(subDir, entry.name) : entry.name
    if (entry.isDirectory()) {
      if (!EXCLUDE_DIRS.has(entry.name)) {
        files.push(...(await collectFiles(srcDir, relativePath)))
      }
    } else if (entry.isFile()) {
      if (!EXCLUDE_FILES.has(entry.name)) {
        files.push(relativePath)
      }
    }
  }

  return files
}

export async function vendorFoliate(destDir) {
  const root = process.cwd()
  const src = path.join(root, 'vendor', 'foliate-js')
  const dest = destDir ? path.resolve(destDir) : path.join(root, 'public', 'vendor', 'foliate')

  try {
    const srcStat = await stat(src)
    if (!srcStat.isDirectory()) {
      throw new Error(`Not a directory: ${src}`)
    }
  } catch (err) {
    console.error(`vendor-foliate: missing vendor/foliate-js source directory.`)
    throw err
  }

  await mkdir(dest, { recursive: true })

  const files = await collectFiles(src)
  let copied = 0

  for (const file of files) {
    const from = path.join(src, file)
    const to = path.join(dest, file)
    if (await newer(from, to)) {
      await mkdir(path.dirname(to), { recursive: true })
      await copyFile(from, to)
      copied += 1
    }
  }

  // PDF.js, from the pdfjs-dist dependency, where foliate's pdf.js and
  // lib/pdf/open.ts import it: vendor/pdfjs/ beside foliate. The worker,
  // character maps and standard fonts are fetched relative to it.
  const pdfjs = path.join(root, 'node_modules', 'pdfjs-dist')
  const pdfDest = path.join(dest, 'vendor', 'pdfjs')
  const pdfFiles = [
    ['build/pdf.min.mjs', 'pdf.mjs'],
    ['build/pdf.worker.min.mjs', 'pdf.worker.mjs'],
  ]
  for (const dir of ['cmaps', 'standard_fonts']) {
    for (const f of await collectFiles(path.join(pdfjs, dir))) pdfFiles.push([path.join(dir, f), path.join(dir, f)])
  }
  for (const [from, to] of pdfFiles) {
    const src = path.join(pdfjs, from)
    const out = path.join(pdfDest, to)
    if (await newer(src, out)) {
      await mkdir(path.dirname(out), { recursive: true })
      await copyFile(src, out)
      copied += 1
    }
  }

  // unrar's WebAssembly, from the node-unrar-js dependency, for a comic
  // packed as RAR (lib/book/rar.ts): foliate itself reads only ZIP.
  const unrarSrc = path.join(root, 'node_modules', 'node-unrar-js', 'esm', 'js', 'unrar.wasm')
  const unrarOut = path.join(dest, 'vendor', 'unrar', 'unrar.wasm')
  if (await newer(unrarSrc, unrarOut)) {
    await mkdir(path.dirname(unrarOut), { recursive: true })
    await copyFile(unrarSrc, unrarOut)
    copied += 1
  }

  return { copied, total: files.length + pdfFiles.length + 1, dest }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
if (isMain) {
  const targetDir = process.argv[2]
  vendorFoliate(targetDir)
    .then(({ copied, total, dest }) => {
      if (copied === 0) {
        console.log(`vendor-foliate: ${dest} is up to date (${total} assets checked)`)
      } else {
        console.log(`vendor-foliate: copied ${copied} file(s) into ${dest} (${total} total)`)
      }
    })
    .catch((err) => {
      console.error('vendor-foliate failed:', err)
      process.exit(1)
    })
}
