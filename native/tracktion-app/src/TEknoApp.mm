#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

#include "TeknoEngineHost.h"
#include <juce_gui_basics/juce_gui_basics.h>
#include <memory>

// ============================================================================
// JSON Conversion Helpers (NSDictionary/NSArray <-> juce::var)
// ============================================================================
static juce::var ObjCToJuceVar(id obj) {
    if (!obj || obj == [NSNull null]) return juce::var();
    if ([obj isKindOfClass:[NSNumber class]]) {
        NSNumber *num = (NSNumber *)obj;
        if (CFGetTypeID((__bridge CFTypeRef)num) == CFBooleanGetTypeID())
            return juce::var([num boolValue]);
        const char *type = [num objCType];
        if (strcmp(type, @encode(double)) == 0 || strcmp(type, @encode(float)) == 0)
            return juce::var([num doubleValue]);
        return juce::var((juce::int64)[num longLongValue]);
    }
    if ([obj isKindOfClass:[NSString class]]) {
        return juce::var(juce::String::fromUTF8([(NSString *)obj UTF8String]));
    }
    if ([obj isKindOfClass:[NSArray class]]) {
        juce::Array<juce::var> arr;
        for (id item in (NSArray *)obj)
            arr.add(ObjCToJuceVar(item));
        return juce::var(arr);
    }
    if ([obj isKindOfClass:[NSDictionary class]]) {
        auto *d = new juce::DynamicObject();
        NSDictionary *dict = (NSDictionary *)obj;
        for (id key in dict) {
            if (![key isKindOfClass:[NSString class]]) continue;
            d->setProperty(juce::String::fromUTF8([(NSString *)key UTF8String]), ObjCToJuceVar(dict[key]));
        }
        return juce::var(d);
    }
    return juce::var();
}

static NSString *JuceVarToSafeJson(const juce::var &v) {
    juce::String s = juce::JSON::toString(v, true);
    NSString *ns = [NSString stringWithUTF8String:s.toRawUTF8()] ?: @"{}";
    ns = [ns stringByReplacingOccurrencesOfString:@"\u2028" withString:@"\\u2028"];
    ns = [ns stringByReplacingOccurrencesOfString:@"\u2029" withString:@"\\u2029"];
    return ns;
}

// ============================================================================
// tekno-audio:// Custom URL Scheme Handler
// ============================================================================
@interface TeknoAudioSchemeHandler : NSObject <WKURLSchemeHandler>
@property (nonatomic, assign) tekno::TeknoEngineHost *engineHost;
@end

@implementation TeknoAudioSchemeHandler

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
    NSURL *url = urlSchemeTask.request.URL;
    if (!url || !self.engineHost) {
        [urlSchemeTask didFailWithError:[NSError errorWithDomain:@"com.tekno.audio" code:404 userInfo:nil]];
        return;
    }

    // Expected: tekno-audio://blob/<blobId>
    NSString *host = url.host ?: @"";
    NSString *path = url.path ?: @"";
    if ([path hasPrefix:@"/"]) path = [path substringFromIndex:1];

    if (![host isEqualToString:@"blob"] || path.length == 0) {
        NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                              statusCode:404
                                                             HTTPVersion:@"HTTP/1.1"
                                                            headerFields:@{
                                                                @"Access-Control-Allow-Origin": @"*",
                                                                @"Cache-Control": @"no-store"
                                                            }];
        [urlSchemeTask didReceiveResponse:resp];
        [urlSchemeTask didFinish];
        return;
    }

    std::vector<uint8_t> bytes;
    if (!self.engineHost->getBlob([path UTF8String], bytes)) {
        NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                              statusCode:404
                                                             HTTPVersion:@"HTTP/1.1"
                                                            headerFields:@{
                                                                @"Access-Control-Allow-Origin": @"*",
                                                                @"Cache-Control": @"no-store"
                                                            }];
        [urlSchemeTask didReceiveResponse:resp];
        [urlSchemeTask didFinish];
        return;
    }

    NSData *data = [NSData dataWithBytes:bytes.data() length:bytes.size()];
    NSDictionary *headers = @{
        @"Content-Type": @"audio/wav",
        @"Content-Length": [NSString stringWithFormat:@"%lu", (unsigned long)data.length],
        @"Access-Control-Allow-Origin": @"*",
        @"Cache-Control": @"no-store"
    };
    NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                          statusCode:200
                                                         HTTPVersion:@"HTTP/1.1"
                                                        headerFields:headers];
    [urlSchemeTask didReceiveResponse:resp];
    [urlSchemeTask didReceiveData:data];
    [urlSchemeTask didFinish];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
}

@end

// ============================================================================
// Touch Bar Models & Helpers (100% preserved from TEknoTouchBar.m)
// ============================================================================
@interface SoundInfo : NSObject
@property (nonatomic, copy) NSString *soundId;
@property (nonatomic, copy) NSString *label;
@property (nonatomic, copy) NSString *group;
@property (nonatomic, assign) BOOL mute;
@property (nonatomic, assign) double vol;
@end

@implementation SoundInfo
@end

static NSColor *GroupColor(NSString *group) {
    if ([group isEqualToString:@"kick"]) {
        return [NSColor colorWithCalibratedRed:1.0 green:0.37 blue:0.23 alpha:1.0];
    }
    if ([group isEqualToString:@"perc"]) {
        return [NSColor colorWithCalibratedRed:0.96 green:0.72 blue:0.25 alpha:1.0];
    }
    if ([group isEqualToString:@"hat"]) {
        return [NSColor colorWithCalibratedRed:0.31 green:0.66 blue:1.0 alpha:1.0];
    }
    if ([group isEqualToString:@"synth"]) {
        return [NSColor colorWithCalibratedRed:0.24 green:0.78 blue:0.91 alpha:1.0];
    }
    if ([group isEqualToString:@"vocal"]) {
        return [NSColor colorWithCalibratedRed:0.76 green:0.47 blue:1.0 alpha:1.0];
    }
    return [NSColor colorWithCalibratedRed:0.24 green:0.88 blue:0.61 alpha:1.0];
}

