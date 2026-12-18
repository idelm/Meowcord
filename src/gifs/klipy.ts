// KLIPY uses a public client app key. Search and media requests come from
// the browser and stay separate from the local collection and GIPHY links.
const key = import.meta.env.VITE_KLIPY_KEY?.trim()
export const hasKlipy = Boolean(key)

export type KlipyItem = { url: string; preview: string; title: string; creator?: string }
type Rendition = { gif?: string | { url?: string } }
type Result = {
  type?: string
  title?: string
  slug?: string
  username?: string
  user?: { username?: string }
  file?: Partial<Record<'xs' | 'sm' | 'md' | 'hd', Rendition>>
}

export function klipyMedia(link: string) {
  try {
    const url = new URL(link)
    return (
      url.protocol === 'https:' &&
      ['static.klipy.com', 'static1.klipy.com', 'static2.klipy.com', 'media.klipy.com'].includes(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      /\.gif$/i.test(url.pathname)
    )
  } catch {
    return false
  }
}
function gif(size: Rendition | undefined) {
  const url = typeof size?.gif === 'string' ? size.gif : size?.gif?.url
  return url && klipyMedia(url) ? url : undefined
}
function normalize(item: Result): KlipyItem {
  const file = item.file
  const url = gif(file?.md) || gif(file?.sm) || gif(file?.hd) || gif(file?.xs)
  if (!url || item.type === 'ad') throw Error('Please open these results on KLIPY.')
  return {
    url,
    preview: gif(file?.sm) || gif(file?.xs) || url,
    title: item.title || item.slug || 'KLIPY GIF',
    creator: item.user?.username || item.username,
  }
}
async function request(path: string, params: Record<string, string>, signal: AbortSignal) {
  const address = new URL('https://api.klipy.com/api/v1/' + encodeURIComponent(key) + '/gifs/' + path)
  address.search = new URLSearchParams(params).toString()
  const response = await fetch(address, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw Error('Unable to reach KLIPY.')
  const result = await response.json()
  const items: Result[] = result?.data?.data ?? result?.data
  if (!Array.isArray(items)) throw Error('Unable to read KLIPY results.')
  return items.map(normalize)
}
export async function searchKlipy(query: string, signal: AbortSignal) {
  return request(
    query ? 'search' : 'trending',
    {
      per_page: '24',
      page: '1',
      format_filter: 'gif',
      content_filter: 'high',
      ...(query ? { q: query } : {}),
    },
    signal,
  )
}
export async function resolveKlipy(link: string, signal: AbortSignal): Promise<KlipyItem | null> {
  if (!key) return null
  const match = link.match(/^https:\/\/(?:www\.)?klipy\.com\/gifs\/([a-zA-Z0-9_-]{1,260})\/?(?:[?#].*)?$/i)
  if (!match) return null
  try {
    return (await request('items', { slugs: match[1] }, signal))[0] || null
  } catch {
    return null
  }
}
