import java.util.Properties

plugins {
    id("com.android.application")
}

val releaseKeystoreFile = rootProject.file("keystore.properties")
val hasReleaseKeystore = releaseKeystoreFile.exists()
val releaseKeystore = if (hasReleaseKeystore) {
    Properties().apply { releaseKeystoreFile.inputStream().use { load(it) } }
} else {
    null
}

android {
    namespace = "cn.pianke.nas"
    compileSdk = 36

    defaultConfig {
        applicationId = "cn.pianke.nas"
        minSdk = 26
        targetSdk = 36
        versionCode = 4
        versionName = "1.2.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (releaseKeystore != null) {
                signingConfig = signingConfigs.create("release") {
                    storeFile = rootProject.file(releaseKeystore.getProperty("storeFile"))
                    storePassword = releaseKeystore.getProperty("storePassword")
                    keyAlias = releaseKeystore.getProperty("keyAlias")
                    keyPassword = releaseKeystore.getProperty("keyPassword")
                }
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
