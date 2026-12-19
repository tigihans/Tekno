#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

@interface TrackInfo : NSObject
@property (nonatomic, copy) NSString *trackId;
@property (nonatomic, copy) NSString *label;
@property (nonatomic, copy) NSString *group;
@end

@implementation TrackInfo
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
    return [NSColor colorWithCalibratedRed:0.24 green:0.88 blue:0.61 alpha:1.0];
}

static void AttachTouchBarRecursively(NSView *view, NSTouchBar *bar) {
    if (!view) return;
    view.touchBar = bar;
    for (NSView *sub in view.subviews) {
        AttachTouchBarRecursively(sub, bar);
    }
}

@interface StepStripTouchView : NSView
@property (nonatomic, strong) NSMutableArray<NSNumber *> *steps;
@property (nonatomic, assign) NSInteger playheadCol;
@property (nonatomic, copy) NSString *group;
@property (nonatomic, copy) void (^onSetStep)(NSInteger col, NSInteger val);
- (void)updateSteps:(NSArray<NSNumber *> *)newSteps;
@end

@implementation StepStripTouchView {
    NSTouch *_activeTouch;
    NSInteger _paintVal;
    NSInteger _lastCol;
}

- (instancetype)initWithFrame:(NSRect)frameRect {
    self = [super initWithFrame:frameRect];
    if (self) {
        self.allowedTouchTypes = NSTouchTypeMaskDirect;
        self.wantsRestingTouches = NO;
        _steps = [NSMutableArray arrayWithCapacity:16];
        for (int i = 0; i < 16; i++) [_steps addObject:@0];
        _playheadCol = -1;
        _group = @"kick";
        _paintVal = 2;
        _lastCol = -1;
    }
    return self;
}

- (NSSize)intrinsicContentSize {
    return NSMakeSize(420, 30);
}

- (void)updateSteps:(NSArray<NSNumber *> *)newSteps {
    [_steps removeAllObjects];
    for (int i = 0; i < 16; i++) {
        if (i < (int)newSteps.count) [_steps addObject:newSteps[i]];
        else [_steps addObject:@0];
    }
    self.needsDisplay = YES;
}

- (void)setPlayheadCol:(NSInteger)playheadCol {
    if (_playheadCol != playheadCol) {
        _playheadCol = playheadCol;
        self.needsDisplay = YES;
    }
}

- (void)setGroup:(NSString *)group {
    _group = [group copy];
    self.needsDisplay = YES;
}

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];
    NSRect b = self.bounds;
    if (b.size.width <= 16) return;

    const NSInteger cols = 16;
    const CGFloat gap = 3.0;
    const CGFloat cellW = (b.size.width - gap * (cols - 1)) / (CGFloat)cols;
    NSColor *accent = GroupColor(self.group);

    for (NSInteger col = 0; col < cols; col++) {
        CGFloat x = col * (cellW + gap);
        NSRect rect = NSMakeRect(x, 2, cellW, b.size.height - 4);
        BOOL isBeatGroup = ((col / 4) % 2) == 1;

        NSBezierPath *bg = [NSBezierPath bezierPathWithRoundedRect:rect xRadius:3 yRadius:3];
        [[NSColor colorWithWhite:1.0 alpha:(isBeatGroup ? 0.16 : 0.08)] setFill];
        [bg fill];

        NSInteger val = col < (NSInteger)self.steps.count ? self.steps[col].integerValue : 0;
        if (val > 0) {
            CGFloat frac = (val == 1) ? 0.45 : ((val == 2) ? 0.78 : 1.0);
            CGFloat fillH = MAX(4.0, (rect.size.height - 2.0) * frac);
            NSRect fillRect = NSMakeRect(rect.origin.x + 1, rect.origin.y + 1, MAX(2.0, rect.size.width - 2.0), fillH);
            NSBezierPath *fillPath = [NSBezierPath bezierPathWithRoundedRect:fillRect xRadius:2 yRadius:2];
            [[accent colorWithAlphaComponent:(val == 1 ? 0.6 : 0.95)] setFill];
            [fillPath fill];

            if (val == 3) {
                [[NSColor colorWithWhite:1.0 alpha:0.9] setFill];
                NSRectFill(NSMakeRect(fillRect.origin.x, NSMaxY(fillRect) - 2, fillRect.size.width, 2));
            }
        }

        if (col == self.playheadCol) {
            [[NSColor whiteColor] setStroke];
            bg.lineWidth = 1.6;
            [bg stroke];
        } else if (col % 4 == 0) {
            [[NSColor colorWithWhite:1.0 alpha:0.25] setStroke];
            bg.lineWidth = 0.8;
            [bg stroke];
        }
    }
}

