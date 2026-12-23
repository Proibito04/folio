import { alignText, anchorAt, attached, type Annotation, type Passage } from '../lib/annotations'

/** TextContent and Range.toString use the same sequence of text nodes.
 * Counting from the root (instead of looking for the selected string)
 * disambiguates a second occurrence even inside nested emphasis spans. */
export function selected(root: HTMLElement, passages: Passage[]) {
  const selection = document.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const element = Array.from(root.querySelectorAll<HTMLElement>('[data-passage]')).find((el) =>
    el.contains(range.commonAncestorContainer),
  )
  if (!element) return
  const passage = passages.find((p) => p.key === element.dataset.passage)
  if (!passage) return
  const prefix = document.createRange()
  prefix.selectNodeContents(element)
  prefix.setEnd(range.startContainer, range.startOffset)
  const start = prefix.toString().length
  const offsets = alignText(passage.text, element.textContent)?.toText(start, start + range.toString().length)
  if (!offsets) return
  return { passage, anchor: anchorAt(passage, offsets.start, offsets.end) }
}

function rangeFor(element: HTMLElement, start: number, end: number) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0)
    if (offset <= start && start < next) range.setStart(node, start - offset)
    if (offset < end && end <= next) {
      range.setEnd(node, end - offset)
      return range
    }
    offset = next
  }
}

export function paintNotes(root: HTMLElement, passages: Passage[], notes: Annotation[]) {
  const ranges = new Map<string, Range>()
  const cleanup: (() => void)[] = []
  for (const element of root.querySelectorAll<HTMLElement>('[data-passage]')) {
    const passage = passages.find((p) => p.key === element.dataset.passage)
    if (!passage) continue
    const here = notes.filter((n) => n.anchor.quote && attached(n.anchor, passage))
    if (!here.length) continue
    const mapping = alignText(passage.text, element.textContent)
    for (const { id, anchor, colour } of here) {
      const pair = mapping?.toDom(anchor.start, anchor.end)
      const range = pair && rangeFor(element, pair.start, pair.end)
      if (!range) continue
      if (!ranges.has(id) || passage.location.surface === anchor.location.surface) ranges.set(id, range)
      if (typeof Highlight === 'undefined' || !CSS.highlights) continue
      const key = 'folio-' + colour
      const group = CSS.highlights.get(key) ?? new Highlight()
      group.add(range)
      CSS.highlights.set(key, group)
      cleanup.push(() => {
        group.delete(range)
        if (!group.size) CSS.highlights.delete(key)
      })
    }
  }
  return { ranges, clear: () => cleanup.forEach((remove) => remove()) }
}
