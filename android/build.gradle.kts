plugins { id("com.android.application") version "9.1.0" apply false }

// The project lives in a synced folder: RUSTY_ANDROID_BUILD keeps thousands of build files out of it.
System.getenv("RUSTY_ANDROID_BUILD")?.let { dir ->
    allprojects { layout.buildDirectory.set(file("$dir/${project.name}")) }
}