- (NSInteger)colForTouch:(NSTouch *)touch {
    NSPoint loc = [touch locationInView:self];
    CGFloat ratio = MAX(0.0, MIN(0.9999, loc.x / MAX(1.0, self.bounds.size.width)));
    return (NSInteger)(ratio * 16.0);
}

- (void)touchesBeganWithEvent:(NSEvent *)event {
    if (_activeTouch != nil) return;
    NSTouch *touch = [event touchesMatchingPhase:NSTouchPhaseBegan inView:self].anyObject;
    if (!touch) return;
    _activeTouch = touch;
    NSInteger col = [self colForTouch:touch];
    NSInteger cur = col < (NSInteger)self.steps.count ? self.steps[col].integerValue : 0;
    _paintVal = cur > 0 ? 0 : 2;
    _lastCol = col;
    self.steps[col] = @(_paintVal);
    self.needsDisplay = YES;
    if (self.onSetStep) self.onSetStep(col, _paintVal);
}

- (void)touchesMovedWithEvent:(NSEvent *)event {
    if (!_activeTouch) return;
    NSSet<NSTouch *> *touches = [event touchesMatchingPhase:NSTouchPhaseMoved inView:self];
    NSTouch *match = nil;
    for (NSTouch *t in touches) {
        if ([t.identity isEqual:_activeTouch.identity]) {
            match = t;
            break;
        }
    }
    if (!match) return;
    NSInteger col = [self colForTouch:match];
    if (col != _lastCol) {
        _lastCol = col;
        self.steps[col] = @(_paintVal);
        self.needsDisplay = YES;
        if (self.onSetStep) self.onSetStep(col, _paintVal);
    }
}

- (void)touchesEndedWithEvent:(NSEvent *)event {
    if (!_activeTouch) return;
    NSSet<NSTouch *> *touches = [event touchesMatchingPhase:NSTouchPhaseEnded inView:self];
    for (NSTouch *t in touches) {
        if ([t.identity isEqual:_activeTouch.identity]) {
            _activeTouch = nil;
            _lastCol = -1;
            break;
        }
    }
}

- (void)touchesCancelledWithEvent:(NSEvent *)event {
    _activeTouch = nil;
    _lastCol = -1;
}

@end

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
static NSString *const kTBPrev = @"com.tekno.tb.prev";
static NSString *const kTBPicker = @"com.tekno.tb.picker";
static NSString *const kTBNext = @"com.tekno.tb.next";
static NSString *const kTBSteps = @"com.tekno.tb.steps";
static NSString *const kTBScrubber = @"com.tekno.tb.scrubber";

