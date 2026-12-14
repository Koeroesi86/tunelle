// The development run has no packaged resources, so it builds the engine and says where it is (docs/app/native-engine.md)
const { resolve } = require('path')
const { buildEngine } = require('../release/build-engine')

const binary = resolve(__dirname, '../../native/engine/target/release', process.platform === 'win32' ? 'tunelle-engine.exe' : 'tunelle-engine')

// without Rust the app still runs, with the engine setting off
const devEngine = env => {
  if (env.TUNELLE_ENGINE) return env

  try {
    buildEngine()
    return { ...env, TUNELLE_ENGINE: binary }
  } catch (error) {
    console.warn(`The audio engine was not built, so it can not be turned on: ${error.message}`)
    return env
  }
}

module.exports = { devEngine }
