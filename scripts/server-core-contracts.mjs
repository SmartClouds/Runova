/**
 * How `node scripts/server-core.mjs contracts` runs the TypedSignalR generator (dotnet-tsrts).
 *
 * The generator's package only ships builds for .NET 8, 9 and 10, and it finds MSBuild through
 * MSBuildLocator, which skips every SDK newer than the runtime the generator runs on. A machine
 * with an old .NET 10 runtime next to the .NET 11 SDK that global.json asks for (the SmartAgent2
 * runner, CI #534 and #536) started it on 10, it found no SDK it could load and stopped with
 * "No instances of MSBuild could be detected". With LatestMajor it always runs on the newest
 * runtime, the one that came with the SDK, whatever older runtimes are lying around.
 */
export function generatorEnv(env = process.env) {
  return { ...env, DOTNET_ROLL_FORWARD: 'LatestMajor' };
}
