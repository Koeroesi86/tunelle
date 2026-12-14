// Builds the addon of the media controls of macOS and Windows for the package (docs/app/native-media-controls.md)
const fs = require('fs')
const { join } = require('path')
const { buildCrate } = require('./build-engine')
const { mediaControlsAddon } = require('./dist-layout')

// Node loads a library under the name of an addon only
const libraries = { darwin: 'libtunelle_media_controls.dylib', win32: 'tunelle_media_controls.dll' }

const buildMediaControls = () => {
  const release = buildCrate('media-controls')
  fs.copyFileSync(join(release, libraries[process.platform]), join(release, mediaControlsAddon))
}

module.exports = { buildMediaControls }
