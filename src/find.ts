import type { Message, Snapshot, User } from './model'
import { mentionsUser, safePreview } from './messaging/text'

// Combine search operators on the same message. Search the already authorized
// snapshot so search cannot surface hidden rooms or anyone else's DMs.
export function findMessages(data: Snapshot, users: Record<string,User>, query: string) {
  const filters: Array<(message:Message)=>boolean> = []
  const channels = new Map(data.channels.map(c=>[c.id,c]))
  const user = (term:string) => term==='me' ? users[data.meId] :
    data.users.find(u=>u.username?.toLowerCase()===term.replace(/^@/,''))
  for (const part of query.match(/(?:[^\s"]+|"[^"]*")+/g) || []) {
    const token = part.replaceAll('"','')
    const [key, value] = token.split(':')
    if (key==='from' && value) {
      const id = user(value)?.id
      filters.push(m=>m.authorId===id)
    } else if (key==='in' && value) {
      const name = value.replace(/^#/,'')
      filters.push(m=>channels.get(m.channelId)?.name.toLowerCase()===name)
    } else if (key==='mentions' && value) {
      const target = user(value)
      filters.push(m=>!!target && mentionsUser(m.text,target))
    } else if (key==='has' && value==='poll') filters.push(m=>!!m.poll)
    else if (key==='has' && value==='file') filters.push(m=>!!m.attachments.length)
    else if (key==='has' && value==='link') filters.push(m=>/https?:\/\//i.test(m.text))
    else if (key==='has' && ['image','video','audio'].includes(value)) {
      filters.push(m=>m.attachments.some(a=>a.type.startsWith(value+'/')))
    } else if (key==='is' && value==='pinned') filters.push(m=>m.pinned)
    else if (['before','after','on'].includes(key) && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const start=new Date(value+'T00:00:00')
      const end=new Date(start)
      end.setDate(start.getDate()+1)
      filters.push(m=>key==='before' ? m.createdAt<+start : key==='after' ? m.createdAt>=+end :
        m.createdAt>=+start && m.createdAt<+end)
    } else {
      filters.push(m=>[users[m.authorId]?.name, users[m.authorId]?.username, safePreview(m.text),
        ...m.attachments.map(a=>a.name)].some(s=>s?.toLowerCase().includes(token)))
    }
  }
  return data.messages.filter(m=>filters.every(match=>match(m)))
}