static void AttachTouchBarRecursively(NSView *view, NSTouchBar *bar) {
    if (!view) return;
    view.touchBar = bar;
    for (NSView *sub in view.subviews) {
        AttachTouchBarRecursively(sub, bar);
    }
}

@interface SequencerWebView : WKWebView
@property (nonatomic, copy) NSTouchBar * (^touchBarProvider)(void);
@end

@implementation SequencerWebView
- (NSTouchBar *)makeTouchBar {
    return self.touchBarProvider ? self.touchBarProvider() : nil;
}
@end

@interface MainWindow : NSWindow
@property (nonatomic, copy) NSTouchBar * (^touchBarProvider)(void);
@end

@implementation MainWindow
- (NSTouchBar *)makeTouchBar {
    return self.touchBarProvider ? self.touchBarProvider() : nil;
}
@end

static NSString *const kTBPlay = @"com.tekno.tb.play";
static NSString *const kTBScrubber = @"com.tekno.tb.scrubber";
static NSString *const kTBMute = @"com.tekno.tb.mute";
static NSString *const kTBVolume = @"com.tekno.tb.volume";
static NSString *const kTBFilter = @"com.tekno.tb.filter";

@interface AppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, NSTouchBarDelegate, NSScrubberDataSource, NSScrubberDelegate, NSScrubberFlowLayoutDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKDownloadDelegate>
{
    std::unique_ptr<juce::ScopedJuceInitialiser_GUI> _juceInit;
    std::unique_ptr<tekno::TeknoEngineHost> _engineHost;
    dispatch_queue_t _rpcQueue;
}
@property (nonatomic, strong) MainWindow *window;
@property (nonatomic, strong) SequencerWebView *webView;
@property (nonatomic, strong) TeknoAudioSchemeHandler *audioSchemeHandler;
@property (nonatomic, strong) NSTimer *eventTimer;
@property (nonatomic, strong) NSTouchBar *customTouchBar;
@property (nonatomic, strong) NSButton *playBtn;
@property (nonatomic, strong) NSScrubber *scrubber;
@property (nonatomic, strong) NSButton *muteBtn;
@property (nonatomic, strong) NSSlider *volSlider;
@property (nonatomic, strong) NSSlider *filterSlider;
@property (nonatomic, strong) NSMutableArray<SoundInfo *> *sounds;
@property (nonatomic, copy) NSString *selectedSoundId;
@property (nonatomic, assign) BOOL isPlaying;
@property (nonatomic, assign) double filterValue;
@property (nonatomic, assign) BOOL smokeWebView;
@property (nonatomic, assign) BOOL smokeStarted;
@end

@implementation AppDelegate

- (void)setupMainMenu {
    NSMenu *mainMenu = [[NSMenu alloc] init];
    NSMenuItem *appMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:appMenuItem];

    NSMenu *appMenu = [[NSMenu alloc] init];
    [appMenu addItemWithTitle:@"Reload" action:@selector(onReloadApp) keyEquivalent:@"r"];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"Close Window" action:@selector(performClose:) keyEquivalent:@"w"];
    [appMenu addItemWithTitle:@"Quit TEkno Sequencer" action:@selector(terminate:) keyEquivalent:@"q"];
    appMenuItem.submenu = appMenu;

    NSMenuItem *fileMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:fileMenuItem];
    NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:@"File"];
    [fileMenu addItemWithTitle:@"New Project" action:@selector(onNewProject) keyEquivalent:@"n"];
    [fileMenu addItemWithTitle:@"Open Project…" action:@selector(onOpenProject) keyEquivalent:@"o"];
    [fileMenu addItem:[NSMenuItem separatorItem]];
    [fileMenu addItemWithTitle:@"Save Project" action:@selector(onSaveProject) keyEquivalent:@"s"];
    NSMenuItem *saveAsItem = [fileMenu addItemWithTitle:@"Save Project As…" action:@selector(onSaveProjectAs) keyEquivalent:@"S"];
    saveAsItem.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    NSMenuItem *collectItem = [fileMenu addItemWithTitle:@"Collect All and Save…" action:@selector(onCollectAndSave) keyEquivalent:@"s"];
    collectItem.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    fileMenuItem.submenu = fileMenu;

    NSMenuItem *editMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:editMenuItem];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [editMenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    editMenuItem.submenu = editMenu;

    [NSApplication sharedApplication].mainMenu = mainMenu;
}

- (void)onReloadApp {
    [self.webView reload];
}

- (void)onNewProject {
    [self evalJS:@"window.__teknoProject && window.__teknoProject.newProject();"];
}

- (void)onOpenProject {
    [self evalJS:@"window.__teknoProject && window.__teknoProject.openProject();"];
}

- (void)onSaveProject {
    [self evalJS:@"window.__teknoProject && window.__teknoProject.save();"];
}

- (void)onSaveProjectAs {
    [self evalJS:@"window.__teknoProject && window.__teknoProject.saveAs();"];
}

