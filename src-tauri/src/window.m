#import <AppKit/AppKit.h>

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
