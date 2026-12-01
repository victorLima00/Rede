import { useEffect, useId, useRef, type ReactNode } from 'react'

export function AppDialog({
  open,
  title,
  onClose,
  children,
  closeDisabled = false,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  closeDisabled?: boolean
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [open])

  function close() {
    if (!closeDisabled) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClose={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="app-dialog-card">
        <header className="app-dialog-header">
          <h2 id={titleId}>{title}</h2>
          <button className="button button-quiet" type="button" aria-label="Fechar diálogo" onClick={close} disabled={closeDisabled}>
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