- (void)onCollectAndSave {
    [self evalJS:@"window.__teknoProject && window.__teknoProject.collectAllAndSave();"];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApplication sharedApplication].automaticCustomizeTouchBarMenuItemEnabled = NO;
    [self setupMainMenu];

    _juceInit = std::make_unique<juce::ScopedJuceInitialiser_GUI>();
    _engineHost = std::make_unique<tekno::TeknoEngineHost>(false);
    _rpcQueue = dispatch_queue_create("com.tekno.engine.rpc", DISPATCH_QUEUE_SERIAL);

    self.sounds = [NSMutableArray array];
    self.selectedSoundId = @"";

    NSArray<NSString *> *args = [NSProcessInfo processInfo].arguments;
    self.smokeWebView = [args containsObject:@"--smoke-webview"];

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];

    self.audioSchemeHandler = [[TeknoAudioSchemeHandler alloc] init];
    self.audioSchemeHandler.engineHost = _engineHost.get();
    [config setURLSchemeHandler:self.audioSchemeHandler forURLScheme:@"tekno-audio"];

    [config.userContentController addScriptMessageHandler:self name:@"teknoTouchBar"];
    [config.userContentController addScriptMessageHandler:self name:@"teknoProject"];
    [config.userContentController addScriptMessageHandler:self name:@"teknoEngine"];
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    [config.preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"];

    if (self.smokeWebView) {
        NSString *errTrap =
            @"window.__smokeErrors = [];"
            @"window.addEventListener('error', (e) => window.__smokeErrors.push('error: ' + (e.message || String(e))));"
            @"window.addEventListener('unhandledrejection', (e) => window.__smokeErrors.push('rejection: ' + (e.reason && e.reason.message || String(e.reason))));";
        WKUserScript *script = [[WKUserScript alloc] initWithSource:errTrap
                                                      injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                   forMainFrameOnly:YES];
        [config.userContentController addUserScript:script];
    }

    self.window = [[MainWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1360, 880)
                                                styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable)
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    self.window.title = @"TEkno Sequencer";
    self.window.delegate = self;
    [self.window center];

    self.webView = [[SequencerWebView alloc] initWithFrame:self.window.contentView.bounds configuration:config];
    self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    self.webView.navigationDelegate = self;

    __weak typeof(self) weakSelf = self;
    NSTouchBar * (^provider)(void) = ^NSTouchBar * {
        return [weakSelf makeAppTouchBar];
    };
    self.webView.touchBarProvider = provider;
    self.window.touchBarProvider = provider;

    NSTouchBar *bar = [self makeAppTouchBar];
    self.window.touchBar = bar;
    AttachTouchBarRecursively(self.webView, bar);

    self.window.contentView = self.webView;
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:self.webView];
    [[NSApplication sharedApplication] activateIgnoringOtherApps:YES];

    // 60 Hz event pump from Tracktion Engine host -> JS
    self.eventTimer = [NSTimer scheduledTimerWithTimeInterval:(1.0 / 60.0)
                                                       target:self
                                                     selector:@selector(pollEngineEvents)
                                                     userInfo:nil
                                                      repeats:YES];

    if (self.smokeWebView) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            fprintf(stderr, "WEBVIEW_E2E_FAIL: timeout\n");
            fflush(stderr);
            exit(1);
        });
    }

    NSUInteger urlFlagIdx = [args indexOfObject:@"--url"];
    if (urlFlagIdx != NSNotFound && urlFlagIdx + 1 < args.count) {
        NSURL *url = [NSURL URLWithString:args[urlFlagIdx + 1]];
        if (url) {
            [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
            return;
        }
    }

    NSString *htmlPath = @"/Users/johannesweisstanner/Documents/tekno/apps/sequencer/index.html";
    NSURL *fileUrl = [NSURL fileURLWithPath:htmlPath];
    NSURL *readRoot = [NSURL fileURLWithPath:@"/Users/johannesweisstanner/Documents/tekno"];
    [self.webView loadFileURL:fileUrl allowingReadAccessToURL:readRoot];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    [self.eventTimer invalidate];
    self.eventTimer = nil;
    if (self.audioSchemeHandler) self.audioSchemeHandler.engineHost = nullptr;
    _engineHost.reset();
    _juceInit.reset();
}

- (void)pollEngineEvents {
    if (!_engineHost) return;
    auto events = _engineHost->drainEvents();
    for (const auto &evt : events) {
        NSString *json = JuceVarToSafeJson(evt);
        NSString *js = [NSString stringWithFormat:@"window.__teknoEngineNativeEvent && window.__teknoEngineNativeEvent(%@);", json];
        [self evalJS:js];
    }
}

- (void)windowDidBecomeKey:(NSNotification *)notification {
    NSTouchBar *bar = [self makeAppTouchBar];
    self.window.touchBar = bar;
    AttachTouchBarRecursively(self.webView, bar);
    [self refreshTouchBarUI];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return YES;
}

- (NSTouchBar *)makeAppTouchBar {
    if (self.customTouchBar) return self.customTouchBar;
    NSTouchBar *bar = [[NSTouchBar alloc] init];
    bar.delegate = self;
    bar.defaultItemIdentifiers = @[kTBPlay, kTBScrubber, kTBMute, kTBVolume, kTBFilter];
    self.customTouchBar = bar;
    return bar;
}

