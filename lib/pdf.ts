import type { Page } from './types'
import { inspectPage } from './materials'

// Keep PDF.js and the file bytes in the browser. The worker is copied from the
// exact package version used by this build, so this also works offline.
export async function extractPDF(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<Page[]> {
  const { getDocument, GlobalWorkerOptions, OPS } = await import('pdfjs-dist')
  GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
  const loading = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useSystemFonts: true,
    disableFontFace: true,
  })
  const pages: Page[] = []
  try {
    const pdf = await loading.promise
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      try {
        const { items } = await page.getTextContent()
        const lines: string[] = []
        let line = ''
        let endX = 0
        let lastY = 0
        for (const item of items) {
          if (!('str' in item)) continue
          const [, , , , x, y] = item.transform
          // Slides often use separately positioned title, bullet, and body
          // runs. Preserve those boundaries even when hasEOL is absent.
          if (line && Math.abs(y - lastY) > Math.max(3, item.height * 0.6)) {
            lines.push(line.trim())
            line = ''
          }
          if (line && x - endX > item.height * 0.1) line += ' '
          line += item.str
          lastY = y
          endX = x + item.width
          if (item.hasEOL) {
            lines.push(line.trim())
            line = ''
          }
        }
        if (line) lines.push(line.trim())
        const text = lines
          .filter(Boolean)
          .join('\n')
          .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
        let visual = false
        if (text && text.length < 180) {
          const { fnArray } = await page.getOperatorList()
          visual =
            fnArray.some((op) => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) ||
            fnArray.filter((op) => op === OPS.constructPath).length >= 8
        }
        pages.push(inspectPage({ number, text }, visual))
      } catch {
        // Keep all following page numbers aligned if one page is corrupt.
        pages.push({
          number,
          text: '',
          needsAttention: true,
          reason: 'PDF.js could not read this page. Add the missing details.',
        })
      } finally {
        page.cleanup()
      }
      onProgress?.(number, pdf.numPages)
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new Error('This PDF is password protected. Upload an unlocked copy or paste the text.')
    }
    throw new Error('Unable to open this PDF. Try another copy or paste the text.')
  } finally {
    await loading.destroy()
  }
  return pages
}

/** Draw pages of a stored PDF as JPEG, so a model can also see the diagrams. */
export async function drawPages(
  sourceId: string,
  numbers: number[],
  save: (page: number, image: Blob) => Promise<void>,
) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist')
  GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
  const loading = getDocument({ url: '/api/file?id=' + encodeURIComponent(sourceId), useSystemFonts: true })
  try {
    const pdf = await loading.promise
    for (const number of numbers) {
      const page = await pdf.getPage(number).catch(() => undefined)
      if (!page) continue
      let image: Blob | null
      try {
        const size = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: Math.min(1100 / size.width, 2400 / size.height) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(viewport.width)
        canvas.height = Math.round(viewport.height)
        await page.render({ canvas, viewport, background: '#fff' }).promise
        image = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.75))
      } catch {
        // One unreadable page should not prevent later diagrams from being sent.
        continue
      } finally {
        page.cleanup()
      }
      if (image) await save(number, image)
    }
  } finally {
    await loading.destroy()
  }
}
