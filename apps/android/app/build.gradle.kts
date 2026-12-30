import javax.inject.Inject
import org.gradle.process.ExecOperations

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

android {
    namespace = "ru.shreklabs.universe"
    compileSdk = 37

    defaultConfig {
        applicationId = "dev.shreklabs.universe"
        minSdk = 26
        targetSdk = 37
        versionCode = 5
        versionName = "0.4.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    buildTypes {
        debug {
            buildConfigField("String", "DEFAULT_SERVER", "\"http://10.0.2.2:8090\"")
        }
        release {
            buildConfigField("String", "DEFAULT_SERVER", "\"https://universe.shrek-labs.dev\"")
        }
        create("visual") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".testbed"
            matchingFallbacks += "debug"
        }
    }
    testBuildType = "visual"
    sourceSets.getByName("visual") {
        manifest.srcFile("src/debug/AndroidManifest.xml")
        res.directories.add("src/debug/res")
    }
}

abstract class GeneratePalette @Inject constructor(private val execOperations: ExecOperations) :
    DefaultTask() {
    @get:InputFiles abstract val sources: ConfigurableFileCollection
    @get:Internal abstract val repository: DirectoryProperty
    @get:OutputDirectory abstract val outputDirectory: DirectoryProperty

    @TaskAction
    fun generate() {
        execOperations.exec {
            workingDir(repository.get().asFile)
            commandLine(
                "node",
                "scripts/android-palette.mjs",
                outputDirectory.get().asFile.absolutePath,
            )
        }
    }
}

val generatePalette =
    tasks.register<GeneratePalette>("generatePalette") {
        val repository = rootProject.projectDir.resolve("../..")
        this.repository.set(repository)
        sources.from(
            repository.resolve("apps/web/src/layouts/palette.css"),
            repository.resolve("scripts/android-palette.mjs"),
        )
        outputDirectory.set(layout.buildDirectory.dir("generated/palette"))
    }

androidComponents.beforeVariants { variant ->
    variant.hostTests[com.android.build.api.variant.HostTestBuilder.UNIT_TEST_TYPE]?.enable = true
}

androidComponents.onVariants { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(
        generatePalette,
        GeneratePalette::outputDirectory,
    )
}

tasks.withType<Test>().configureEach {
    val repository = rootProject.projectDir.resolve("../..")
    systemProperty("universe.root", repository.absolutePath)
    // The JVM interoperability test loads these files in a separate Node process.
    inputs.files(
        repository.resolve("scripts/check-vault-interop.mjs"),
        repository.resolve("apps/web/package.json"),
        repository.resolve("apps/web/src/lib/vault.ts"),
        repository.resolve("package-lock.json"),
        repository.resolve("mise.toml"),
    ).withPathSensitivity(PathSensitivity.RELATIVE)
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.libphonenumber)
    debugImplementation(libs.androidx.compose.ui.tooling)
    testImplementation(libs.junit)
    testImplementation(libs.json)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.espresso)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.rules)
    androidTestImplementation(libs.androidx.test.junit)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