- (nullable NSTouchBarItem *)touchBar:(NSTouchBar *)touchBar makeItemForIdentifier:(NSTouchBarItemIdentifier)identifier {
    if ([identifier isEqualToString:kTBPlay]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSButton *btn = [NSButton buttonWithTitle:@"▶" target:self action:@selector(onPlayTapped)];
        btn.bezelColor = [NSColor colorWithCalibratedRed:0.22 green:0.25 blue:0.29 alpha:1.0];
        [btn.widthAnchor constraintEqualToConstant:36].active = YES;
        self.playBtn = btn;
        item.view = btn;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    if ([identifier isEqualToString:kTBScrubber]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSScrubber *scrub = [[NSScrubber alloc] init];
        scrub.scrubberLayout = [[NSScrubberFlowLayout alloc] init];
        scrub.mode = NSScrubberModeFree;
        scrub.selectionOverlayStyle = [NSScrubberSelectionStyle outlineOverlayStyle];
        scrub.showsAdditionalContentIndicators = YES;
        scrub.dataSource = self;
        scrub.delegate = self;
        [scrub registerClass:[NSScrubberTextItemView class] forItemIdentifier:@"SoundCell"];
        scrub.translatesAutoresizingMaskIntoConstraints = NO;
        [scrub.heightAnchor constraintEqualToConstant:30].active = YES;
        [scrub.widthAnchor constraintGreaterThanOrEqualToConstant:180].active = YES;
        [scrub.widthAnchor constraintLessThanOrEqualToConstant:250].active = YES;
        self.scrubber = scrub;
        item.view = scrub;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    if ([identifier isEqualToString:kTBMute]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSButton *btn = [NSButton buttonWithTitle:@"M" target:self action:@selector(onMuteTapped)];
        [btn.widthAnchor constraintEqualToConstant:38].active = YES;
        self.muteBtn = btn;
        item.view = btn;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    if ([identifier isEqualToString:kTBVolume]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSTextField *lbl = [NSTextField labelWithString:@"VOL"];
        lbl.font = [NSFont monospacedSystemFontOfSize:11 weight:NSFontWeightSemibold];
        lbl.textColor = [NSColor colorWithWhite:0.75 alpha:1.0];
        NSSlider *slider = [NSSlider sliderWithValue:1.0 minValue:0.0 maxValue:1.2 target:self action:@selector(onVolumeChanged:)];
        slider.continuous = YES;
        slider.translatesAutoresizingMaskIntoConstraints = NO;
        [slider.widthAnchor constraintGreaterThanOrEqualToConstant:220].active = YES;
        NSStackView *stack = [NSStackView stackViewWithViews:@[lbl, slider]];
        stack.orientation = NSUserInterfaceLayoutOrientationHorizontal;
        stack.spacing = 6.0;
        self.volSlider = slider;
        item.view = stack;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    if ([identifier isEqualToString:kTBFilter]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSTextField *lbl = [NSTextField labelWithString:@"FLT"];
        lbl.font = [NSFont monospacedSystemFontOfSize:11 weight:NSFontWeightSemibold];
        lbl.textColor = [NSColor colorWithCalibratedRed:1.0 green:0.42 blue:0.17 alpha:1.0];
        NSSlider *slider = [NSSlider sliderWithValue:96.0 minValue:0.0 maxValue:100.0 target:self action:@selector(onFilterChanged:)];
        slider.continuous = YES;
        slider.translatesAutoresizingMaskIntoConstraints = NO;
        [slider.widthAnchor constraintGreaterThanOrEqualToConstant:220].active = YES;
        NSStackView *stack = [NSStackView stackViewWithViews:@[lbl, slider]];
        stack.orientation = NSUserInterfaceLayoutOrientationHorizontal;
        stack.spacing = 6.0;
        self.filterSlider = slider;
        item.view = stack;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    return nil;
}

- (SoundInfo *)selectedSound {
    for (SoundInfo *s in self.sounds) {
        if ([s.soundId isEqualToString:self.selectedSoundId]) return s;
    }
    return self.sounds.firstObject;
}

- (void)refreshTouchBarUI {
    SoundInfo *selected = [self selectedSound];
    NSInteger selIdx = selected ? (NSInteger)[self.sounds indexOfObject:selected] : -1;

    if (self.playBtn) {
        self.playBtn.title = self.isPlaying ? @"■" : @"▶";
        self.playBtn.bezelColor = self.isPlaying
            ? [NSColor colorWithCalibratedRed:0.16 green:0.64 blue:0.43 alpha:1.0]
            : [NSColor colorWithCalibratedRed:0.22 green:0.25 blue:0.29 alpha:1.0];
    }

    if (self.muteBtn) {
        self.muteBtn.enabled = (selected != nil);
        self.muteBtn.title = (selected && selected.mute) ? @"MUTE" : @"M";
        self.muteBtn.bezelColor = (selected && selected.mute)
            ? [NSColor colorWithCalibratedRed:0.78 green:0.22 blue:0.20 alpha:1.0]
            : [NSColor colorWithCalibratedRed:0.22 green:0.25 blue:0.29 alpha:1.0];
    }

    if (self.volSlider) {
        self.volSlider.enabled = (selected != nil);
        if (selected) self.volSlider.doubleValue = selected.vol;
    }

    if (self.filterSlider) {
        self.filterSlider.doubleValue = self.filterValue;
    }

    if (self.scrubber) {
        [self.scrubber reloadData];
        if (selIdx >= 0) self.scrubber.selectedIndex = selIdx;
    }
}

- (void)evalJS:(NSString *)js {
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)onPlayTapped {
    [self evalJS:@"window.__teknoTouchBar && window.__teknoTouchBar.togglePlay();"];
}

- (void)onMuteTapped {
    SoundInfo *sel = [self selectedSound];
    if (!sel) return;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:@[sel.soundId] options:0 error:nil];
    if (jsonData) {
        NSString *json = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
        [self evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.toggleSoundMute(%@[0]);", json]];
    }
}

- (void)onVolumeChanged:(NSSlider *)sender {
    SoundInfo *sel = [self selectedSound];
    if (!sel) return;
    sel.vol = sender.doubleValue;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:@[sel.soundId] options:0 error:nil];
    if (jsonData) {
        NSString *json = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
        [self evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.setSoundVol(%@[0], %.4f);", json, sel.vol]];
    }
}

- (void)onFilterChanged:(NSSlider *)sender {
    self.filterValue = sender.doubleValue;
    [self evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.setFilter(%.2f);", self.filterValue]];
}

#pragma mark - NSScrubber

- (NSInteger)numberOfItemsForScrubber:(NSScrubber *)scrubber {
    return (NSInteger)self.sounds.count;
}

- (__kindof NSScrubberItemView *)scrubber:(NSScrubber *)scrubber viewForItemAtIndex:(NSInteger)index {
    NSScrubberTextItemView *view = [scrubber makeItemWithIdentifier:@"SoundCell" owner:nil];
    SoundInfo *s = self.sounds[index];
    NSInteger pct = (NSInteger)llround(s.vol * 100.0);
    view.title = s.mute
        ? [NSString stringWithFormat:@"%@ · M", s.label]
        : [NSString stringWithFormat:@"%@ %ld%%", s.label, (long)pct];
    view.textField.textColor = s.mute
        ? [NSColor colorWithWhite:0.5 alpha:1.0]
        : GroupColor(s.group);
    return view;
}

- (NSSize)scrubber:(NSScrubber *)scrubber layout:(NSScrubberFlowLayout *)layout sizeForItemAtIndex:(NSInteger)itemIndex {
    SoundInfo *s = self.sounds[itemIndex];
    NSInteger pct = (NSInteger)llround(s.vol * 100.0);
    NSString *title = s.mute
        ? [NSString stringWithFormat:@"%@ · M", s.label]
        : [NSString stringWithFormat:@"%@ %ld%%", s.label, (long)pct];
    CGFloat w = MAX(80.0, MIN(185.0, title.length * 7.2 + 22.0));
    return NSMakeSize(w, 30.0);
}

- (void)scrubber:(NSScrubber *)scrubber didSelectItemAtIndex:(NSInteger)selectedIndex {
    if (selectedIndex < 0 || selectedIndex >= (NSInteger)self.sounds.count) return;
    NSString *sid = self.sounds[selectedIndex].soundId;
    self.selectedSoundId = sid;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:@[sid] options:0 error:nil];
    if (jsonData) {
        NSString *json = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
        [self evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.selectSound(%@[0]);", json]];
    }
    [self refreshTouchBarUI];
}

#pragma mark - Tracktion Engine RPC Bridge

- (void)handleEngineMessage:(NSDictionary *)body {
    NSString *reqId = [body[@"reqId"] isKindOfClass:[NSString class]] ? body[@"reqId"] : nil;
    NSString *cmd = [body[@"cmd"] isKindOfClass:[NSString class]] ? body[@"cmd"] : nil;
    if (!cmd || !_engineHost) return;

    juce::String jCmd = juce::String::fromUTF8([cmd UTF8String]);
    juce::var jPayload = ObjCToJuceVar(body[@"payload"]);

    __weak typeof(self) weakSelf = self;
    dispatch_async(_rpcQueue, ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || !strongSelf->_engineHost) return;

        juce::var result = strongSelf->_engineHost->handleCommand(jCmd, jPayload);
        if (!reqId) return;

        NSString *resJson = JuceVarToSafeJson(result);
        NSData *idData = [NSJSONSerialization dataWithJSONObject:@[reqId] options:0 error:nil];
        NSString *idJson = idData ? [[NSString alloc] initWithData:idData encoding:NSUTF8StringEncoding] : @"[\"\"]";
        NSString *js = [NSString stringWithFormat:@"window.__teknoEngineNativeReply && window.__teknoEngineNativeReply(%@[0], %@);", idJson, resJson];
        dispatch_async(dispatch_get_main_queue(), ^{
            [strongSelf evalJS:js];
        });
    });
}

#pragma mark - Project File Bridge

- (NSURL *)defaultProjectsDirURL {
    NSURL *dir = [NSURL fileURLWithPath:@"/Users/johannesweisstanner/Documents/tekno/projects" isDirectory:YES];
    [[NSFileManager defaultManager] createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:nil error:nil];
    return dir;
}

- (BOOL)isSafeRelativePath:(NSString *)rel {
    if (![rel isKindOfClass:[NSString class]] || rel.length == 0) return NO;
    if ([rel hasPrefix:@"/"] || [rel hasPrefix:@"\\"]) return NO;
    NSArray<NSString *> *parts = [rel componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/\\"]];
    for (NSString *p in parts) {
        if ([p isEqualToString:@".."]) return NO;
    }
    return YES;
}

- (void)replyToProjectRequest:(NSString *)reqId payload:(NSDictionary *)payload {
    if (![reqId isKindOfClass:[NSString class]]) return;
    NSData *idData = [NSJSONSerialization dataWithJSONObject:@[reqId] options:0 error:nil];
    NSData *bodyData = [NSJSONSerialization dataWithJSONObject:payload ?: @{} options:0 error:nil];
    if (!idData || !bodyData) return;
    NSString *idJson = [[NSString alloc] initWithData:idData encoding:NSUTF8StringEncoding];
    NSString *bodyJson = [[NSString alloc] initWithData:bodyData encoding:NSUTF8StringEncoding];
    bodyJson = [bodyJson stringByReplacingOccurrencesOfString:@"\u2028" withString:@"\\u2028"];
    bodyJson = [bodyJson stringByReplacingOccurrencesOfString:@"\u2029" withString:@"\\u2029"];
    NSString *js = [NSString stringWithFormat:@"window.__teknoProjectNativeReply && window.__teknoProjectNativeReply(%@[0], %@);", idJson, bodyJson];
    [self evalJS:js];
}

- (void)handleProjectMessage:(NSDictionary *)body {
    NSString *reqId = body[@"reqId"];
    NSString *action = body[@"action"];
    if (![action isKindOfClass:[NSString class]]) return;

    dispatch_async(dispatch_get_main_queue(), ^{
        if ([action isEqualToString:@"setTitle"]) {
            NSString *title = body[@"title"];
            if ([title isKindOfClass:[NSString class]] && title.length > 0) {
                self.window.title = title;
            }
            [self replyToProjectRequest:reqId payload:@{@"ok": @YES}];
            return;
        }

        NSFileManager *fm = [NSFileManager defaultManager];

        if ([action isEqualToString:@"saveFile"]) {
            NSString *json = [body[@"json"] isKindOfClass:[NSString class]] ? body[@"json"] : @"{}";
            NSString *name = [body[@"name"] isKindOfClass:[NSString class]] ? body[@"name"] : @"Untitled";
            NSString *existingPath = [body[@"path"] isKindOfClass:[NSString class]] ? body[@"path"] : @"";
            NSURL *targetURL = nil;

            if (existingPath.length > 0) {
                targetURL = [NSURL fileURLWithPath:existingPath];
            } else {
                NSSavePanel *panel = [NSSavePanel savePanel];
                panel.title = @"Save TEkno Project";
                panel.directoryURL = [self defaultProjectsDirURL];
                panel.canCreateDirectories = YES;
                NSString *suggested = [name.pathExtension.lowercaseString isEqualToString:@"tekno"] ? name : [name stringByAppendingString:@".tekno"];
                panel.nameFieldStringValue = suggested;
                NSModalResponse resp = [panel runModal];
                if (resp != NSModalResponseOK || !panel.URL) {
                    [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"cancelled": @YES}];
                    return;
                }
                targetURL = panel.URL;
                if (targetURL.pathExtension.length == 0) {
                    targetURL = [targetURL URLByAppendingPathExtension:@"tekno"];
                }
            }

            NSError *err = nil;
            BOOL ok = [json writeToURL:targetURL atomically:YES encoding:NSUTF8StringEncoding error:&err];
            if (!ok) {
                [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"error": err.localizedDescription ?: @"Failed to write file"}];
                return;
            }
            NSString *savedName = targetURL.URLByDeletingPathExtension.lastPathComponent ?: name;
            [self replyToProjectRequest:reqId payload:@{@"ok": @YES, @"path": targetURL.path, @"name": savedName}];
            return;
        }

        if ([action isEqualToString:@"collectAndSave"]) {
            NSString *json = [body[@"json"] isKindOfClass:[NSString class]] ? body[@"json"] : @"{}";
            NSString *name = [body[@"name"] isKindOfClass:[NSString class]] ? body[@"name"] : @"Untitled";
            NSString *slug = [body[@"slug"] isKindOfClass:[NSString class]] ? body[@"slug"] : @"untitled";
            NSString *existingDir = [body[@"dirPath"] isKindOfClass:[NSString class]] ? body[@"dirPath"] : @"";
            NSString *existingFile = [body[@"filePath"] isKindOfClass:[NSString class]] ? body[@"filePath"] : @"";
            NSArray *files = [body[@"files"] isKindOfClass:[NSArray class]] ? body[@"files"] : @[];

            NSURL *dirURL = nil;
            if (existingDir.length > 0) {
                dirURL = [NSURL fileURLWithPath:existingDir isDirectory:YES];
            } else {
                NSSavePanel *panel = [NSSavePanel savePanel];
                panel.title = @"Collect All and Save";
                panel.prompt = @"Collect & Save";
                panel.message = @"Creates a self-contained project folder with all Samples & Synth Loops copied inside.";
                panel.directoryURL = [self defaultProjectsDirURL];
                panel.canCreateDirectories = YES;
                panel.nameFieldStringValue = [name hasSuffix:@" Project"] ? name : [name stringByAppendingString:@" Project"];
                NSModalResponse resp = [panel runModal];
                if (resp != NSModalResponseOK || !panel.URL) {
                    [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"cancelled": @YES}];
                    return;
                }
                dirURL = panel.URL;
            }

            NSError *err = nil;
            if (![fm createDirectoryAtURL:dirURL withIntermediateDirectories:YES attributes:nil error:&err]) {
                [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"error": err.localizedDescription ?: @"Could not create project folder"}];
                return;
            }
            [fm createDirectoryAtURL:[dirURL URLByAppendingPathComponent:@"Samples" isDirectory:YES] withIntermediateDirectories:YES attributes:nil error:nil];
            [fm createDirectoryAtURL:[dirURL URLByAppendingPathComponent:@"SynthLoops" isDirectory:YES] withIntermediateDirectories:YES attributes:nil error:nil];

            NSURL *projectFileURL = (existingFile.length > 0)
                ? [NSURL fileURLWithPath:existingFile]
                : [dirURL URLByAppendingPathComponent:[NSString stringWithFormat:@"%@.tekno", slug]];

            if (![json writeToURL:projectFileURL atomically:YES encoding:NSUTF8StringEncoding error:&err]) {
                [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"error": err.localizedDescription ?: @"Could not write .tekno file"}];
                return;
            }

            NSInteger written = 0;
            for (id entry in files) {
                if (![entry isKindOfClass:[NSDictionary class]]) continue;
                NSString *relPath = entry[@"relPath"];
                NSString *b64 = entry[@"b64"];
                if (![self isSafeRelativePath:relPath] || ![b64 isKindOfClass:[NSString class]]) continue;
                NSData *data = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
                if (!data) continue;
                NSURL *dest = [dirURL URLByAppendingPathComponent:relPath];
                [fm createDirectoryAtURL:[dest URLByDeletingLastPathComponent] withIntermediateDirectories:YES attributes:nil error:nil];
                if ([data writeToURL:dest atomically:YES]) {
                    written += 1;
                }
            }

            NSString *folderBase = dirURL.lastPathComponent;
            if ([folderBase hasSuffix:@" Project"]) {
                folderBase = [folderBase substringToIndex:folderBase.length - 8];
            }
            [self replyToProjectRequest:reqId payload:@{
                @"ok": @YES,
                @"dirPath": dirURL.path,
                @"filePath": projectFileURL.path,
                @"name": folderBase.length > 0 ? folderBase : name,
                @"fileCount": @(written),
            }];
            return;
        }

        if ([action isEqualToString:@"openProject"]) {
            NSOpenPanel *panel = [NSOpenPanel openPanel];
            panel.title = @"Open TEkno Project";
            panel.message = @"Choose a .tekno file or a collected project folder.";
            panel.directoryURL = [self defaultProjectsDirURL];
            panel.canChooseFiles = YES;
            panel.canChooseDirectories = YES;
            panel.allowsMultipleSelection = NO;
            NSModalResponse resp = [panel runModal];
            if (resp != NSModalResponseOK || !panel.URL) {
                [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"cancelled": @YES}];
                return;
            }

            NSURL *selectedURL = panel.URL;
            BOOL isDir = NO;
            [fm fileExistsAtPath:selectedURL.path isDirectory:&isDir];

            NSURL *dirURL = isDir ? selectedURL : [selectedURL URLByDeletingLastPathComponent];
            NSURL *fileURL = nil;
            if (isDir) {
                NSArray<NSURL *> *items = [fm contentsOfDirectoryAtURL:selectedURL includingPropertiesForKeys:nil options:NSDirectoryEnumerationSkipsHiddenFiles error:nil];
                for (NSURL *u in items) {
                    NSString *ext = u.pathExtension.lowercaseString;
                    if ([ext isEqualToString:@"tekno"] || [u.lastPathComponent.lowercaseString hasSuffix:@".tekno.json"]) {
                        fileURL = u;
                        break;
                    }
                }
                if (!fileURL) {
                    [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"error": @"No .tekno project file found inside that folder"}];
                    return;
                }
            } else {
                fileURL = selectedURL;
            }

            NSError *err = nil;
            NSString *projectJson = [NSString stringWithContentsOfURL:fileURL encoding:NSUTF8StringEncoding error:&err];
            if (!projectJson) {
                [self replyToProjectRequest:reqId payload:@{@"ok": @NO, @"error": err.localizedDescription ?: @"Could not read project file"}];
                return;
            }

            NSMutableDictionary *filesOut = [NSMutableDictionary dictionary];
            NSData *jsonData = [projectJson dataUsingEncoding:NSUTF8StringEncoding];
            NSDictionary *parsed = jsonData ? [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil] : nil;
            if ([parsed isKindOfClass:[NSDictionary class]]) {
                NSArray *keys = @[@"samples", @"synthLoops"];
                for (NSString *k in keys) {
                    NSArray *arr = parsed[k];
                    if (![arr isKindOfClass:[NSArray class]]) continue;
                    for (id entry in arr) {
                        if (![entry isKindOfClass:[NSDictionary class]]) continue;
                        NSString *rel = entry[@"file"];
                        if (![self isSafeRelativePath:rel]) continue;
                        NSURL *assetURL = [dirURL URLByAppendingPathComponent:rel];
                        NSData *assetData = [NSData dataWithContentsOfURL:assetURL];
                        if (assetData) {
                            filesOut[rel] = [assetData base64EncodedStringWithOptions:0];
                        }
                    }
                }
            }

            BOOL collectedKind = isDir || filesOut.count > 0;
            [self replyToProjectRequest:reqId payload:@{
                @"ok": @YES,
                @"kind": collectedKind ? @"collected" : @"standard",
                @"dirPath": dirURL.path,
                @"filePath": fileURL.path,
                @"projectJson": projectJson,
                @"files": filesOut,
            }];
            return;
        }
    });
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.body isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *body = (NSDictionary *)message.body;
    if ([message.name isEqualToString:@"teknoEngine"]) {
        [self handleEngineMessage:body];
        return;
    }
    if ([message.name isEqualToString:@"teknoProject"]) {
        [self handleProjectMessage:body];
        return;
    }
    NSString *type = body[@"type"];
    if (![type isKindOfClass:[NSString class]]) return;

    dispatch_async(dispatch_get_main_queue(), ^{
        if ([type isEqualToString:@"syncState"]) {
            self.isPlaying = [body[@"playing"] boolValue];
            NSNumber *fltNum = body[@"filter"];
            if ([fltNum isKindOfClass:[NSNumber class]]) {
                self.filterValue = fltNum.doubleValue;
            }
            self.selectedSoundId = [body[@"selectedSoundId"] isKindOfClass:[NSString class]] ? body[@"selectedSoundId"] : @"";

            NSArray *rawSounds = body[@"sounds"];
            if ([rawSounds isKindOfClass:[NSArray class]]) {
                [self.sounds removeAllObjects];
                for (id entry in rawSounds) {
                    if (![entry isKindOfClass:[NSDictionary class]]) continue;
                    NSString *sid = entry[@"id"];
                    NSString *lbl = entry[@"label"];
                    NSString *grp = entry[@"group"];
                    if (sid && lbl && grp) {
                        SoundInfo *si = [[SoundInfo alloc] init];
                        si.soundId = sid;
                        si.label = lbl;
                        si.group = grp;
                        si.mute = [entry[@"mute"] boolValue];
                        NSNumber *volNum = entry[@"vol"];
                        si.vol = [volNum isKindOfClass:[NSNumber class]] ? volNum.doubleValue : 1.0;
                        [self.sounds addObject:si];
                    }
                }
            }

            [self refreshTouchBarUI];
        }
    });
}

