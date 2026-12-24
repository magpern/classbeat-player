import com.android.build.api.artifact.SingleArtifact

// The locked shell (issue #627). No signing config: debug builds use Gradle's default debug key and
// release builds are unsigned; signing is the owner's (AGENTS.md section 1).
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * The backend the app calls, fixed in the build (ADR 0011 §3): `-Pclassbeat.backendOrigin=…` by hand, or
 * PLAYER_BACKEND_ORIGIN in the environment, which is how a release gives it (#1339), so no shell puts it into
 * a command. Not both; and one that is there but empty was lost on the way, so it fails the build. A
 * release takes only an HTTPS origin and has none by default, so it pairs with nothing until one
 * is given; a debug build defaults to loopback. Anything else fails the build. OriginPolicy checks
 * the value again at run time. The rule for https is also in player/app/packaging/address.ts, which checks a
 * release's address before any build; scripts/test-release-address.sh holds the two together.
 */
fun backendOrigin(debug: Boolean): String {
    val property = providers.gradleProperty("classbeat.backendOrigin").orNull
    val setting = providers.environmentVariable("PLAYER_BACKEND_ORIGIN").orNull
    require(property == null || setting == null) { "give classbeat.backendOrigin or PLAYER_BACKEND_ORIGIN, not both" }
    require(setting == null || setting.isNotBlank()) { "PLAYER_BACKEND_ORIGIN is empty" }
    val given = (property ?: setting)?.trim()
    val value = given ?: if (debug) "http://127.0.0.1:8000" else ""
    val https = Regex("^https://[a-z0-9-]+(\\.[a-z0-9-]+)*(:[1-9][0-9]{0,4})?$")
    val loopback = Regex("^http://(127\\.0\\.0\\.1|localhost|\\[::1\\])(:[1-9][0-9]{0,4})?$")
    require(value.isEmpty() || https.matches(value) || (debug && loopback.matches(value))) {
        "the backend's address must be an https origin (or loopback http in a debug build)"
    }
    return value
}

/**
 * The version (#1309): a release gives the one of its tag, which scripts/check-release-tag.sh checked, and the
 * code made from it. A build without them is a development build and says so; one without the other, or a
 * value of another form, fails the build.
 */
val playerVersion: String? = providers.environmentVariable("PLAYER_VERSION").orNull
val playerVersionCode: String? = providers.environmentVariable("PLAYER_VERSION_CODE").orNull
require((playerVersion == null) == (playerVersionCode == null)) { "PLAYER_VERSION and PLAYER_VERSION_CODE go together" }
require(playerVersion == null || Regex("[0-9][0-9A-Za-z.+-]{0,39}").matches(playerVersion)) { "PLAYER_VERSION is not a version" }
require(playerVersionCode == null || Regex("[1-9][0-9]{0,9}").matches(playerVersionCode)) { "PLAYER_VERSION_CODE is not a version code" }

android {
    namespace = "org.classbeat.player"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.classbeat.player"
        minSdk = 28
        targetSdk = 36
        versionCode = playerVersionCode?.toInt() ?: 1
        versionName = playerVersion ?: "development"
    }

    buildTypes {
        debug {
            isDebuggable = true
            buildConfigField("String", "BACKEND_ORIGIN", "\"${backendOrigin(debug = true)}\"")
        }
        release {
            isDebuggable = false
            buildConfigField("String", "BACKEND_ORIGIN", "\"${backendOrigin(debug = false)}\"")
            // Off: the lockdown reads Capacitor's plugin table by its field name (BridgeLockdown.kt).
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    testOptions {
        unitTests.isReturnDefaultValues = false
        // Robolectric (PairingLayoutTest) lays the native pairing screens out in a real view tree.
        unitTests.isIncludeAndroidResources = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21)
    }
}

dependencies {
    implementation(project(":capacitor-android"))
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.webkit:webkit:1.14.0")
    // The Cordova plugin manager Capacitor runs; the lockdown empties it (BridgeLockdown.kt). The same
    // version Capacitor 8.6.0 pins (CorePluginsTest checks it).
    implementation("org.apache.cordova:framework:14.0.1")
    testImplementation("junit:junit:4.13.2")
    // Draws and measures the native pairing screens in the JVM tests (issue #1014); nothing here is in the app.
    testImplementation("org.robolectric:robolectric:4.16.1")
}

// Robolectric's Android 15 jar, resolved by Gradle and handed over offline: no test downloads anything.
val robolectricAndroidAll by configurations.creating
dependencies {
    robolectricAndroidAll("org.robolectric:android-all-instrumented:15-robolectric-13954326-i7")
}
val robolectricJars = tasks.register<Copy>("robolectricJars") {
    from(robolectricAndroidAll)
    into(layout.buildDirectory.dir("robolectric-jars"))
}
tasks.withType<Test>().configureEach {
    dependsOn(robolectricJars)
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", layout.buildDirectory.dir("robolectric-jars").get().asFile.absolutePath)
}

// The pinned Capacitor package, read by the plugin allowlist test (CorePluginsTest.kt).
val capacitorPackage = rootProject.file("../node_modules/@capacitor/android")

androidComponents {
    onVariants { variant ->
        val cap = variant.name.replaceFirstChar { it.uppercase() }
        val manifest = variant.artifacts.get(SingleArtifact.MERGED_MANIFEST)
        // Each variant's JVM tests read that variant's merged manifest (ManifestTest.kt).
        tasks.matching { it.name == "test${cap}UnitTest" }.configureEach {
            val test = this as Test
            test.inputs.file(manifest)
            // The sources the test reads, not the whole package: Capacitor builds inside it.
            test.inputs.file(capacitorPackage.resolve("package.json"))
            test.inputs.file(capacitorPackage.resolve("capacitor/build.gradle"))
            test.inputs.dir(capacitorPackage.resolve("capacitor/src/main/java"))
            test.jvmArgumentProviders.add(
                CommandLineArgumentProvider {
                    listOf(
                        "-Dclassbeat.mergedManifest=${manifest.get().asFile.absolutePath}",
                        "-Dclassbeat.variant=${variant.name}",
                        "-Dclassbeat.capacitorPackage=${capacitorPackage.absolutePath}",
                    )
                },
            )
        }
    }
}

// The bundled page must be there before the app is packaged; `npm run build` in player/mobile makes it.
val bundledPage = file("src/main/assets/public/index.html")
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }.configureEach {
    doFirst {
        require(bundledPage.isFile) { "Build the page first: cd player/mobile && npm ci && npm run build" }
    }
}
