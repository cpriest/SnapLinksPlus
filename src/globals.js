'use strict';

/**
 * @typedef {{x: number, y: number}}    Point
 * @typedef {HTMLAnchorElement|Element|HTMLInputElement}    ClickableElement
 */
// Undefined in Chrome's background, a service worker, which has no document
let docElem = globalThis.document?.documentElement;

// General Purpose Variables
/* global _, __, docElem*/
let _, __;

const NONE  = 0,
		CTRL  = 1,
		ALT   = 2,
		SHIFT = 4;

//  (MouseEvent.buttons bitfield)
const LMB = 1,	// Left Mouse Button
		RMB = 2,	// Right Mouse Button
		MMB = 4;	// Middle Mouse Button

//  Default Action
const OPEN_LINKS     = 1,	// Open links
		COPY_LINKS     = 2,	// Copy links
		OPEN_IN_WINDOW = 3,	// Open links as tabs of a new window
		BOOKMARK_LINKS = 4,	// Bookmark links in a new folder
		OPEN_IN_SEPARATE_WINDOWS = 5;	// Open each link in its own window

// Actions
const BACKGROUND_TEST   = 'BackgroundTest',
		RELOAD_EXTENSION  = 'ReloadExtension',
		OPEN_URLS_IN_TABS = 'OpenUrlsInTabs',
		OPEN_URLS_IN_WINDOW = 'OpenUrlsInWindow',
		COPY_TO_CLIPBOARD = 'CopyToClipboard',
		BOOKMARK_LINKS_IN_FOLDER = 'BookmarkLinksInFolder',
		OPEN_URLS_IN_SEPARATE_WINDOWS = 'OpenUrlsInSeparateWindows';

// Bookmarking needs this optional permission, the options page asks for it when bookmarking is the default action
const BOOKMARKS_PERMISSION = { permissions: ['bookmarks'] };

// Skipping visited links reads the browser history, the options page asks for this optional permission when that is turned on (#475)
const HISTORY_PERMISSION = { permissions: ['history'] };

// The content scripts act on every site.  Under Manifest V3 the user can withdraw that (about:addons > Permissions, or per site),
// and then Snap Links does nothing on those sites.  The options page asks for it back.  (An update from the Manifest V2 version
// keeps it: Firefox grants the origins the old version required.)
const ALL_SITES_PERMISSION = { origins: ['<all_urls>'] };

const TABS_OPEN_END     = 'OpenTabsAtEnd',
		TABS_OPEN_RIGHT   = 'OpenTabsToRight',
		TABS_OPEN_NATURAL = 'OpenTabsNaturally';	// Like Firefox Middle-Click behaves

// How copied links are written (Prefs.CopyFormat)
const COPY_URLS            = 'Urls',				// One URL per line
		COPY_TITLES_URLS   = 'TitlesAndUrls',		// Title<TAB>URL per line
		COPY_TITLES        = 'Titles',				// One title per line
		COPY_MARKDOWN      = 'Markdown',			// [Title](URL) per line
		COPY_HTML          = 'Html',				// <a href="URL">Title</a> per line
		COPY_HTML_LIST     = 'HtmlList',			// <ul> of <li><a href="URL">Title</a></li>
		COPY_URLS_SPACED   = 'UrlsSpaceSeparated';	// URLs on one line, separated by spaces

const isChrome  = location.protocol === 'chrome-extension:',
		isFirefox = location.protocol === 'moz-extension:';

