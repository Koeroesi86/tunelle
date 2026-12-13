const { listPackage, extractFile } = require('@electron/asar')
const { createHash } = require('crypto')
const { spawnSync } = require('child_process')
const { existsSync, readdirSync, readFileSync } = require('fs')
const { normalize, resolve } = require('path')
const { readUpdateInformation, updateInformation } = require('./appimage-update-info')
const { exceedsGlibc, highestGlibc } = require('./glibc')
const { engineProgram, ffmpegProgram, mediaControlsAddon, packagedEngineFolder, packagedFfmpegFolder, packagedMediaControlsFolder, resourcesFolder, storePackage, updateMetadata } = require('./dist-layout')
const { checkBinary } = require('../ffmpeg/ffmpeg-build')
const ffmpegSource = require('../ffmpeg/ffmpeg-source.json')

// usage: node scripts/release/check-dist.js
// lists what the packaged app contains and fails on files that must not ship: secrets, source maps, tests and the sources of the app
// the update metadata that electron-updater reads from the release, and the installer it has to list
// the packaged app is the one of the architecture of the machine (see scripts/release/dist-layout.js)
const archive = resolve(__dirname, '../..', resourcesFolder(process.platform, process.arch), 'app.asar')

const forbidden = [
  [/(^|\/)\.env(\.|$)/, 'environment file'],
  [/\.(pem|key|p12|pfx|crt)$/, 'key or certificate'],
  [/(^|\/)\.git(\/|$)/, 'git folder'],
  [/\.map$/, 'source map'],
  [/\.(test|spec)\.[jt]sx?$/, 'test'],
  [/^\/(electron|client|scripts|coverage|\.cache|\.claude|\.github)\//, 'source or tooling folder'],
  [/^\/index\.ts$/, 'source file']
]
// the required files, so that a changed glob in package.json can not silently drop them
const required = ['/package.json', '/out/index.js', '/out/electron/preload.js', '/out/electron/loudness-preload.js', '/build/index.html', '/build/loudness.html', '/build/loudness.js', '/migrations']

if (!existsSync(archive)) {
  console.error(`${archive} does not exist, run npm run dist first`)
  process.exit(1)
}

const files = listPackage(archive, { isPack: false }).map(file => file.replace(/\\/g, '/'))
const problems = [
  ...files.flatMap(file => forbidden.filter(([pattern]) => pattern.test(file)).map(([, label]) => `${label}: ${file}`)),
  ...required.filter(path => !files.some(file => file === path || file.startsWith(`${path}/`))).map(path => `missing: ${path}`)
]

// the decode-only LGPL ffmpeg ships next to its notice and license text, and is the build that scripts/ffmpeg/ffmpeg-source.json describes (docs/development/ffmpeg-build.md)
const ffmpegFolder = resolve(__dirname, '../..', packagedFfmpegFolder(process.platform, process.arch))
const ffmpegPath = resolve(ffmpegFolder, ffmpegProgram(process.platform))
;[ffmpegPath, resolve(ffmpegFolder, ffmpegProgram(process.platform).replace('ffmpeg', 'ffprobe')), resolve(ffmpegFolder, 'NOTICE.txt'), resolve(ffmpegFolder, 'COPYING.LGPLv2.1')]
  .filter(file => !existsSync(file))
  .forEach(file => problems.push(`missing: ${file}`))
if (existsSync(ffmpegPath)) {
  const ask = args => spawnSync(ffmpegPath, args, { encoding: 'utf8' })
  const [version, decoders] = [ask(['-version']), ask(['-hide_banner', '-decoders'])]
  if (version.status !== 0) problems.push(`the packaged ffmpeg does not run: ${version.error?.message ?? version.stderr}`)
  else
    try {
      checkBinary(version.stdout, decoders.stdout, ffmpegSource)
    } catch (error) {
      problems.push(`the packaged ffmpeg: ${error.message}`)
    }
}

// the audio engine ships with the device output and starts, so its libraries are found (docs/app/native-engine.md)
const engineFolder = resolve(__dirname, '../..', packagedEngineFolder(process.platform, process.arch))
const enginePath = resolve(engineFolder, engineProgram(process.platform))
;[enginePath, resolve(engineFolder, 'THIRD-PARTY-LICENSES.txt')].filter(file => !existsSync(file)).forEach(file => problems.push(`missing: ${file}`))
if (existsSync(enginePath)) {
  const listed = spawnSync(enginePath, ['--list-devices'], { encoding: 'utf8' })
  if (listed.status !== 0 || listed.stderr?.includes('without the device feature')) problems.push(`the packaged engine does not run with a device output: ${listed.error?.message ?? listed.stderr}`)
}

// the media controls of macOS and Windows load, which is all that can be asked without a window (docs/app/native-media-controls.md)
const controlsFolder = resolve(__dirname, '../..', packagedMediaControlsFolder(process.platform, process.arch))
const addonPath = resolve(controlsFolder, mediaControlsAddon)
const loadAddon = () => {
  try {
    process.dlopen({ exports: {} }, addonPath)
  } catch (error) {
    problems.push(`the packaged media controls do not load: ${error.message}`)
  }
}
if (process.platform !== 'linux') {
  ;[addonPath, resolve(controlsFolder, 'THIRD-PARTY-LICENSES.txt')].filter(file => !existsSync(file)).forEach(file => problems.push(`missing: ${file}`))
  if (existsSync(addonPath)) loadAddon()
}

// a font that is a JavaScript module (file-loader with esModule) fails to decode in the renderer, so the text falls back
files
  .filter(file => file.startsWith('/build/') && file.endsWith('.woff2'))
  .filter(file => extractFile(archive, normalize(file.slice(1))).subarray(0, 4).toString('latin1') !== 'wOF2')
  .forEach(file => problems.push(`not a woff2 font: ${file}`))

// a job that builds the Flatpak only (TUNELLE_LINUX_PACKAGE, see scripts/release/dist.js) has no update metadata: the Flatpak updates through its repository
const linuxPackage = process.env.TUNELLE_LINUX_PACKAGE
const [metadataPath, installer] = updateMetadata(process.platform, process.arch)
const metadataFile = resolve(__dirname, '../..', metadataPath)
if (linuxPackage === 'flatpak') console.log('Flatpak only, no update metadata to check')
else if (!existsSync(metadataFile)) problems.push(`missing: ${metadataPath}`)
else {
  const metadata = readFileSync(metadataFile, 'utf8')
  if (!installer.test(metadata)) problems.push(`${metadataPath} does not list ${installer}`)
  // the release workflow uploads the files as they are named here, and GitHub renames an asset with a space in its name,
  // so the updater would ask for a file that is not in the release
  const listed = [...metadata.matchAll(/^\s*(?:- )?url: (.+)$/gm)].map(([, name]) => name.trim())
  listed.filter(name => !existsSync(resolve(__dirname, '../..', 'dist', name))).forEach(name => problems.push(`${metadataPath} lists ${name}, which is not in dist/`))
  listed.filter(name => !/^[\w.-]+$/.test(name)).forEach(name => problems.push(`${metadataPath} lists ${name}, which GitHub would rename`))
}
// the package of the Microsoft Store has to be built, and the updater must not be pointed to it: the Store updates it
const store = storePackage(process.platform, process.arch)
if (store && !readdirSync(resolve(__dirname, '../..', 'dist')).some(name => store.test(name))) problems.push(`missing: a file in dist/ named like ${store}`)
if (store && existsSync(metadataFile) && /\.appx\b/.test(readFileSync(metadataFile, 'utf8'))) problems.push(`${metadataPath} lists the package of the Microsoft Store`)
// the packaged app must know where to look for updates, linux-unpacked is rebuilt by the flatpak build, which has none on purpose
if (process.platform !== 'linux' && !existsSync(resolve(archive, '..', 'app-update.yml'))) problems.push('missing: app-update.yml')

// the AppImage catalogues run the app on the oldest supported Ubuntu LTS (22.04, glibc 2.35): a binary that asks for a newer glibc does not start there
const maxGlibc = [2, 35]
if (linuxPackage === 'appimage') {
  const unpacked = resolve(archive, '..')
  readdirSync(unpacked, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && (/\.(node|so(\.\d+)*)$/.test(entry.name) || entry.name === 'Tunelle'))
    .map(entry => resolve(entry.parentPath, entry.name))
    .map(file => [file, highestGlibc(readFileSync(file))])
    .filter(([, version]) => exceedsGlibc(version, maxGlibc))
    .forEach(([file, version]) => problems.push(`needs glibc ${version.join('.')}, more than ${maxGlibc.join('.')}: ${file}`))
}

// the AppImage names its zsync file in its update information (AppImageUpdate and appimageupdatetool, which AM runs, read it), and electron-updater only accepts an update when
// the hash in the update metadata is the one of the file: the information has to be in the AppImage before it is hashed, and the zsync file (scripts/release/zsync.js, run by the workflow) next to it
const checkAppImage = name => {
  const dist = resolve(__dirname, '../..', 'dist')
  const content = readFileSync(resolve(dist, name))

  if (readUpdateInformation(content) !== updateInformation(process.arch)) problems.push(`${name} does not carry the update information ${updateInformation(process.arch)}`)
  if (!readFileSync(metadataFile, 'utf8').includes(createHash('sha512').update(content).digest('base64'))) problems.push(`${metadataPath} does not list the hash of ${name}`)
  if (linuxPackage === 'appimage' && !existsSync(resolve(dist, `${name}.zsync`))) problems.push(`missing: ${name}.zsync`)
}
if (process.platform === 'linux' && linuxPackage !== 'flatpak' && existsSync(metadataFile)) {
  const appImages = readdirSync(resolve(__dirname, '../..', 'dist')).filter(name => name.endsWith('.AppImage'))

  if (appImages.length !== 1) problems.push(`expected one AppImage in dist/, found ${appImages.length}`)
  appImages.forEach(checkAppImage)
}

problems.slice(0, 50).forEach(problem => console.error(problem))
console.log(`${files.length} files in ${archive}, ${problems.length} problems`)
process.exit(problems.length ? 1 : 0)
