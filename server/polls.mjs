import { randomUUID } from 'node:crypto'

// Polls live on their parent message. Visibility, deletion, backups and
// channel membership therefore obey the same rules as ordinary chat.
export function registerPolls({on, store, userId, message, channel, check, string, assertPost, mayManage}) {
  on('createPoll', ({channelId, question, options, multiple = false, hours = 24, replyTo}) => {
    const room = channel(channelId)
    assertPost(room)
    check(room.type === 'text' || room.type === 'dm', 'Choose a text conversation.')
    const text = string(question, 300)
    check(Array.isArray(options) && options.length >= 2 && options.length <= 10, 'Enter 2 to 10 answers.')
    const labels = options.map(label => string(label, 55))
    check(new Set(labels.map(label => label.toLowerCase())).size === labels.length, 'Each answer must be different.')
    check([1, 4, 8, 24, 72, 168].includes(hours) && typeof multiple === 'boolean', 'Invalid poll settings.')
    if (replyTo) check(message(replyTo).channelId === channelId, 'Choose a reply in this channel.')
    const id = randomUUID(), createdAt = Date.now()
    const poll = {
      multiple, endsAt: createdAt + hours * 3600000,
      answers: labels.map(label => ({label, voters: []}))
    }
    store.save(['messages', {
      id, channelId, authorId: userId, createdAt, text, poll,
      ...(replyTo && {replyTo}), attachments: [], reactions: {}, pinned: false,
    }])
    return {id}
  })

  function openPoll(id) {
    const item = message(id)
    check(item.poll, 'This message is not a poll.')
    check(Date.now() < item.poll.endsAt, 'Voting has ended.')
    return item
  }

  on('votePoll', ({id, choices}) => {
    const item = openPoll(id)
    assertPost(channel(item.channelId))
    const {answers, multiple} = item.poll
    check(Array.isArray(choices) && choices.length <= (multiple ? answers.length : 1) &&
      choices.every(i => Number.isInteger(i) && i >= 0 && i < answers.length) &&
      new Set(choices).size === choices.length, 'Invalid selection.')
    // A vote replaces all previous choices by the authenticated voter.
    // Submitting [] removes that person's vote, including across devices.
    const updated = answers.map(({label, voters}, i) => {
      const next = voters.filter(memberId => memberId !== userId)
      if (choices.includes(i)) next.push(userId)
      return {label, voters: next}
    })
    store.save(['messages', {...item, poll: {...item.poll, answers: updated}}])
  })

  on('endPoll', ({id}) => {
    const item = openPoll(id)
    check(item.authorId === userId || mayManage(channel(item.channelId)),
      'Only the author or a moderator can end a poll.')
    store.save(['messages', {...item, poll: {...item.poll, endsAt: Date.now()}}])
  })
}