@interface AppDelegate : NSObject <NSApplicationDelegate, NSWindowDelegate, NSTouchBarDelegate, NSScrubberDataSource, NSScrubberDelegate, NSScrubberFlowLayoutDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKDownloadDelegate>
@property (nonatomic, strong) MainWindow *window;
@property (nonatomic, strong) SequencerWebView *webView;
@property (nonatomic, strong) NSTouchBar *customTouchBar;
@property (nonatomic, strong) NSButton *playBtn;
@property (nonatomic, strong) NSPopoverTouchBarItem *pickerItem;
@property (nonatomic, strong) NSButton *pickerBtn;
@property (nonatomic, strong) NSScrubber *scrubber;
@property (nonatomic, strong) StepStripTouchView *stepStrip;
@property (nonatomic, strong) NSMutableArray<TrackInfo *> *tracks;
@property (nonatomic, copy) NSString *selectedTrackId;
@property (nonatomic, assign) BOOL isPlaying;
@property (nonatomic, strong) NSArray<NSNumber *> *currentSteps;
@property (nonatomic, copy) NSString *currentGroup;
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

    self.tracks = [NSMutableArray array];
    self.selectedTrackId = @"";
    self.currentGroup = @"kick";
    NSMutableArray *zeros = [NSMutableArray arrayWithCapacity:16];
    for (int i = 0; i < 16; i++) [zeros addObject:@0];
    self.currentSteps = zeros;

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    [config.userContentController addScriptMessageHandler:self name:@"teknoTouchBar"];
    [config.userContentController addScriptMessageHandler:self name:@"teknoProject"];
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    [config.preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"];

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

    NSArray<NSString *> *args = [NSProcessInfo processInfo].arguments;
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
    bar.defaultItemIdentifiers = @[kTBPlay, kTBPrev, kTBPicker, kTBNext, kTBSteps];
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
    if ([identifier isEqualToString:kTBPrev]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSButton *btn = [NSButton buttonWithTitle:@"◀" target:self action:@selector(onPrevTapped)];
        [btn.widthAnchor constraintEqualToConstant:26].active = YES;
        item.view = btn;
        return item;
    }
    if ([identifier isEqualToString:kTBPicker]) {
        NSPopoverTouchBarItem *pop = [[NSPopoverTouchBarItem alloc] initWithIdentifier:identifier];
        pop.showsCloseButton = YES;
        NSButton *btn = [NSButton buttonWithTitle:@"Sound" target:pop action:@selector(showPopover:)];
        [btn.widthAnchor constraintEqualToConstant:104].active = YES;
        self.pickerBtn = btn;
        pop.collapsedRepresentation = btn;

        NSTouchBar *popBar = [[NSTouchBar alloc] init];
        popBar.delegate = self;
        popBar.defaultItemIdentifiers = @[kTBScrubber];
        pop.popoverTouchBar = popBar;
        self.pickerItem = pop;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return pop;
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
        [scrub registerClass:[NSScrubberTextItemView class] forItemIdentifier:@"TrackCell"];
        self.scrubber = scrub;
        item.view = scrub;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    if ([identifier isEqualToString:kTBNext]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        NSButton *btn = [NSButton buttonWithTitle:@"▶" target:self action:@selector(onNextTapped)];
        [btn.widthAnchor constraintEqualToConstant:26].active = YES;
        item.view = btn;
        return item;
    }
    if ([identifier isEqualToString:kTBSteps]) {
        NSCustomTouchBarItem *item = [[NSCustomTouchBarItem alloc] initWithIdentifier:identifier];
        StepStripTouchView *strip = [[StepStripTouchView alloc] initWithFrame:NSMakeRect(0, 0, 420, 30)];
        strip.translatesAutoresizingMaskIntoConstraints = NO;
        [strip.heightAnchor constraintEqualToConstant:30].active = YES;
        [strip.widthAnchor constraintGreaterThanOrEqualToConstant:320].active = YES;
        NSLayoutConstraint *prefW = [strip.widthAnchor constraintEqualToConstant:420];
        prefW.priority = NSLayoutPriorityDefaultHigh;
        prefW.active = YES;
        __weak typeof(self) weakSelf = self;
        strip.onSetStep = ^(NSInteger col, NSInteger val) {
            [weakSelf evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.setStep(%ld, %ld);", (long)col, (long)val]];
        };
        self.stepStrip = strip;
        item.view = strip;
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshTouchBarUI]; });
        return item;
    }
    return nil;
}

