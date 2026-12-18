import glyphs from './glyphs.json'

// Keep the original Unicode text selectable and available to assistive technology.
const files: Record<string, string> = glyphs
export function glyphsFor(text: string) {
  if (!/\p{Extended_Pictographic}/u.test(text)) return text
  return text
    .split(
      /(\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200d\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu,
    )
    .map((t, i) =>
      files[t] ? (
        <i key={i} className="glyph" style={{ backgroundImage: 'url(/emoji/' + files[t] + '.svg)' }}>
          {t}
        </i>
      ) : (
        t
      ),
    )
}
