#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

// The caller runs off the main thread. Only the native side receives a path.
int studio_music_archive(bool writing, const char *flac, char *path, size_t size) {
    __block int result = -1;
    dispatch_sync(dispatch_get_main_queue(), ^{
        NSSavePanel *panel;
        if (writing) {
            panel = [NSSavePanel savePanel];
            panel.nameFieldStringValue = flac ? [NSString stringWithUTF8String:flac] : @"ScoreAlong-Music.samusic";
        } else {
            NSOpenPanel *picker = [NSOpenPanel openPanel];
            picker.canChooseDirectories = NO;
            picker.allowsMultipleSelection = NO;
            picker.resolvesAliases = NO;
            panel = picker;
        }
        panel.allowedContentTypes = @[[UTType typeWithFilenameExtension:(flac ? @"flac" : @"samusic") conformingToType:UTTypeData]];
        panel.allowsOtherFileTypes = NO;
        NSModalResponse response = [panel runModal];
        if (response == NSModalResponseCancel) {
            result = 0;
        } else if (response == NSModalResponseOK && panel.URL.isFileURL &&
                   [panel.URL getFileSystemRepresentation:path maxLength:size]) {
            result = 1;
        }
    });
    return result;
}

// Called from a blocking worker. Keep all AppKit access on the main queue
// and pass the selected directory directly to native code, never the WebView.
static int studio_pick_folder(char *path, size_t size, BOOL canCreate) {
    __block int result = -1;
    dispatch_sync(dispatch_get_main_queue(), ^{
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.canChooseDirectories = YES;
        panel.canChooseFiles = NO;
        panel.canCreateDirectories = canCreate;
        panel.allowsMultipleSelection = NO;
        panel.resolvesAliases = NO;
        NSModalResponse response = [panel runModal];
        if (response == NSModalResponseCancel) {
            result = 0;
        } else if (response == NSModalResponseOK && panel.URL.isFileURL &&
                   [panel.URL getFileSystemRepresentation:path maxLength:size]) {
            result = 1;
        }
    });
    return result;
}

int studio_model_folder(char *path, size_t size) {
    return studio_pick_folder(path, size, NO);
}

int studio_music_folder(char *path, size_t size) {
    return studio_pick_folder(path, size, YES);
}

// Exercise the actual native chrome in --verify-launch. The WebView alone
// cannot tell if AppKit is painting a separate title strip above it.
bool studio_window_layout(void *raw) {
    if (![NSThread isMainThread]) return false;
    NSWindow *window = (__bridge NSWindow *)raw;
    NSView *content = window.contentView;
    if (!window.titlebarAppearsTransparent || window.titleVisibility != NSWindowTitleHidden ||
        !(window.styleMask & NSWindowStyleMaskFullSizeContentView) ||
        !(window.styleMask & NSWindowStyleMaskResizable) ||
        !window.movable || (window.collectionBehavior & NSWindowCollectionBehaviorFullScreenNone) ||
        fabs(content.bounds.size.height - window.frame.size.height) > 1) return false;

    NSRect controls = NSZeroRect;
    NSWindowButton buttons[] = { NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton };
    for (int i = 0; i < 3; ++i) {
        NSButton *button = [window standardWindowButton:buttons[i]];
        if (!button || button.hidden || NSIsEmptyRect(button.bounds)) return false;
        NSRect rect = [button convertRect:button.bounds toView:nil];
        controls = NSUnionRect(controls, rect);
    }
    CGFloat top = window.frame.size.height - NSMaxY(controls);
    fprintf(stderr, "SCOREALONG_WINDOW overlay %.0fx%.0f controls x=%.1f y=%.1f w=%.1f h=%.1f\n",
        content.bounds.size.width, content.bounds.size.height,
        NSMinX(controls), top, NSWidth(controls), NSHeight(controls));
    // This area is reserved in the expanded, folded and immersive layouts.
    return NSMinX(controls) >= 0 && NSMaxX(controls) < 102 && top >= 0 && top + NSHeight(controls) <= 53;
}