#pragma mark - WKNavigationDelegate & WKDownloadDelegate

- (void)runSmokeWebViewTest {
    NSString *js =
        @"const report = { errors: [] };"
        @"try {"
        @"  report.isNative = Boolean(window.__teknoEngine && window.__teknoEngine.isNative);"
        @"  if (!report.isNative) throw new Error('teknoEngine.isNative is false');"
        @"  await window.__tekno.ensureAudio();"
        @"  report.ensureAudioOk = true;"
        @"  const sInit = await window.__teknoEngine.invoke('surge.init', {});"
        @"  report.surgePatchCount = sInit.patchCount;"
        @"  report.surgeParamCount = Object.keys(sInit.params || {}).length;"
        @"  const sParam = await window.__teknoEngine.invoke('surge.setParam', { name: 'Filter 1 Cutoff', index: 0, value01: 0.72 });"
        @"  report.surgeSetParamOk = Boolean(sParam.ok);"
        @"  const sParamBad = await window.__teknoEngine.invoke('surge.setParam', { name: 'Filter 1 Cutoff', index: -1, value01: 0.48 });"
        @"  report.surgeSetParamByNameOk = Boolean(sParamBad.ok);"
        @"  const pat = await window.__teknoEngine.invoke('export.patternWav', { totalSteps: 64 });"
        @"  report.patternBlobUrl = pat.blobUrl;"
        @"  const patBlob = await window.__teknoEngine.fetchWavBlob(pat.blobUrl);"
        @"  report.fetchWavBlobBytes = patBlob.size;"
        @"  const patBuf = await window.__teknoEngine.fetchAudioBuffer(pat.blobUrl, 48000);"
        @"  report.fetchAudioBufferFrames = patBuf.length;"
        @"  report.fetchAudioBufferSR = patBuf.sampleRate;"
        @"  const grid = Array.from({ length: 13 }, () => new Array(32).fill(0));"
        @"  grid[0][0] = 2; grid[3][4] = 1; grid[7][8] = 2; grid[10][12] = 1;"
        @"  const simp = await window.__teknoEngine.invoke('synthSeq.renderLoop', { id: 'simple', length: 16, gate: 65, grid, bpm: 132 });"
        @"  const simpBuf = await window.__teknoEngine.fetchAudioBuffer(simp.blobUrl, 48000);"
        @"  report.simpleLoopFrames = simpBuf.length;"
        @"  const srg = await window.__teknoEngine.invoke('synthSeq.renderLoop', { id: 'surge', length: 16, gate: 65, grid, bpm: 132 });"
        @"  const srgBuf = await window.__teknoEngine.fetchAudioBuffer(srg.blobUrl, 48000);"
        @"  report.surgeLoopFrames = srgBuf.length;"
        @"  const devs = await window.__teknoEngine.invoke('recorder.listDevices', {});"
        @"  report.recorderDevices = (devs.devices || []).length;"
        @"  report.vocalLabOk = Boolean(window.__vocalLab && typeof window.__vocalLab.getState === 'function' && typeof window.__vocalLab.getTouchBarSound === 'function');"
        @"  window.__vocalLab.setMute(true); window.__vocalLab.setMute(false); window.__vocalLab.setVol(0.8);"
        @"  report.vocalLabMutateOk = true;"
        @"  report.runtimeErrors = window.__smokeErrors || [];"
        @"  report.ok = report.isNative && report.ensureAudioOk && report.surgePatchCount > 0 && report.surgeSetParamOk && report.surgeSetParamByNameOk && report.fetchWavBlobBytes > 44 && report.fetchAudioBufferFrames > 0 && report.simpleLoopFrames > 0 && report.surgeLoopFrames > 0 && report.vocalLabOk && report.vocalLabMutateOk && report.runtimeErrors.length === 0;"
        @"} catch (err) {"
        @"  report.ok = false;"
        @"  report.fatal = (err && err.stack) ? err.stack : String(err);"
        @"  report.runtimeErrors = window.__smokeErrors || [];"
        @"}"
        @"return JSON.stringify(report);";

    [self.webView callAsyncJavaScript:js
                            arguments:nil
                              inFrame:nil
                       inContentWorld:[WKContentWorld pageWorld]
                    completionHandler:^(id result, NSError *error) {
        if (error) {
            fprintf(stderr, "WEBVIEW_E2E_FAIL: %s\n", error.localizedDescription.UTF8String);
            fflush(stderr);
            exit(1);
        }
        NSString *json = [result isKindOfClass:[NSString class]] ? result : @"{}";
        printf("%s\n", json.UTF8String);
        NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
        NSDictionary *parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        BOOL ok = [parsed[@"ok"] boolValue];
        if (ok) {
            printf("WEBVIEW_E2E_OK\n");
            fflush(stdout);
            exit(0);
        } else {
            fprintf(stderr, "WEBVIEW_E2E_FAIL\n");
            fflush(stderr);
            exit(1);
        }
    }];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    AttachTouchBarRecursively(self.webView, [self makeAppTouchBar]);
    [self evalJS:@"window.__teknoTouchBar && window.__teknoTouchBar.requestSync();"];
    if (self.smokeWebView && !self.smokeStarted) {
        self.smokeStarted = YES;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [self runSmokeWebViewTest];
        });
    }
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction preferences:(WKWebpagePreferences *)preferences decisionHandler:(void (^)(WKNavigationActionPolicy, WKWebpagePreferences *))decisionHandler {
    if (navigationAction.shouldPerformDownload) {
        decisionHandler(WKNavigationActionPolicyDownload, preferences);
    } else {
        decisionHandler(WKNavigationActionPolicyAllow, preferences);
    }
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    if (navigationResponse.canShowMIMEType) {
        decisionHandler(WKNavigationResponsePolicyAllow);
    } else {
        decisionHandler(WKNavigationResponsePolicyDownload);
    }
}

