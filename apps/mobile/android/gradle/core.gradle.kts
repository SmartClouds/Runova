// Builds an app's Rust core and generates its Kotlin bindings. An app applies this after saying which
// crate is its core:
//
//   extra["coreCrate"] = "runova-ffi"
//   apply(from = rootProject.file("gradle/core.gradle.kts"))

val coreCrate = extra["coreCrate"] as String
val coreDir = rootProject.file("../core")
val generatedBindings = layout.buildDirectory.dir("generated/uniffi")

// Cargo's output folder. CI points CARGO_TARGET_DIR at the runner's tool cache, so the core and
// its dependencies are not built from scratch every run.
val coreTarget = System.getenv("CARGO_TARGET_DIR")?.takeIf { it.isNotBlank() }?.let { file(it) }
    ?: coreDir.resolve("target")
val hostLibrary = coreTarget.resolve("debug")
val hostLibraryFile = System.mapLibraryName(coreCrate.replace('-', '_'))

extra["hostLibrary"] = hostLibrary

val buildHostCore by tasks.registering(Exec::class) {
    workingDir = coreDir
    commandLine("cargo", "build", "--jobs", "2", "-p", coreCrate)
}

val generateBindings by tasks.registering(Exec::class) {
    dependsOn(buildHostCore)
    workingDir = coreDir
    commandLine(
        "cargo", "run", "--jobs", "2", "-p", "runova-bindgen", "--",
        "generate", "--library", hostLibrary.resolve(hostLibraryFile).path,
        "--language", "kotlin", "--no-format",
        "--out-dir", generatedBindings.get().asFile.path,
    )
}

// Everything that compiles Kotlin needs the generated bindings first.
tasks.matching { it.name.startsWith("compile") || it.name == "preBuild" }.configureEach {
    if (name != generateBindings.name) dependsOn(generateBindings)
}

/**
 * The core for the phone: arm64 for devices, x86_64 for the emulator. CI builds the apps only to
 * test them, so it passes -PcoreAbis=x86_64 -PcoreProfile=ci: one ABI, without the release profile's
 * LTO pass. Two ABIs with that pass, on top of the host build, did not fit in the job's 40 minutes.
 */
val coreAbis = ((findProperty("coreAbis") as String?) ?: "arm64-v8a,x86_64").split(",").map { it.trim() }
val coreProfile = (findProperty("coreProfile") as String?) ?: "release"

val buildAndroidCore by tasks.registering(Exec::class) {
    workingDir = coreDir
    commandLine(
        listOf("cargo", "ndk") + coreAbis.flatMap { listOf("-t", it) } + listOf(
            "-P", "26",
            "-o", project.file("src/main/jniLibs").path,
            "build", "--profile", coreProfile, "--jobs", "2", "-p", coreCrate,
        ),
    )
}

tasks.matching { it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }.configureEach {
    dependsOn(buildAndroidCore)
}
