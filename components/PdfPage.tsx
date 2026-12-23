import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import type { PDFDocumentLoadingTask, RenderTask, TextLayer } from 'pdfjs-dist'
import styles from './Annotations.module.css'

/** PDF.js owns the canvas and the selectable runs. Scale both together, so
 * browser zoom and resizing never replace the text nodes a Range points to. */
export function PdfPage({ url, page }: { url: string; page: number }) {
  const view = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(100)
  const [status, setStatus] = useState('Apertura pagina…')
  const [original, setOriginal] = useState(false)

  useEffect(() => {
    const host = view.current
    if (!host) return
    let cancelled = false
    let loading: PDFDocumentLoadingTask | undefined
    let painting: RenderTask | undefined
    let layer: TextLayer | undefined
    let observer: ResizeObserver | undefined
    const draw = async () => {
      setStatus('Apertura pagina…')
      const pdfjs = await import('pdfjs-dist')
      if (cancelled) return
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
      loading = pdfjs.getDocument({ url: url.split('#')[0], useSystemFonts: true })
      const pdf = await loading.promise
      if (cancelled) return
      const sheet = await pdf.getPage(page)
      if (cancelled) return
      const size = sheet.getViewport({ scale: 1 })
      const viewport = sheet.getViewport({ scale: Math.min(1600 / size.width, 2400 / size.height) })
      const frame = document.createElement('div')
      frame.className = styles.frame
      frame.style.width = viewport.width + 'px'
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.style.width = viewport.width + 'px'
      canvas.style.height = viewport.height + 'px'
      canvas.setAttribute('aria-hidden', 'true')
      const text = document.createElement('div')
      text.className = styles.layer
      text.style.setProperty('--total-scale-factor', String(viewport.scale * sheet.userUnit))
      layer = new pdfjs.TextLayer({ textContentSource: sheet.streamTextContent(), container: text, viewport })
      painting = sheet.render({ canvas, viewport, background: '#fff' })
      await Promise.all([painting.promise, layer.render()])
      if (cancelled) return
      text.dataset.passage = 'pdf'
      frame.append(canvas, text)
      host.replaceChildren(frame)
      const scale = () => {
        const ratio = host.clientWidth / viewport.width
        host.style.height = Math.ceil(viewport.height * ratio) + 'px'
        frame.style.transform = 'scale(' + ratio + ')'
      }
      scale()
      observer = new ResizeObserver(scale)
      observer.observe(host)
      setStatus('')
    }
    void draw().catch(() => {
      if (!cancelled) setStatus('Pagina non leggibile. Apri il PDF originale o usa il testo estratto.')
    })
    return () => {
      cancelled = true
      observer?.disconnect()
      painting?.cancel()
      layer?.cancel()
      void loading?.destroy()
      host.replaceChildren()
    }
  }, [page, url])
  return (
    <div>
      <div className="spread wrap">
        <button className="link" onClick={() => setOriginal(!original)}>
          {original ? 'Evidenzia nel PDF' : 'Visualizzatore originale'}
        </button>
        {!original && (
          <div className="row">
            <button
              aria-label="Riduci pagina"
              className="icon"
              disabled={zoom <= 100}
              onClick={() => setZoom(zoom - 25)}
            >
              <Minus size={16} />
            </button>
            <span className="small">{zoom}%</span>
            <button
              aria-label="Ingrandisci pagina"
              className="icon"
              disabled={zoom >= 250}
              onClick={() => setZoom(zoom + 25)}
            >
              <Plus size={16} />
            </button>
          </div>
        )}
      </div>
      {original && <iframe src={url} title={'Source page ' + page} />}
      <div className={styles.pdf} hidden={original}>
        {status && <p role="status">{status}</p>}
        <div ref={view} data-pdf-host style={{ width: zoom + '%' }} />
      </div>
    </div>
  )
}
