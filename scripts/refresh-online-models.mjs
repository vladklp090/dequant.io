import { readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readSnapshot, refreshOnlineModels } from '../src/data/onlineModels.ts'

const target = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(
  new URL('../public/data/online-models.json', import.meta.url),
)
let previous = {}
try {
  previous = readSnapshot(JSON.parse(await readFile(target, 'utf8')))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const { snapshot, updated, failures } = await refreshOnlineModels(previous, true)
if (updated) {
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(snapshot) + '\n')
  await rename(temporary, target)
  console.log(`Updated ${updated} model sources in ${target}`)
}
if (failures.length) {
  console.error(`Unavailable sources: ${failures.join(', ')}`)
  process.exitCode = 1
}
