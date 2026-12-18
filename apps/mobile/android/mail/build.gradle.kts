plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

extra["coreCrate"] = "runova-mail"
apply(from = rootProject.file("gradle/core.gradle.kts"))
val hostLibrary = extra["hostLibrary"] as File

val generatedBindings = layout.buildDirectory.dir("generated/uniffi")
val generatedLogo = layout.buildDirectory.dir("generated/logo/res")

android {
    namespace = "com.runovahq.mail"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.runovahq.mail"
        minSdk = 26
        targetSdk = 37
        versionCode = (findProperty("appVersionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("appVersionName") as String?) ?: "4.10.0"

        // The same Firebase project as the Runova app, in which Runova Mail is an app of its own. Empty
        // until there is one. The app then says that it can not be woken.
        for ((field, variable) in listOf(
            "FIREBASE_API_KEY" to "RUNOVA_FIREBASE_API_KEY",
            "FIREBASE_APP_ID" to "RUNOVA_MAIL_FIREBASE_APP_ID",
            "FIREBASE_PROJECT_ID" to "RUNOVA_FIREBASE_PROJECT_ID",
            "FIREBASE_SENDER_ID" to "RUNOVA_FIREBASE_SENDER_ID",
        )) {
            buildConfigField("String", field, "\"${System.getenv(variable).orEmpty()}\"")
        }
    }

    // Only a release build in CD has these, see docs/mobile/release.md.
    System.getenv("RUNOVA_ANDROID_KEYSTORE")?.let { keystore ->
        signingConfigs.create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("RUNOVA_ANDROID_STORE_PASSWORD")
            keyAlias = System.getenv("RUNOVA_ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("RUNOVA_ANDROID_KEY_PASSWORD")
        }
    }

    buildTypes {
        getByName("release") {
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    sourceSets {
        getByName("main") {
            kotlin.directories.add(generatedBindings.get().asFile.path)
            res.directories.add(generatedLogo.get().asFile.path)
        }
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // JVM tests load the real core, built for this computer.
            it.systemProperty("jna.library.path", hostLibrary.path)
            // Screenshots are compared against the committed ones, or rewritten with -Precord.
            val record = project.hasProperty("record")
            it.systemProperty("roborazzi.test.compare", (!record).toString())
            it.systemProperty("roborazzi.test.record", record.toString())
            it.systemProperty("roborazzi.test.verify", (!record).toString())
        }
    }
}

dependencies {
    implementation(project(":design"))
    implementation(project(":platform"))
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.biometric:biometric:1.4.0")
    // MainActivity is a FragmentActivity, and the release lint wants 1.3.0 or newer.
    implementation("androidx.fragment:fragment:1.9.1")
    implementation("com.google.firebase:firebase-messaging:26.0.3")
    implementation("net.java.dev.jna:jna:5.19.1@aar")

    testImplementation(composeBom)
    testImplementation("net.java.dev.jna:jna:5.19.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("androidx.test.ext:junit:1.3.0")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.82.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.82.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

/** The mail logo, from the one copy both platforms use. */
val copyLogo by tasks.registering(Copy::class) {
    from(rootProject.file("../design/mail"))
    into(generatedLogo.map { it.dir("drawable-nodpi") })
}

tasks.matching { it.name.endsWith("Resources") || it.name == "preBuild" }.configureEach {
    if (name != copyLogo.name) dependsOn(copyLogo)
}
