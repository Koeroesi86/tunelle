// `npm start` runs the built app, with the engine of an earlier build (docs/app/native-engine-running.md)
const { builtEngine } = require('./dev-engine')

Object.assign(process.env, builtEngine(process.env))
// the command of the `electron` package, which takes the arguments of this script
require('electron/cli')