- (void)webView:(WKWebView *)webView navigationAction:(WKNavigationAction *)navigationAction didBecomeDownload:(WKDownload *)download {
    download.delegate = self;
}

- (void)webView:(WKWebView *)webView navigationResponse:(WKNavigationResponse *)navigationResponse didBecomeDownload:(WKDownload *)download {
    download.delegate = self;
}

- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL * _Nullable))completionHandler {
    NSURL *downloadsDir = [[NSFileManager defaultManager] URLsForDirectory:NSDownloadsDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *dest = [downloadsDir URLByAppendingPathComponent:suggestedFilename];
    if ([[NSFileManager defaultManager] fileExistsAtPath:dest.path]) {
        NSString *base = dest.URLByDeletingPathExtension.lastPathComponent;
        NSString *ext = dest.pathExtension;
        NSInteger stamp = (NSInteger)[[NSDate date] timeIntervalSince1970];
        dest = [downloadsDir URLByAppendingPathComponent:[NSString stringWithFormat:@"%@_%ld.%@", base, (long)stamp, ext]];
    }
    completionHandler(dest);
}

@end

int main(int argc, const char *argv[]) {
    for (int i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--self-test") == 0) {
            @autoreleasepool {
                juce::ScopedJuceInitialiser_GUI juceInit;
                tekno::TeknoEngineHost host(true);
                return host.runSelfTest();
            }
        }
    }

    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        AppDelegate *delegate = [[AppDelegate alloc] init];
        app.delegate = delegate;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
