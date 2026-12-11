/**
 * What every page this package serves opens with, held once: the HTML escape,
 * the document head, and the two helpers each page's script starts from.
 * Shared rather than copied, for the reason styles.ts gives.
 */

/** Escapes the five characters HTML gives meaning to. */
export const escape = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '"': '&quot;', '&': '&amp;', "'": '&#39;', '<': '&lt;', '>': '&gt;' })[char] ?? char,
  )

/** The document up to and including its <title>; the page adds its own <style> and body. */
export const documentHeadHtml = (locale: string, title: string, school: string): string => `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}${school ? ` — ${escape(school)}` : ''}</title>`

/**
 * Browser-side helpers, inlined into each page's module script after its COPY:
 * `el` builds an element; `load` fetches the page's JSON, or shows the problem
 * and a retry button in `status` and returns null.
 */
export const CLIENT_HELPERS = `const el = (tag, cls, text) => {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

const load = async (url, status) => {
  try {
    const response = await fetch(url, { headers: { accept: 'application/json' } })
    if (!response.ok) throw new Error(String(response.status))
    return await response.json()
  } catch {
    status.textContent = COPY.problem
    const again = el('button', null, COPY.retry)
    again.addEventListener('click', () => location.reload())
    status.append(document.createElement('br'), again)
    return null
  }
}`
