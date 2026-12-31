import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileDigest, revisionPath, verifiedFile } from './photo-storage.js'

const run = promisify(execFile)

async function validate(path) {
  try {
    // Force the MP4 demuxer and decode frames locally. Never follow playlists or network URLs.
    const { stdout, stderr } = await run('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-count_frames',
      '-show_streams', '-show_format', '-of', 'json', path,
    ])
    const { streams, format } = JSON.parse(stdout)
    const videos = streams.filter(s => s.codec_type === 'video')
    const audio = streams.filter(s => s.codec_type === 'audio')
    const [v] = videos
    if (stderr.trim() || !/^(isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(format.tags?.major_brand) ||
        !(Number(format.duration) > 0) || videos.length !== 1 || audio.length > 1 ||
        streams.length !== videos.length + audio.length || v.disposition.attached_pic ||
        v.codec_name !== 'h264' || v.codec_tag_string !== 'avc1' || v.pix_fmt !== 'yuv420p' ||
        !(v.nb_read_frames > 0) || audio.some(a => a.codec_name !== 'aac' || a.profile !== 'LC' ||
          a.channels > 2 || !(a.nb_read_frames > 0))) throw new Error('Unsupported tracks')
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Video validation requires ffprobe. On Mac run brew install ffmpeg')
    throw new Error('Invalid or incompatible MP4: ' + path +
      '. Convert to H.264 yuv420p with optional AAC-LC stereo using the Mac command in docs/2026-curator.md.')
  }
}

export async function prepareVideo({ root, person, source, stage, year, dryRun, previous }) {
  const prefix = 'photos/' + person + '/'
  if (typeof source !== 'string' || !source.startsWith(prefix) ||
      !/^[^/\\:|#\[\]\x00-\x1f]+\.mp4$/i.test(source.slice(prefix.length))) throw new Error('Invalid Video path')
  for (const directory of [join(root, 'photos'), join(root, 'photos', person)]) {
    if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid Video directory: ' + directory)
  }
  const path = resolve(root, source)
  const stat = await lstat(path)
  if (!stat.isFile() || !stat.size) throw new Error('Expected a nonempty Video file: ' + source)
  const checksum = await fileDigest(path)
  if (previous?.checksum === checksum) return previous
  const video = { id: previous?.id ?? randomUUID(), revision: randomUUID(), bytes: stat.size, checksum }
  if (dryRun) await validate(path)
  else {
    const directory = revisionPath(stage, year, video.id, video.revision)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const file = 'video.mp4'
    await copyFile(path, join(directory, file))
    await verifiedFile(directory, { ...video, file })
    await validate(join(directory, file))
  }
  return video
}
