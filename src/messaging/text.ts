import type { User } from '../model'

const hidden = /\|\|[\s\S]+?\|\|/g
const code = /```[\s\S]*?```|`[^`\n]+`/g
const links = /https?:\/\/[^\s<>|]+/gi

export const channelTag = (name: string) => name.trim().replace(/\s+/g, '-')
export const userTag = (user: User) => user.username || user.name.replace(/\s+/g, '')
export const safePreview = (text: string) => text.replace(hidden, '[spoiler]')
// Never request a preview of a URL hidden by a spoiler or inside a code block.
export const embeddable = (text: string) => text.replace(hidden, ' ').replace(code, ' ')
  .replace(/https?:\/\/[^\s<>|]+\/#(?:message|invite)=[^\s<>|]+/gi, ' ')
export function mentionsUser(text: string, user: User) {
  const tag = userTag(user).toLowerCase()
  const body = text.replace(code, ' ').replace(links, ' ')
  for (const token of body.matchAll(/(?<![\p{L}\p{N}_\\])@([\p{L}\p{N}_-]+)/gu)) {
    if (token[1].toLowerCase() === tag) return true
  }
  return false
}

export const formats = [
  {label: 'Bold', key: 'b', marks: '**'},
  {label: 'Italic', key: 'i', marks: '*'},
  {label: 'Underline', key: 'u', marks: '__'},
  {label: 'Strikethrough', key: 's', marks: '~~', shift: true},
  {label: 'Code', key: 'e', marks: '`'},
  {label: 'Spoiler', key: 'x', marks: '||', shift: true},
] as const
export function formatRange(text: string, start: number, end: number, marks: string) {
  const selection = text.slice(start, end)
  const multiline = marks === '`' && selection.includes('\n')
  const before = multiline ? '```\n' : marks
  const after = multiline ? '\n```' : marks
  const remove = text.slice(0, start).endsWith(before) && text.slice(end).startsWith(after)
  const prefix = remove ? text.slice(0, start - before.length) : text.slice(0, start) + before
  const suffix = remove ? text.slice(end + after.length) : after + text.slice(end)
  return {text: prefix + selection + suffix, start: prefix.length, end: prefix.length + selection.length}
}
