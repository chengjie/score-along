fn main() {
    println!("cargo:rerun-if-changed=src/midi.c");
    cc::Build::new()
        .file("src/midi.c")
        .flag("-fblocks")
        .compile("studio_midi");
    println!("cargo:rustc-link-lib=framework=CoreMIDI");
    println!("cargo:rustc-link-lib=framework=CoreFoundation");
    println!("cargo:rerun-if-changed=src/input.m");
    cc::Build::new()
        .file("src/input.m")
        .flag("-fblocks")
        .compile("studio_input");
    for framework in ["AudioToolbox", "AVFoundation", "CoreAudio", "Foundation"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
    println!("cargo:rerun-if-changed=src/window.m");
    cc::Build::new().file("src/window.m").flag("-fobjc-arc").compile("studio_window");
    println!("cargo:rerun-if-changed=src/sheet.m");
    cc::Build::new().file("src/sheet.m").flag("-fobjc-arc").compile("studio_sheet");
    println!("cargo:rustc-link-lib=framework=PDFKit");
    tauri_build::build()
}
