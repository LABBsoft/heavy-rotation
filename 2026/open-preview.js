import { spawnSync } from 'node:child_process'

// Keep both the SSH result and the Safari URL out of terminal output and argv.
const action = process.argv[2] ?? 'issue'
if (process.platform !== 'darwin' || !['issue', 'revoke'].includes(action)) {
  throw new Error('On macOS run node 2026/open-preview.js [revoke]')
}
const result = spawnSync('fly', ['ssh', 'console', '--app', 'heavy-rotation', '--quiet',
  '--command', 'node --no-warnings /app/2026/preview.js ' + action], { encoding: 'utf8' })
if (result.status !== 0) throw new Error('Fly SSH failed. Check fly auth whoami and try again.')
if (action === 'issue') {
  const token = result.stdout.trim()
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Preview unavailable')
  const opened = spawnSync('/usr/bin/osascript', ['-'], {
    input: `tell application "Safari"
      activate
      make new document with properties {URL:"https://heavy-rotation.fly.dev/2026/#preview=${token}"}
    end tell`,
  })
  if (opened.status !== 0) throw new Error('Allow Safari automation and try again.')
} else console.log('Preview revoked.')
