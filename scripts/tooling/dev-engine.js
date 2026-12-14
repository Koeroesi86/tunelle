// The development run has no packaged resources, so it builds the engine and says where it is (docs/app/native-engine-running.md)
const fs = require('fs')
const { resolve } = require('path')
const { buildEngine } = require('../release/build-engine')

const binary = resolve(__dirname, '../../native/engine/target/release', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine')

// cpal links against ALSA on Linux, whose headers are a package of their own
const linuxHint = () => (process.platform === 'linux' ? ' (it needs the package alsa-lib-devel on Fedora, libasound2-dev on Debian and Ubuntu)' : '')

// for a run that does not build: the engine of an earlier build, when there is one
const builtEngine = env => (env.TUNELLE_ENGINE || !fs.existsSync(binary) ? env : { ...env, TUNELLE_ENGINE: binary })

// without Rust the app still runs, with the engine setting off
const devEngine = env => {
  if (env.TUNELLE_ENGINE) return env

  try {
    buildEngine()
    return { ...env, TUNELLE_ENGINE: binary }
  } catch (error) {
    console.warn(`The audio engine was not built, so it can not be turned on${linuxHint()}: ${error.message}`)
    return env
  }
}

module.exports = { builtEngine, devEngine }
