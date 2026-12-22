import { useId, useLayoutEffect, useRef, type ComponentProps } from 'react'

const CONTROL = 'input, select, textarea, [data-slot="select-trigger"]'

function controlAfter(el: Element): Element | null {
  for (let s = el.nextElementSibling; s && s.tagName !== 'LABEL'; s = s.nextElementSibling) {
    const hit = s.matches(CONTROL) ? s : s.querySelector(CONTROL)
    if (hit) return hit
  }
  return null
}

/**
 * The caption of the field that follows it: names that field for screen
 * readers, and a click on it goes there. `nested`: the field follows the
 * element around the caption.
 */
export function Label({ nested, ...props }: ComponentProps<'label'> & { nested?: boolean }) {
  const ref = useRef<HTMLLabelElement>(null)
  const id = useId()
  // After every render: the field can change kind (text, list, size)
  useLayoutEffect(() => {
    const el = ref.current!
    const control = controlAfter(nested ? el.parentElement! : el)
    if (control && !control.id) control.id = id
    el.htmlFor = control?.id ?? ''
  })
  return <label ref={ref} {...props} />
}
