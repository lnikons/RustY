import groovy.json.JsonSlurper
import java.util.Properties

plugins { id("com.android.application") }

val repo: File = rootProject.projectDir.parentFile

// One version for both platforms.
val appVersion = (JsonSlurper().parse(repo.resolve("src-tauri/tauri.conf.json")) as Map<*, *>)["version"] as String
val (major, minor, patch) = appVersion.split(".").map { it.toInt() }

// The release key stays outside the repository: a properties file with storeFile, storePassword, keyAlias, keyPassword.
val keyFile = file(System.getenv("RUSTY_ANDROID_KEY") ?: "${System.getProperty("user.home")}/.rusty-android/key.properties")
val key = Properties().apply { if (keyFile.isFile) keyFile.inputStream().use { load(it) } }

/** The interface: shared files from /ui, the phone's own files from /android/ui, and the script for the YouTube Music page. */
abstract class CollectUi : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val shared: DirectoryProperty
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val phone: DirectoryProperty
    @get:InputFile @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val engine: RegularFileProperty
    @get:OutputDirectory abstract val out: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations

    @TaskAction
    fun run() {
        fs.sync {
            into(out)
            from(shared) { into("ui"); exclude("index.html", "js/app.js") }
            from(phone) { into("ui") }
            from(engine)
        }
    }
}

android {
    namespace = "io.github.lnikons.rusty"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = "io.github.lnikons.rusty"
        minSdk = 31
        targetSdk = 36
        versionName = appVersion
        versionCode = major * 10000 + minor * 100 + patch
        androidResources.localeFilters += listOf("en", "uk", "ru")
    }
    signingConfigs {
        if (keyFile.isFile) create("release") {
            storeFile = keyFile.resolveSibling(key.getProperty("storeFile"))
            storePassword = key.getProperty("storePassword")
            keyAlias = key.getProperty("keyAlias")
            keyPassword = key.getProperty("keyPassword")
        }
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    packaging { resources.excludes += "META-INF/**" }
    lint { checkReleaseBuilds = false }
    testOptions { unitTests.isReturnDefaultValues = true }
}

androidComponents {
    onVariants { v ->
        val task = tasks.register<CollectUi>("collect${v.name.replaceFirstChar { it.uppercase() }}Ui") {
            shared.set(repo.resolve("ui"))
            phone.set(rootProject.projectDir.resolve("ui"))
            engine.set(repo.resolve("src-tauri/src/engine.js"))
        }
        v.sources.assets?.addGeneratedSourceDirectory(task, CollectUi::out)
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.15.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
