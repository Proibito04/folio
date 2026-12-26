import type { ReactNode } from 'react'
import { BookOpen } from 'lucide-react'
import { Modal } from './Common'
import styles from './Path.module.css'

export function TheoryButton({ open, english = false }: { open: () => void; english?: boolean }) {
  return (
    <button type="button" className={styles.theoryButton} aria-haspopup="dialog" onClick={open}>
      <BookOpen size={17} />
      {english ? 'Show theory' : 'Mostra la teoria'}
    </button>
  )
}

export function TheoryDialog({
  close,
  children,
  english = false,
  assisted,
}: {
  close: () => void
  children: ReactNode
  english?: boolean
  assisted: boolean
}) {
  return (
    <Modal title={english ? 'Theory' : 'Teoria'} close={close} wide>
      <div className={styles.theoryContent} tabIndex={0}>
        {children}
      </div>
      <div className="row end wrap">
        {assisted && (
          <span className="small muted">
            {english
              ? 'This answer will count as assisted.'
              : 'La consultazione conta come aiuto per questa risposta.'}
          </span>
        )}
        <button type="button" className="primary" onClick={close}>
          {english ? 'Back to question' : 'Torna all’esercizio'}
        </button>
      </div>
    </Modal>
  )
}
