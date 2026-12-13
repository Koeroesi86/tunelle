// Builds the audio engine for the package, with the license texts of its crates next to it (docs/app/native-engine.md)
const childProcess = require('child_process')
const fs = require('fs')
const { dirname, join, resolve } = require('path')

const root = resolve(__dirname, '../..')
const manifest = join(root, 'native', 'engine', 'Cargo.toml')

const licenseTexts = folder =>
  fs
    .readdirSync(folder)
    .filter(name => /^(licen[cs]e|copying|notice)/i.test(name))
    .map(name => fs.readFileSync(join(folder, name), 'utf8').trim())

const notice = ({ name, version, license, manifest_path: path }) => [`## ${name} ${version} (${license})`, ...licenseTexts(dirname(path))].join('\n\n')

const buildEngine = () => {
  const cargo = args => childProcess.execFileSync('cargo', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] })
  cargo(['build', '--release', '--locked', '--features', 'device', '--manifest-path', manifest])
  // the crates of every system are listed, which names more than one binary holds
  const { packages } = JSON.parse(cargo(['metadata', '--format-version', '1', '--locked', '--features', 'device', '--manifest-path', manifest]))
  const notices = packages.filter(({ source }) => source).map(notice)
  fs.writeFileSync(join(root, 'native', 'engine', 'target', 'release', 'THIRD-PARTY-LICENSES.txt'), `${notices.join('\n\n')}\n`)
}

module.exports = { buildEngine }
