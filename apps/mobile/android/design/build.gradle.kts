// The kit both phone apps are drawn with: its components, its tokens from the desktop's theme, and
// its fonts.
plugins {
    // In the same jar as the application plugin, whose version the root project sets.
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
}

val generatedFonts = layout.buildDirectory.dir("generated/fonts/res")

android {
    namespace = "com.runovahq.app.design"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        minSdk = 26
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    sourceSets {
        getByName("main") {
            res.directories.add(generatedFonts.get().asFile.path)
        }
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // Screenshots are compared against the committed ones, or rewritten with -Precord.
            val record = project.hasProperty("record")
            it.systemProperty("roborazzi.test.compare", (!record).toString())
            it.systemProperty("roborazzi.test.record", record.toString())
            it.systemProperty("roborazzi.test.verify", (!record).toString())
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    // The kit's pages and sheets answer the phone's back key, so they ask Android for it.
    implementation("androidx.activity:activity-compose:1.13.0")

    testImplementation(composeBom)
    testImplementation("junit:junit:4.13.2")
    testImplementation("androidx.test.ext:junit:1.3.0")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.82.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.82.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

/** One set of fonts for both platforms, named as Android's resources must be. */
val copyFonts by tasks.registering(Copy::class) {
    from(rootProject.file("../design/fonts")) { include("*.ttf") }
    into(generatedFonts.map { it.dir("font") })
    rename("Inter.ttf", "inter.ttf")
    rename("JetBrainsMono.ttf", "jetbrains_mono.ttf")
    rename("FontAwesomeSolid.ttf", "fontawesome_solid.ttf")
}

tasks.matching { it.name.endsWith("Resources") || it.name == "preBuild" }.configureEach {
    if (name != copyFonts.name) dependsOn(copyFonts)
}
