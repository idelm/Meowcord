export type Choice = {
  url: string
  title: string
  tags?: string
  preview?: string
  creator?: string
  klipy?: boolean
}

// Store stable names in favorites even if Vite changes a bundled filename.
const loops = import.meta.glob('./loops/*.gif', { eager: true, query: '?url', import: 'default' }) as Record<
  string,
  string
>
export function bundled(url: string) {
  return url.startsWith('meow:') ? loops['./loops/' + url.slice(5) + '.gif'] : undefined
}
export const originals: Choice[] = [
  ['hello', 'Hello!', 'hi hello hey wave welcome greetings happy'],
  ['yay', 'Yay!', 'dance happy party cheers celebrate yes congratulations'],
  ['love', 'Love you', 'heart kiss hug cute sweet romance'],
  ['lol', 'LOL', 'haha laugh funny cry tears lmao'],
  ['nope', 'Nope', 'no stop pass unamused annoyed'],
  ['wow', 'What?!', 'wow shocked surprised what omg huh'],
  ['sleep', 'Zzz', 'sleep nap goodnight good night tired'],
  ['gg', 'GG!', 'good game gamer gaming win clap success happy party'],
].map(([id, title, tags]) => ({ url: 'meow:' + id, title, tags: 'cat cats kitten kitty meow ' + tags }))

// Public GIF links only. The corresponding media remains on GIPHY.
export const picks: Choice[] = [
  ['d2jibZKKA0k3RUgU', 'Kitten waving', 'hello hi hey welcome cute wave cat'],
  ['mcsPU3SkKrYDdW3aAU', 'Typing cat', 'keyboard work computer laptop busy gaming'],
  ['ntabtjuLcHMlsCpklz', 'Laughing cats', 'funny lol haha laughter happy'],
  ['TaBJhZTUALPlm', 'Sleepy kitten', 'tired cat sleep goodnight good night'],
  ['us8FXd0EtOXXa', 'Cat and dog hug', 'friends love cute cuddle kiss'],
  ['gHERHZMwbEt4k9VXlF', 'Dancing parrot', 'bird music party happy excited dance'],
  ['u9vFMyx1Ix2l17Lc1n', 'Surprised cat', 'wow cute what shock omg'],
  ['oFD5VRcDl8Zoo0mjkF', 'Kitten dance', 'cat happy celebration party yay'],
  ['hzzVv0SMDjyyVVtlnb', 'Smiling cat', 'funny haha lmao lol laugh meme'],
  ['T70hpBP1L0N7U0jtkq', 'Happy happy happy', 'cat kitty dance yes party'],
].map(([id, title, tags]) => ({
  title,
  tags,
  url: 'https://media.giphy.com/media/' + id + '/giphy.gif',
  preview: 'https://media.giphy.com/media/' + id + '/200w.gif',
}))

export function https(value: string) {
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !/\s/.test(value) &&
      value.length <= 2048
    )
  } catch {
    return false
  }
}
export function favorites(key: string): Choice[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(data))
      return data
        .filter(
          (entry) =>
            typeof entry?.title === 'string' &&
            typeof entry?.url === 'string' &&
            (https(entry.url) || bundled(entry.url) || isUpload(entry.url)),
        )
        .slice(0, 100)
  } catch {
    /* A user may have disabled browser storage. */
  }
  return []
}
export const isUpload=(url:string)=>/^\/uploads\/[a-f0-9]{48}$/.test(url)
export const isReaction=(url:string)=>/^https:\/\/nekos\.best\/api\/v2\/[a-z]+\/[0-9a-f-]{36}\.gif$/.test(url)