/** @prototype DefaultPrefs */
const DefaultPrefs = {
	IndexBuckets: 10,
	ScrollRate:   8,

	AutoScrollEdgeZone: 20,	// Pixels from an edge of the window within which a drag towards that edge scrolls the page, 0 to scroll only outside the window

	Activation_Min: 5,

	SelectionLabel_CursorMargin: 2,

	SelectionRectColor: '#009900',
	HighlightColor:     '#ff0000',

	HighlightStyles_ActOnElements:       'fill-opacity: .10; stroke-width: 1px;',
	// The group SwitchGroupKey selects next.  Magenta has the contrast of the red on white and on black, and stands apart from the red and green, also
	//	for the color-blind.  A dashed 1px line shows half as well as the solid red one, and crispEdges loses whole sides of it in Firefox when zoomed out
	HighlightStyles_NextElements:        'fill: #d03cd0; stroke: #d03cd0; fill-opacity: .06; stroke-width: 1.5px; stroke-dasharray: 5, 2;',
	HighlightStyles_IndexBoundaryMarker: 'fill: rgba(128,128,128,.5);',

	HighlightStyles_ObscuredPoint: 'fill: rgba(255,0,0,.80);',
	HighlightStyles_ObscuredRect:  'fill: rgba(127,127,127,.10); stroke: rgba(127,127,127,.60); stroke-width: 1px;',

	OpenTabs:            TABS_OPEN_NATURAL,
	DefaultAction:       OPEN_LINKS,
	CopyFormat:          COPY_URLS,
	NewTabsOpenUnloaded: false,
	SwitchFocusToNewTab: true,
	ReverseLinkOrder:    false,	// Open/copy links last to first, SHIFT on release flips it for one selection
	ShowNumberOfLinks:   true,
	ActivateModifiers:   NONE,
	ActivateMouseButton: RMB,

	Enabled:       true,	// Off: Snap Links does nothing on any page, the toolbar button and its shortcut switch it (#612)
	DisabledSites: '',	// Sites where Snap Links does nothing, one pattern per line, see SiteListMatches()

	ShowUpdateNotification: true,		// Controls whether version update notifications are shown

	DisableFontWeightFiltering: false,
	SwitchGroupKey:             'x',	// The character whose key acts on the next group of elements during a drag (see CategorizedCollection.Groups), '' for none
	AddGroupKey:                'z',	// The character whose key adds the current group of links or buttons to those acted upon during a drag, '' for none

	SmartDuplicateDetection: false,	// Treat links that lead to the same page (eg: differ only by #fragment or utm_* parameters) as duplicates
	SkipVisitedLinks:        false,	// Open only links that are not in the browser history, needs HISTORY_PERMISSION (#475)

	SetOwnershipTabID_FF:     false,	// Whether or not to set tab.openerTabId in Firefox on tab creation
	SelectNeighborOnClose_FF: false,	// With SetOwnershipTabID_FF, closing a new tab selects the tab next to it, not the tab the links came from (#484)

	NewTabDelayMS:          50,	// The delay in ms between new tabs being opened
	SingleOpenQueue:        false,	// Open each selection after the ones before it (#534), instead of all at once (#599)
	LegacyElementTargeting: false,	// The selection rules of 3.2.1 and earlier: buttons can win over links, page controls and icon links are selected (#282, #613)
	ClickDelayMS:           50,   // The delay in ms between clicks on elements

	StorageAPI: 'sync',

	DevMode: false,

	Dev_Log_ActionMessages: false,
	Dev_Skip_AllActions:    false,

	Debug_Measure_IndexingSpeed:     false,
	Debug_Measure_SearchSpeed:       false,
	Debug_Log_OutOfBoundElements:    false,
	Debug_Show_IndexBoundaryMarkers: false,
	Debug_Show_ObscuredMarks:        false,

	UI_AdvancedOptions_Section: false,
	UI_DevOptions_Section:      false,
};

// Pub-Sub Events
///////////////////

// Publisher: EventHandler
const DragRectChanged           = 'DragRectChanged',
		DragCompleted             = 'DragCompleted',
		DragStarted               = 'DragStarted';
const DocSizeChanged            = 'DocSizeChanged',
		ElementPositionsChanged = 'ElementPositionsChanged';

// Publisher: SelectionRect
const ContainerElementCreated = 'ContainerElementCreated';

// Publisher: ElementIndexer
const ElementsSelected = 'ElementsSelected';


/** @var DefaultPrefs */
let Prefs;

let DOMReady = new Promise((resolve, reject) => {
	// Translates previous preference settings to newer settings
	async function MigratePrefs() {
		// 3.1.9 Release: OpenTabsAtEndOfTabBar (a boolean no longer in DefaultPrefs, so it is only visible in the stored Values) became OpenTabs
		if('OpenTabsAtEndOfTabBar' in Prefs.Values) {
			if(Prefs.Values.OpenTabsAtEndOfTabBar) {
				await Prefs.storage.set({ OpenTabs: TABS_OPEN_END });
				Prefs.Values.OpenTabs = TABS_OPEN_END;
			}
			delete Prefs.Values.OpenTabsAtEndOfTabBar;
			await Prefs.storage.remove('OpenTabsAtEndOfTabBar');
		}
	}

	function LoadPrefs() {
		Prefs = new StoragePrefs(DefaultPrefs, {
			StorageAPI: 'auto',
		});
		Prefs.Ready
			.then(MigratePrefs)
			.catch(e => console.error(`MigratePrefs() failed while migrating stored preferences (StorageAPI: ${Prefs.Values?.StorageAPI}): ${e}`))
			.then(resolve);
	}

	// Chrome's background is a service worker, which has no document to wait for
	if(!globalThis.document || document.readyState !== 'loading')
		return LoadPrefs();

	return window.addEventListener('DOMContentLoaded', () => LoadPrefs(), { once: true, passive: true });
});

let $A = Array.from;

/**
 * @param {string} css
 * @returns {Node[]}
 */
function $(css) {
	return $A(document.documentElement.querySelectorAll(css));
}

/**
 * Returns a promise that resolves in [ms]
 * @param {Number}    ms    The milliseconds to wait
 * @return {Promise}
 */
function sleep(ms) {
	if(ms <= 0)
		return Promise.resolve(0);
	return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Returns true if we are tracking the given element
 *
 * @param {HTMLElement} el
 */
function Tracking(el) {
	//noinspection PointlessBooleanExpressionJS
	return false && el && el.SnapTracker;
}

console.json = (arg) => {
	return JSON.parse(JSON.stringify(arg));
};

Function.prototype.wrap = function wrap(wrapper) {
	let wrapped = this;
	return wrapper.bind(undefined, (...args) => wrapped(...args));
};

function ReturnArg0Wrapper(wrapped, ...args) {
	wrapped(...args);
	return args[0];
}

console.log   = console.log.wrap(ReturnArg0Wrapper);
console.info  = console.info.wrap(ReturnArg0Wrapper);
console.error = console.error.wrap(ReturnArg0Wrapper);
console.warn  = console.warn.wrap(ReturnArg0Wrapper);
