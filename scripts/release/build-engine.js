// Builds the audio engine for the package, with the license texts of its crates next to it (docs/app/native-engine.md)
const childProcess = require('child_process')
const fs = require('fs')
const { homedir } = require('os')
const { delimiter, dirname, join, resolve } = require('path')

const root = resolve(__dirname, '../..')

// rustup installs cargo into the home folder, which the shell of an IDE may not have on PATH; one on PATH wins
const cargoEnv = () => ({ ...process.env, PATH: [process.env.PATH, join(homedir(), '.cargo', 'bin')].join(delimiter) })

const licenseTexts = folder =>
  fs
    .readdirSync(folder)
    .filter(name => /^(licen[cs]e|copying|notice)/i.test(name))
    .map(name => fs.readFileSync(join(folder, name), 'utf8').trim())

const notice = ({ name, version, license, manifest_path: path }) => [`## ${name} ${version} (${license})`, ...licenseTexts(dirname(path))].join('\n\n')

// builds the crate for release, and writes the license texts of its crates next to what it built
const buildCrate = (crate, features = []) => {
  const manifest = join(root, 'native', crate, 'Cargo.toml')
  const cargo = args => childProcess.execFileSync('cargo', args, { encoding: 'utf8', env: cargoEnv(), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] })
  cargo(['build', '--release', '--locked', ...features, '--manifest-path', manifest])
  // the crates of every system are listed, which names more than one binary holds
  const { packages } = JSON.parse(cargo(['metadata', '--format-version', '1', '--locked', ...features, '--manifest-path', manifest]))
  // and the notice of the crate itself, for the code that it has adapted from another one
  const notices = [...packages.filter(({ source }) => source).map(notice), ...licenseTexts(dirname(manifest))]
  const release = join(root, 'native', crate, 'target', 'release')
  fs.writeFileSync(join(release, 'THIRD-PARTY-LICENSES.txt'), `${notices.join('\n\n')}\n`)
  return release
}

const buildEngine = () => buildCrate('engine', ['--features', 'device'])

module.exports = { buildCrate, buildEngine }
