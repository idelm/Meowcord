import { randomBytes, randomUUID } from 'node:crypto'

// A new database is empty until a real person claims the owner account.
export function seed() {
  return { users: [], servers: [], channels: [], messages: [] }
}

// The owner can rename or delete this group like any other server.
export function privateGroup(ownerId, name = 'Friends', icon = '') {
  const id = randomUUID()
  return [
    ['servers', { id, name, ownerId, memberIds: [ownerId], icon, banner: '',
      invite: randomBytes(24).toString('base64url') }],
    ['channels', { id: randomUUID(), serverId: id, name: 'general', type: 'text', category: 'Text Channels', topic: '' }],
    ['channels', { id: randomUUID(), serverId: id, name: 'Lounge', type: 'voice', category: 'Voice Channels', topic: '' }]
  ]
}