- (void)refreshTouchBarUI {
    if (self.stepStrip) {
        [self.stepStrip updateSteps:self.currentSteps];
        self.stepStrip.group = self.currentGroup ?: @"kick";
    }

    TrackInfo *selected = nil;
    NSInteger selIdx = -1;
    for (NSInteger i = 0; i < (NSInteger)self.tracks.count; i++) {
        if ([self.tracks[i].trackId isEqualToString:self.selectedTrackId]) {
            selected = self.tracks[i];
            selIdx = i;
            break;
        }
    }

    if (selected) {
        self.currentGroup = selected.group;
        if (self.stepStrip) self.stepStrip.group = selected.group;
        if (self.pickerBtn) {
            self.pickerBtn.title = selected.label;
            self.pickerBtn.bezelColor = [GroupColor(selected.group) colorWithAlphaComponent:0.38];
        }
    } else if (self.pickerBtn) {
        self.pickerBtn.title = @"No Sound";
    }

    if (self.playBtn) {
        self.playBtn.title = self.isPlaying ? @"■" : @"▶";
        self.playBtn.bezelColor = self.isPlaying
            ? [NSColor colorWithCalibratedRed:0.16 green:0.64 blue:0.43 alpha:1.0]
            : [NSColor colorWithCalibratedRed:0.22 green:0.25 blue:0.29 alpha:1.0];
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

- (void)onPrevTapped {
    [self evalJS:@"window.__teknoTouchBar && window.__teknoTouchBar.stepTrack(-1);"];
}

- (void)onNextTapped {
    [self evalJS:@"window.__teknoTouchBar && window.__teknoTouchBar.stepTrack(1);"];
}

#pragma mark - NSScrubber

- (NSInteger)numberOfItemsForScrubber:(NSScrubber *)scrubber {
    return (NSInteger)self.tracks.count;
}

- (__kindof NSScrubberItemView *)scrubber:(NSScrubber *)scrubber viewForItemAtIndex:(NSInteger)index {
    NSScrubberTextItemView *view = [scrubber makeItemWithIdentifier:@"TrackCell" owner:nil];
    TrackInfo *t = self.tracks[index];
    view.title = t.label;
    view.textField.textColor = GroupColor(t.group);
    return view;
}

- (NSSize)scrubber:(NSScrubber *)scrubber layout:(NSScrubberFlowLayout *)layout sizeForItemAtIndex:(NSInteger)itemIndex {
    NSString *title = self.tracks[itemIndex].label;
    CGFloat w = MAX(72.0, MIN(170.0, title.length * 7.5 + 20.0));
    return NSMakeSize(w, 30.0);
}

- (void)scrubber:(NSScrubber *)scrubber didSelectItemAtIndex:(NSInteger)selectedIndex {
    if (selectedIndex < 0 || selectedIndex >= (NSInteger)self.tracks.count) return;
    NSString *tid = self.tracks[selectedIndex].trackId;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:@[tid] options:0 error:nil];
    if (jsonData) {
        NSString *json = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
        [self evalJS:[NSString stringWithFormat:@"window.__teknoTouchBar && window.__teknoTouchBar.selectTrack(%@[0]);", json]];
    }
    [self.pickerItem dismissPopover:nil];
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
    if ([message.name isEqualToString:@"teknoProject"]) {
        [self handleProjectMessage:body];
        return;
    }
    NSString *type = body[@"type"];
    if (![type isKindOfClass:[NSString class]]) return;

    dispatch_async(dispatch_get_main_queue(), ^{
        if ([type isEqualToString:@"playhead"]) {
            NSNumber *col = body[@"col"];
            if ([col isKindOfClass:[NSNumber class]]) {
                self.stepStrip.playheadCol = col.integerValue;
            }
            return;
        }
        if ([type isEqualToString:@"syncState"]) {
            self.isPlaying = [body[@"playing"] boolValue];
            self.selectedTrackId = [body[@"selectedTrackId"] isKindOfClass:[NSString class]] ? body[@"selectedTrackId"] : @"";

            NSArray *rawTracks = body[@"tracks"];
            if ([rawTracks isKindOfClass:[NSArray class]]) {
                [self.tracks removeAllObjects];
                for (id entry in rawTracks) {
                    if (![entry isKindOfClass:[NSDictionary class]]) continue;
                    NSString *tid = entry[@"id"];
                    NSString *lbl = entry[@"label"];
                    NSString *grp = entry[@"group"];
                    if (tid && lbl && grp) {
                        TrackInfo *ti = [[TrackInfo alloc] init];
                        ti.trackId = tid;
                        ti.label = lbl;
                        ti.group = grp;
                        [self.tracks addObject:ti];
                    }
                }
            }

            NSArray *rawSteps = body[@"steps"];
            if ([rawSteps isKindOfClass:[NSArray class]]) {
                self.currentSteps = rawSteps;
            }

            [self refreshTouchBarUI];
        }
    });
}

#pragma mark - WKNavigationDelegate & WKDownloadDelegate

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    AttachTouchBarRecursively(self.webView, [self makeAppTouchBar]);
    [self evalJS:@"window.__teknoTouchBar && window.__teknoTouchBar.requestSync();"];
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
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        AppDelegate *delegate = [[AppDelegate alloc] init];
        app.delegate = delegate;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
