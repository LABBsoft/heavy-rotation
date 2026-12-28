import { label, review, visible } from './connection-model.js'

const token = location.hash.slice(1)
history.replaceState(null, '', '/')
const $ = selector => document.querySelector(selector)
const panel = $('section')
const footer = $('footer')
const message = $('#message')
let base, draft, groupId, viewer, person
let tab = 'Groups'

function el(tag, text, parent = panel) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}

function button(text, click, parent, primary = false) {
  const node = el('button', text, parent)
  node.onclick = click
  if (primary) node.className = 'primary'
  return node
}

function select(title, items, id, change) {
  const row = el('label', title + ' ')
  const menu = el('select', '', row)
  for (const item of items) menu.add(new Option(label(item), item.id))
  menu.value = id
  menu.onchange = () => { change(menu.value); render() }
}

function toggle(text, checked, change, disabled = false) {
  const row = el('label', text)
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.checked = checked
  box.disabled = disabled
  box.onchange = () => { change(box.checked); render() }
  row.prepend(box)
}

async function request(action, body) {
  message.textContent = 'Checking Fly…'
  document.body.inert = true
  try {
    const response = await fetch('/' + action, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.status === 403) throw new Error('Reopen the private terminal link.')
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    message.textContent = ''
    return data
  } catch (error) {
    message.textContent = error.message + (action === 'apply' ? ' Verify with Reload before editing again.' : '')
    message.scrollIntoView()
  } finally {
    document.body.inert = false
  }
}

function reset(state) {
  base = state
  draft = structuredClone(state)
  groupId = draft.groups[0]?.id
  viewer = draft.people[0]?.id
  person = draft.people[1]?.id ?? viewer
  $('#target').textContent = 'heavy-rotation / ' + state.machine + (state.published ? ' · Published' : ' · Unpublished')
  render()
}

function groups() {
  el('p', 'Members see every submission in their group, including their own. Viewer-only members can see others.')
  const group = draft.groups.find(g => g.id === groupId)
  if (group) select('Group', draft.groups, groupId, id => { groupId = id })
  function nameField(current) {
    const row = el('div', '', panel)
    row.className = 'row'
    const input = el('input', '', row)
    input.value = current?.name ?? ''
    input.placeholder = 'New group name'
    input.setAttribute('aria-label', current ? 'Group name' : input.placeholder)
    input.maxLength = 80
    function save() {
      const name = input.value.trim()
      if (!name || /[\x00-\x1f\x7f]/.test(name)) return input.focus()
      if (current) current.name = name
      else {
        groupId = 'g-' + crypto.randomUUID()
        draft.groups.push({ id: groupId, name, members: [] })
      }
      render()
    }
    input.onkeydown = event => { if (event.key === 'Enter') save() }
    button(current ? 'Rename' : 'Create group', save, row)
  }
  if (group) nameField(group)
  nameField()
  if (!group) return
  el('h2', 'Members · ' + group.members.length)
  for (const p of draft.people) {
    toggle(label(p) + (p.position === null ? ' · Viewer only' : ''), group.members.includes(p.id), checked => {
      group.members = checked ? [...group.members, p.id] : group.members.filter(id => id !== p.id)
    })
  }
}

function connections() {
  el('p', 'Check both directions for mutual access. Removing a direct grant leaves shared groups intact.')
  select('Viewer', draft.people, viewer, id => { viewer = id })
  select('Other person', draft.people, person, id => { person = id })
  function direction(a, b) {
    const from = draft.people.find(p => p.id === a)
    const to = draft.people.find(p => p.id === b)
    const matches = pair => pair[0] === a && pair[1] === b
    toggle(label(from) + ' can see ' + label(to) + (to.position === null ? ' · No submission' : ''),
      draft.grants.some(matches), checked => {
        draft.grants = checked ? [...draft.grants, [a, b]] : draft.grants.filter(pair => !matches(pair))
      }, to.position === null)
  }
  direction(viewer, person)
  if (viewer !== person) direction(person, viewer)
  el('h2', 'Direct grants for this viewer')
  const list = el('ul', '')
  for (const [a,b] of draft.grants) {
    if (a !== viewer) continue
    const item = el('li', label(draft.people.find(p => p.id === b)) + ' ', list)
    button('Edit', () => { person = b; render() }, item)
  }
  if (!list.children.length) el('p', 'None')
}

function preview() {
  select('View as', draft.people, viewer, id => { viewer = id })
  const roster = visible(draft, viewer)
  el('h2', 'Your sky · ' + roster.length)
  el('p', 'Draft in submission order, assuming publication. Each person appears once with all access paths.')
  const list = el('ol', '')
  for (const p of roster) el('small', p.paths.join(' / '), el('li', label(p) + ' ', list))
  if (!roster.length) el('p', 'No visible submissions.')
}

async function reload() {
  const state = await request('state')
  if (state) reset(state)
}

function render() {
  $('nav').replaceChildren()
  panel.replaceChildren()
  footer.replaceChildren()
  message.textContent = ''
  for (const name of ['Groups', 'Connections', 'Preview']) {
    button(name, () => { tab = name; render() }, $('nav')).setAttribute('aria-pressed', name === tab)
  }
  if (!draft.people.length) el('p', 'No people in this edition.')
  else ({ Groups: groups, Connections: connections, Preview: preview })[tab]()
  const count = review(base, draft).changes.length
  button('Reload', () => { if (!count || confirm('Discard this draft and reload Fly?')) reload() }, footer)
  button('Review changes · ' + count, showReview, footer, true).disabled = !count
}

async function showReview() {
  const report = await request('review', { version: base.version, groups: draft.groups, grants: draft.grants })
  if (!report) return
  $('nav').replaceChildren()
  panel.replaceChildren()
  footer.replaceChildren()
  el('h2', 'Review before applying to Fly')
  el('p', base.published ? 'Published edition. Access changes take effect immediately.' : 'Edition stays unpublished.')
  const list = el('ul', '')
  for (const line of report.summary) el('li', line, list)
  el('h2', 'Constellation changes')
  if (!report.impact.length) el('p', 'No change to visible contributors.')
  const impact = el('ul', '')
  for (const line of report.impact) el('li', line, impact)
  button('Back to draft', render, footer)
  const apply = button('Apply to Fly', async () => {
    apply.disabled = true
    const state = await request('apply', { ticket: report.ticket })
    if (state) {
      reset(state)
      message.textContent = 'Applied to Fly.'
    } else button('Reload', reload, footer)
    window.scrollTo(0, 0)
  }, footer, true)
  window.scrollTo(0, 0)
}

button('Reload', reload, footer)
reload()
