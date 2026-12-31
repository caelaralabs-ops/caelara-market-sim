// Puts together the folder that is pushed to the Space: the files here, the package's src and the licence.
//   node space/build.mjs <empty folder>
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url)), out = process.argv[2] && resolve(process.argv[2])
if (!out) throw new Error('name the folder to write')
if (existsSync(out) && readdirSync(out).some((f) => f !== '.git')) throw new Error(`${out} is not empty`)
mkdirSync(out, { recursive: true })
for (const f of ['README.md', 'requirements.txt', 'app.py', 'runner.mjs']) cpSync(join(here, f), join(out, f))
cpSync(join(here, '..', 'src'), join(out, 'src'), { recursive: true }); cpSync(join(here, '..', 'LICENSE'), join(out, 'LICENSE'))
console.log(`written: ${out}`)
