export const app = 'heavy-rotation'
const volume = 'heavy_rotation_data'

export async function findMachine(run) {
  const volumes = JSON.parse(await run(['volumes', 'list', '--app', app, '--json']))
  const matches = volumes.filter(row => row.name === volume && row.attached_machine_id)
  if (matches.length !== 1 || !/^[a-f0-9]+$/.test(matches[0].attached_machine_id)) {
    throw new Error('Expected one attached ' + volume + ' volume. Check fly volumes list --app ' + app)
  }
  return matches[0].attached_machine_id
}
