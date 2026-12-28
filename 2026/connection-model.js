export function visible(state, viewer) {
  const shared = state.groups.filter(g => g.members.includes(viewer))
  return state.people.filter(p => p.position !== null).sort((a, b) => a.position - b.position)
    .flatMap(person => {
      const paths = shared.filter(g => g.members.includes(person.id)).map(g => 'Group · ' + g.name)
      if (state.grants.some(([from, to]) => from === viewer && to === person.id)) paths.push('Direct')
      return paths.length ? [{ ...person, paths }] : []
    })
}

export const label = p => p.name + ' (' + p.id + ')'

// Accept a complete draft but send only individual changes across SSH.
// Neither people nor publication state can be edited here.
export function review(base, draft) {
  function check(ok) {
    if (!ok) throw new Error('Invalid draft')
  }
  const people = new Map(base.people.map(p => [p.id, p]))
  const groups = new Map(base.groups.map(g => [g.id, g]))
  const changes = []
  const summary = []
  const add = (change, description) => {
    changes.push(change)
    summary.push(description)
  }
  check(Array.isArray(draft.groups) && Array.isArray(draft.grants))
  const seen = new Set()
  for (const group of draft.groups) {
    const { id, name, members } = group
    check(typeof id === 'string' && !seen.has(id))
    seen.add(id)
    const old = groups.get(id)
    if (old?.name !== name || !old) {
      check(typeof name === 'string' && name.trim() === name && name.length && name.length <= 80 &&
        !/[\x00-\x1f\x7f]/.test(name))
      if (old) add(['rename', id, name], 'Rename ' + label(old) + ' to ' + name)
      else {
        check(/^g-[a-f0-9-]{36}$/.test(id))
        add(['create', id, name], 'Create ' + label(group))
      }
    }
    check(Array.isArray(members) && new Set(members).size === members.length)
    for (const person of members) {
      check(people.has(person))
      if (!old?.members.includes(person)) add(['join', id, person], 'Add ' + label(people.get(person)) + ' to ' + label(group))
    }
    for (const person of old?.members ?? []) {
      if (!members.includes(person)) add(['leave', id, person], 'Remove ' + label(people.get(person)) + ' from ' + label(group))
    }
  }
  for (const id of groups.keys()) check(seen.has(id))

  const keys = pairs => new Set(pairs.map(pair => JSON.stringify(pair)))
  const before = keys(base.grants)
  const after = keys(draft.grants)
  check(after.size === draft.grants.length)
  for (const [pairs, other, action] of [[draft.grants, before, 'grant'], [base.grants, after, 'revoke']]) {
    for (const pair of pairs) {
      if (other.has(JSON.stringify(pair))) continue
      check(Array.isArray(pair) && pair.length === 2)
      const [from, to] = pair
      check(people.has(from) && people.get(to)?.position != null)
      add([action, from, to], (action === 'grant' ? 'Grant ' : 'Revoke ') +
        label(people.get(from)) + ' → ' + label(people.get(to)))
    }
  }
  const impact = []
  for (const viewer of base.people) {
    const current = visible(base, viewer.id)
    const next = visible({ ...draft, people: base.people }, viewer.id)
    for (const [list, other, verb] of [[next, current, ' gains '], [current, next, ' loses ']]) {
      const diff = list.filter(p => !other.some(q => p.id === q.id))
      if (diff.length) impact.push(label(viewer) + verb + diff.map(label).join(', '))
    }
  }
  return { changes, summary, impact }
}
