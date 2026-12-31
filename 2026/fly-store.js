import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { app as target } from './fly-machine.js'

function ssh(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('fly', args, { timeout: 60000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout))
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

export async function runStore(file, machine, plan, run = ssh) {
  // Keep names and IDs out of command arguments and avoid staging files.
  const payload = Buffer.from(JSON.stringify(plan ?? null)).toString('base64')
  const input = await readFile(new URL(file, import.meta.url), 'utf8') +
    "\nonFly(JSON.parse(Buffer.from('" + payload + "', 'base64').toString()))\n"
  const output = await run(['ssh', 'console', '--app', target, '--machine', machine,
    '--quiet', '--pty=false', '--command', 'node --input-type=module -'], input)
  const line = output.split(/\r?\n/).find(s => s.startsWith('HR:'))
  if (!line) throw new Error('Missing Fly response')
  return JSON.parse(line.slice(3))
}
