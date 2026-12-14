// What both phone apps ask of Android in the same way.
plugins {
    // In the same jar as the application plugin, whose version the root project sets.
    id("com.android.library")
}

android {
    namespace = "com.runovahq.app.platform"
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
}
