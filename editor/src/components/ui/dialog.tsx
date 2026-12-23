import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { isTouchInput } from "../../hooks/useTouchInput"
import { cn } from "../../lib/utils"
import { holdsDraft, topLayer } from "../../utils/typing"
import { Button } from "./button"
import { SelectSide } from "./select"

/* The one dialog of the editor and the web app: nothing behind it can be
   clicked or reached with Tab, Esc closes the top one, the keyboard is in it
   from the start and goes back where it was. */

type OpenChange = NonNullable<DialogPrimitive.Root.Props["onOpenChange"]>

/** Esc takes back typed text first, and only closes what is on top. */
const escOnTop = (onOpenChange?: OpenChange): OpenChange => (open, details) => {
  if (details.reason === "escape-key" && (holdsDraft(details.event.target) || !isOnTop(details.event))) details.cancel()
  else onOpenChange?.(open, details)
}

/** With two dialogs open that don't know of each other, only the one with the focus is meant. */
function isOnTop(event: Event) {
  const own = (event.target as Element | null)?.closest?.("[data-slot=dialog-content]")
  return !own || own === topLayer()
}

function Dialog({ onOpenChange, ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" onOpenChange={escOnTop(onOpenChange)} {...props} />
}

/** A question that wants an answer: a press beside it doesn't close it. */
function AlertDialog({ onOpenChange, ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" onOpenChange={escOnTop(onOpenChange as OpenChange)} {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

/** The first field with its text selected, or the first thing to press. A finger gets no keyboard it didn't ask for. */
function firstField(popup: HTMLElement | null): HTMLElement | boolean {
  if (!popup) return true
  if (isTouchInput()) return popup
  // (a Select keeps a hidden input of its own)
  const el = popup.querySelector<HTMLElement>("[data-first]") ?? popup.querySelector<HTMLElement>(":is(input, textarea):not(:disabled, [aria-hidden=true])")
  if (el instanceof HTMLInputElement && !["checkbox", "radio"].includes(el.type)) requestAnimationFrame(() => el.select())
  return el ?? true
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  const { t } = useTranslation()
  const popup = React.useRef<HTMLDivElement>(null)
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-overlay"
        forceRender
        className="fixed inset-0 isolate z-50 bg-black/40 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 dark:bg-black/60"
      />
      <DialogPrimitive.Popup
        ref={popup}
        data-slot="dialog-content"
        initialFocus={() => firstField(popup.current)}
        className={cn(
          // --keyboard: what an on-screen keyboard covers
          "fixed top-[calc(50%-var(--keyboard,0px)/2)] left-1/2 z-50 grid max-h-[calc(100dvh-2rem-var(--keyboard,0px))] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl border border-border bg-card p-4 text-xs text-foreground shadow-xl duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-98 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-98",
          className
        )}
        {...props}
      >
        <SelectSide.Provider value="bottom">{children}</SelectSide.Provider>
        {/* Last, so that Tab and the first focus start with the content */}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            aria-label={t("panel.close")}
            render={<Button type="button" variant="ghost" className="absolute top-2.5 right-2.5 text-muted-foreground pointer-coarse:top-1 pointer-coarse:right-1" size="icon-sm" />}
          >
            <XIcon />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5 pr-8", className)} {...props} />
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("flex flex-wrap items-center justify-end gap-2", className)} {...props} />
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn("text-sm leading-5 font-semibold", className)} {...props} />
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-xs leading-relaxed text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

/**
 * A dialog that asks for something: title, fields, Cancel and one main button.
 * Enter presses the main button from any field. `onSubmit` returns false to
 * stay open; without it there is nothing to confirm and only the ✕.
 */
function FormDialog({
  title, badge, hint, onClose, onSubmit, okLabel, okDisabled, okTestId = "dialog-ok", danger, alert,
  footer, actions, className, bodyClassName, testId, children,
}: {
  title: React.ReactNode
  /** Beside the title. */
  badge?: React.ReactNode
  /** Under the title. */
  hint?: React.ReactNode
  onClose: () => void
  onSubmit?: () => boolean | void
  okLabel?: string
  okDisabled?: boolean
  okTestId?: string
  /** The main button deletes something. */
  danger?: boolean
  /** A question: read out at once, its main button has the focus. */
  alert?: boolean
  /** On the left of the buttons. */
  footer?: React.ReactNode
  /** More buttons, between Cancel and the main one. */
  actions?: React.ReactNode
  /** The width. */
  className?: string
  bodyClassName?: string
  testId?: string
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent
        {...(alert ? { role: "alertdialog" } : {})}
        data-testid={testId}
        className={cn("flex w-80 flex-col gap-0 overflow-hidden p-0 sm:max-w-[calc(100%-2rem)]", className)}
        render={
          <form
            noValidate
            onSubmit={e => {
              e.preventDefault()
              // A dialog over a dialog: React would hand the event on to the form below
              e.stopPropagation()
              if (onSubmit && !okDisabled && onSubmit() !== false) onClose()
            }}
          />
        }
      >
        <DialogHeader className="shrink-0 p-4 pr-12 pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle className="min-w-0 truncate">{title}</DialogTitle>
            {badge}
          </div>
          {hint && <DialogDescription>{hint}</DialogDescription>}
        </DialogHeader>
        {children && <div className={cn("min-h-0 flex-1 overflow-y-auto px-4 pt-0.5 pb-4", bodyClassName)}>{children}</div>}
        {onSubmit && (
          <DialogFooter className="shrink-0 border-t border-border px-4 py-3">
            {footer && <div className="mr-auto min-w-0 flex-1 basis-24 text-2xs text-muted-foreground">{footer}</div>}
            <Button type="button" variant="outline" onClick={onClose}>{t("dialog.cancel")}</Button>
            {actions}
            <Button
              type="submit"
              disabled={okDisabled}
              data-testid={okTestId}
              data-first={alert || undefined}
              className={danger ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : "hover:bg-primary/90"}
            >
              {okLabel}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A field with its name above it. `group`: more than one control, or a list to pick from. */
function Field({ label, unit, group, className, children }: { label: React.ReactNode; unit?: string; group?: boolean; className?: string; children: React.ReactNode }) {
  const Tag = group ? "div" : "label"
  return (
    <Tag className={cn("block min-w-0", className)}>
      <span className="mb-1 block text-2xs text-muted-foreground">{label}{unit && ` (${unit})`}</span>
      {children}
    </Tag>
  )
}

export {
  AlertDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  FormDialog,
}
