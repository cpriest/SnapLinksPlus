'use strict';

/* global WriteToClipboardOffscreen */

/*
 * This runs as Firefox's event page and in Chrome's service worker (Manifest V3, see service-worker.js).  Both browsers
 * unload it after it has been idle for a while (30 seconds; in Firefox pref extensions.background.idle.timeout) and load it
 * again for the next event it listens to, which clears every variable here.  So:
 *  - Listeners are added at the top level, when the script runs.  Only those wake a suspended page; one added later
 *    (eg: once Prefs are ready) misses the event that loads the page again.
 *  - The event that wakes the page arrives before Prefs have loaded, so handlers that read Prefs wait for DOMReady.
 *  - State that must outlive the page goes to storage (see TabStacks).
 */

/** Settles once every open request so far has finished, see QueueOpen() */
let openUrlsPromiseChain = Promise.resolve();

/** The number of open requests queued or running, see QueueOpen() */
let queuedOpens = 0,
	keepAwakeTimer;

/** How often an API call keeps the event page loaded while links are still opening, see QueueOpen().  Shorter than the
 *  shortest idle timeout: 30 s by default, 5 s in the run-ff profile */
const KEEP_AWAKE_MS = 2000;

/**
 * For TABS_OPEN_NATURAL: the ids of the tabs each tab has opened, the latest first.  Kept in storage.session (cleared when the
 * browser closes, as tab ids are) so they survive the background being unloaded.
 */
const TabStacks = {
	/** @param {number} tabId @return {string} */
	key: (tabId) => `TabStack.${tabId}`,

	/**
	 * @param {number} tabId
	 * @return {Promise<number[]>}
	 */
	async get(tabId) {
		let key = this.key(tabId);
		return (await browser.storage.session.get(key))[key] || [];
	},

	/**
	 * @param {number}   tabId
	 * @param {number[]} stack
	 * @return {Promise<void>}
	 */
	async set(tabId, stack) {
		await browser.storage.session.set({ [this.key(tabId)]: stack });
	},
};

// Serialize changes so switching activation buttons cannot leave a stale setting.
let contextMenuSettingsChain = Promise.resolve();
let contextMenuStateMessages = Promise.resolve();
const contextMenuDragRecoveryReady = isFirefox
	? browser.runtime.getPlatformInfo().then(info => info.os == 'linux')
	: Promise.resolve(false);

// Frame initialization must not wait for preference storage to finish loading.
function onContextMenuMessage(msg, sender) {
	if(msg.Action == 'GetContextMenuDragRecovery')
		return contextMenuDragRecoveryReady;
	if(msg.Action != 'SetContextMenuShown' || !sender.tab || typeof msg.shown != 'boolean')
		return;

	// Keep menu-open and menu-dismissed broadcasts in the order received.
	contextMenuStateMessages = contextMenuStateMessages.then(async () => {
		if(await contextMenuDragRecoveryReady)
			await browser.tabs.sendMessage(sender.tab.id, {
				Action: 'SetContextMenuShown', shown: msg.shown, source: msg.source,
			});
	}).catch(error => {
		console.warn('Snap Links could not share context menu state:', error);
	});
	return contextMenuStateMessages;
}

browser.runtime.onMessage.addListener(onContextMenuMessage);

function UpdateContextMenuSetting() {
	if(!isFirefox || !browser.browserSettings?.contextMenuShowEvent)
		return;

	let useMouseUp = Prefs.Enabled && Prefs.ActivateMouseButton == RMB;
	contextMenuSettingsChain = contextMenuSettingsChain.then(async () => {
		let setting = browser.browserSettings.contextMenuShowEvent,
			current = await setting.get({}),
			ours    = current.levelOfControl == 'controlled_by_this_extension';

		// Firefox saves each change to its settings file, and the event page runs this every time it starts: write only a change
		if(useMouseUp) {
			if(ours && current.value == 'mouseup')
				return;
			let changed = await setting.set({ value: 'mouseup' });
			if(!changed)
				console.warn('Snap Links could not change context menu timing. The setting may be locked or controlled by another extension.');
		} else if(ours) {
			await setting.clear({});
		}
	}).catch(error => {
		console.error('Snap Links could not update context menu timing:', error);
	});
}

/**
 * Shows on the toolbar button whether Snap Links is on (#612)
 */
function UpdateToolbarButton() {
	let [state, other] = Prefs.Enabled ? ['on', 'off'] : ['off', 'on'];

	browser.action.setBadgeText({ text: Prefs.Enabled ? '' : 'off' });
	browser.action.setBadgeBackgroundColor({ color: '#666666' });
	browser.action.setTitle({ title: `Snap Links is ${state}, click to turn it ${other}` });
}

/**
 * Brings what the browser shows in line with the preferences: the toolbar button, and when the context menu opens
 */
function ApplyPrefs() {
	UpdateToolbarButton();
	UpdateContextMenuSetting();
}

/**
 * Turns Snap Links on or off, on every page: they and ApplyPrefs() follow the preference (#612)
 */
function onToolbarButtonClicked() {
	DOMReady.then(() => {
		Prefs.Enabled = !Prefs.Enabled;
	});
}

/**
 * Carries out the actions content scripts send.  A message may be what wakes the event page, so it can arrive before Prefs
 * have loaded: the action runs once DOMReady resolves.  Messages are handled in the order they arrive.
 *
 * @param msg object
 * @param sender MessageSender
 * @param respond function
 */
function onMessage(msg, sender, respond) {
	if(!('Action' in msg))
		return;

	DOMReady.then(() => HandleMessage(msg, sender));
}

/**
 * @param msg object
 * @param sender MessageSender
 */
function HandleMessage(msg, sender) {
	switch(msg.Action) {
		case BACKGROUND_TEST:
			// let p = browser.notifications.create({
			// 	'type':		'basic',
			// 	'iconUrl':	browser.extension.getURL('res/SnapLinksLogo48.png'),
			// 	'title':	"Background Test Notification.",
			// 	'message':	"No message payload necessary with this action.",
			// });
			break;
		case RELOAD_EXTENSION:
			browser.runtime.onMessage.removeListener(onMessage);
			browser.tabs.reload();
			browser.runtime.reload();
			break;
		case OPEN_URLS_IN_TABS:
			QueueOpen(async () => OpenUrlsInTabs(await SkipVisited(msg.tUrls), sender.tab));
			break;
		case OPEN_URLS_IN_WINDOW:
			QueueOpen(async () => OpenUrlsInWindow(await SkipVisited(msg.tUrls), sender.tab));
			break;
		case OPEN_URLS_IN_SEPARATE_WINDOWS:
			QueueOpen(async () => OpenUrlsInSeparateWindows(await SkipVisited(msg.tUrls), sender.tab));
			break;
		case COPY_TO_CLIPBOARD:
			CopyToClipboard(msg.tUrls, msg.tTitles);
			break;
		case BOOKMARK_LINKS_IN_FOLDER:
			BookmarkLinks(msg.tUrls, msg.tTitles)
				.catch(error => console.error('Error while bookmarking links: ', error));
			break;
	}
}

/**
 * With SkipVisitedLinks on, leaves out the urls that the browser history has visits for (#475).  Needs the optional history
 * permission: without it (or the history API), or for a url whose history cannot be read, the url is kept.
 *
 * @param {string[]} urls
 * @return {Promise<string[]>}
 */
async function SkipVisited(urls) {
	if(!Prefs.SkipVisitedLinks || !browser.history || !await browser.permissions.contains(HISTORY_PERMISSION))
		return urls;

	let visited = await Promise.all(urls.map(url => browser.history.getVisits({ url })
		.then(visits => visits.length > 0, () => false)));

	return urls.filter((url, i) => !visited[i]);
}

/**
 * @param {string[]} urls
 * @param {string[]} [titles]    The text of each link, same order as urls
 * @return {Promise<void>}
 */
async function CopyToClipboard(urls, titles = []) {
	let platformInfo = await browser.runtime.getPlatformInfo();
	return WriteToClipboard(FormatLinks(urls, titles, Prefs.CopyFormat, platformInfo.os === chrome.runtime.PlatformOs.WIN ? '\r\n' : '\n'));
}

/**
 * Writes the text to the clipboard.  Firefox's background page writes it itself.  Chrome's background is a service
 * worker, which has no clipboard: there OffscreenClipboard.js (Chrome only) copies it through an offscreen document.
 *
 * @param {string} text
 * @return {Promise<void>}
 */
function WriteToClipboard(text) {
	if(navigator.clipboard)
		return navigator.clipboard.writeText(text);

	return WriteToClipboardOffscreen(text);
}

/**
 * Bookmarks the links, in order, in a new folder named "Snap Links <date and time>", which is created in the browser's
 * default folder for new bookmarks (Other Bookmarks).  Without the bookmarks permission it opens the options page instead,
 * where the permission can be granted.
 *
 * @param {string[]} urls
 * @param {string[]} [titles]    The text of each link, a link without text is named by its URL
 * @return {Promise<void>}
 */
async function BookmarkLinks(urls, titles = []) {
	if(!await browser.permissions.contains(BOOKMARKS_PERMISSION))
		return browser.runtime.openOptionsPage();

	let folder = await browser.bookmarks.create({ title: `Snap Links ${new Date().toLocaleString()}` });

	for(let [i, url] of urls.entries()) {
		try {
			await browser.bookmarks.create({
				parentId: folder.id,
				title:    (titles && titles[i]) || url,
				url:      url,
			});
		} catch(error) {
			// Skip this URL and keep bookmarking the rest
			console.error(`Error while bookmarking ${url}: `, error);
		}
	}
}

/**
 * Writes the links in one of the COPY_* formats
 *
 * @param {string[]} urls
 * @param {string[]} titles    The text of each link, a link without text is titled by its URL
 * @param {string}   format    One of the COPY_* constants, anything else is COPY_URLS
 * @param {string}   eol       The line separator
 *
 * @return {string}
 */
function FormatLinks(urls, titles, format, eol) {
	let links = urls.map((url, i) => ({ url, title: (titles && titles[i]) || url }));

	let html     = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
		htmlLink = ({ url, title }) => `<a href="${html(url)}">${html(title)}</a>`,
		mdText   = (s) => s.replace(/[\\[\]]/g, '\\$&'),
		mdUrl    = (s) => s.replace(/[()\s]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));

	switch(format) {
		case COPY_TITLES_URLS:
			return links.map(l => `${l.title}\t${l.url}`).join(eol);
		case COPY_TITLES:
			return links.map(l => l.title).join(eol);
		case COPY_MARKDOWN:
			return links.map(l => `[${mdText(l.title)}](${mdUrl(l.url)})`).join(eol);
		case COPY_HTML:
			return links.map(htmlLink).join(eol);
		case COPY_HTML_LIST:
			return ['<ul>', ...links.map(l => `\t<li>${htmlLink(l)}</li>`), '</ul>'].join(eol);
		case COPY_URLS_SPACED:
			return urls.join(' ');
		default:
			return urls.join(eol);
	}
}

/**
 * Runs open() at once, so a slow selection does not hold up the next one (#599).  With Prefs.SingleOpenQueue, it runs
 * after the earlier open requests instead, so selections open in the order they were made (#534).
 * Errors are caught so that a failed request doesn't leave the chain rejected, which would skip every later request (#578, #579).
 *
 * Firefox and Chrome reset the background's idle timer on every extension API call, which opening a tab is, but a
 * NewTabDelayMS longer than the idle timeout would let them unload it between two tabs and drop the rest.  So while the
 * queue has work, an API call is made every KEEP_AWAKE_MS.
 *
 * @param {function(): Promise<void>} open
 */
function QueueOpen(open) {
	if(queuedOpens++ === 0)
		keepAwakeTimer = setInterval(() => browser.runtime.getPlatformInfo(), KEEP_AWAKE_MS);

	let request = (Prefs.SingleOpenQueue ? openUrlsPromiseChain : Promise.resolve())
		.then(open)
		.catch(error => console.error('Error while opening URLs: ', error))
		.finally(() => {
			if(--queuedOpens === 0)
				clearInterval(keepAwakeTimer);
		});

	openUrlsPromiseChain = Promise.all([openUrlsPromiseChain, request]);
}

/**
 * @param {string[]} urls
 * @param {Tab}      [sourceTab]    The tab the links were selected in, defaults to the active tab
 * @return {Promise<void>}
 */
async function OpenUrlsInTabs(urls, sourceTab) {
	// Where that tab is now: the user may have moved it, or gone to another tab or window, while the links waited in the queue
	sourceTab = (sourceTab && await browser.tabs.get(sourceTab.id).catch(() => undefined)) || await ActiveTab();

	let tabsLeft   = urls.length,
		tabsOpened = 0,
		startIndex,
		previousTabId,	// The tab this selection opened last, see SelectNeighborOnClose()
		tabStack   = await TabStacks.get(sourceTab.id);

	switch(Prefs.OpenTabs) {
		case TABS_OPEN_END:
			let openTabs = await browser.tabs.query({
				windowId: sourceTab.windowId,
			});
			startIndex   = openTabs.length;
			break;
		case TABS_OPEN_RIGHT:
			startIndex = sourceTab.index + 1;
			break;
		case TABS_OPEN_NATURAL:
			/* Naturally means similar to Firefox does with middle-click on a URL as of 2021-08-27
			 *
			 *	This means each opening tab keeps track of the tabs it has opened, and opens new links
			 * 	to the right of the further tab last opened
			 */
			let resolvedTab;

			for(let tabId of Array.from(tabStack)) {
				try {
					//noinspection JSCheckFunctionSignatures
					let openedTab = await browser.tabs.get(tabId);

					if(openedTab.windowId === sourceTab.windowId) {	// Its index is one in its own window
						resolvedTab = openedTab;
						break;
					}
				} catch(error) {
					// Tab is no longer available, take it off the stack
					tabStack.splice(tabStack.indexOf(tabId), 1);
				}
			}

			startIndex = (resolvedTab?.index || sourceTab.index) + 1;
			break;
	}

	for(let url of urls) {
		let props = {
			url:      url,
			active:   Prefs.SwitchFocusToNewTab ? (--tabsLeft) === 0 : false,	// Activate the last tab to be opened
			index:    startIndex + tabsOpened,
			windowId: sourceTab.windowId,
		};

		// Chrome always sets the opener, as a middle-click does, so closing the new tabs leads back to the tab the links came from (#531)
		// That tab may have been closed (#579), or moved to another window, while tabs are still opening
		if((!isFirefox || Prefs.SetOwnershipTabID_FF) && await TabIsInWindow(sourceTab.id, sourceTab.windowId))
			props.openerTabId = sourceTab.id;

		if(isFirefox) {
			props.cookieStoreId = sourceTab.cookieStoreId;
			if(Prefs.NewTabsOpenUnloaded)
				props.discarded = true;
		}

		let newTab;
		try {
			newTab = await browser.tabs.create(props);
		} catch(error) {
			// Skip this URL (e.g. an illegal URL) and keep opening the rest
			console.error(`Error while opening ${url} in a new tab: `, error);
			continue;
		}

		tabsOpened++;
		tabStack.unshift(newTab.id);

		// Next to a tab in a group, the new tab joins that group, as a middle-clicked link's tab does (#528)
		if(sourceTab.groupId >= 0 && Prefs.OpenTabs != TABS_OPEN_END) {
			await browser.tabs.group({ groupId: sourceTab.groupId, tabIds: newTab.id })
				.catch(error => console.error(`Error while adding ${url} to its tab group: `, error));
		}

		if(isFirefox && props.openerTabId !== undefined && Prefs.SelectNeighborOnClose_FF) {
			await SelectNeighborOnClose(newTab, previousTabId)
				.catch(error => console.error(`Error while setting the tab to select when ${url} closes: `, error));
		}
		previousTabId = newTab.id;

		await sleep(Prefs.NewTabDelayMS);
	}
	await TabStacks.set(sourceTab.id, tabStack);
}

/**
 * Firefox makes the tab given as openerTabId the new tab's owner as well as its opener, and selects the owner when the new tab
 * is closed while selected (pref browser.tabs.selectOwnerOnClose).  A tab a middle-click opens in the background gets the
 * opener, which closes the tab of a link that turns out to be a download, but no owner (#484).  No API removes the owner, but
 * Firefox selects a tab's successor before its owner: so the new tab's successor is the tab Firefox selects for a tab with no
 * owner, the one to its right, or to its left at the end of the tab bar.  The tab this selection opened before it, when that
 * is the tab to its left, gets the new tab as its successor in turn.
 *
 * The successors are set as the tabs open: a tab moved or opened next to one later can leave it with a successor that is no
 * longer its neighbour.  Closing a tab hands its own successor on to the tabs that lead to it, and a tab left without one
 * (eg: the last two new tabs at the end of the tab bar lead to each other, so once one closes) selects its owner again.
 *
 * @param {Tab}    newTab
 * @param {number} [previousTabId]    The tab this selection opened before newTab
 * @return {Promise<void>}
 */
async function SelectNeighborOnClose(newTab, previousTabId) {
	let tabs = await browser.tabs.query({ windowId: newTab.windowId, hidden: false }),
		i    = tabs.findIndex(tab => tab.id === newTab.id);

	if(i < 0)
		return;

	let left = tabs[i - 1], neighbor = tabs[i + 1] || left;

	if(neighbor)
		await browser.tabs.update(newTab.id, { successorTabId: neighbor.id });
	if(left && left.id === previousTabId)
		await browser.tabs.update(previousTabId, { successorTabId: newTab.id });
}

/**
 * Returns the active tab of the current window
 *
 * @return {Promise<Tab>}
 */
async function ActiveTab() {
	return (await browser.tabs.query({
		active:        true,
		currentWindow: true,
	}))[0];
}

/**
 * Opens a new window with the url, in the container and private browsing mode of the tab the links came from
 *
 * @param {string} url
 * @param {Tab}    sourceTab    The tab the links were selected in
 * @return {Promise<Window|undefined>}    undefined when the url cannot be opened (eg: an illegal URL), the error is logged
 */
async function CreateWindow(url, sourceTab) {
	let props = { url, incognito: Boolean(sourceTab.incognito) };

	if(isFirefox)
		props.cookieStoreId = sourceTab.cookieStoreId;

	try {
		return await browser.windows.create(props);
	} catch(error) {
		console.error(`Error while opening ${url} in a new window: `, error);
	}
}

/**
 * Brings the window the links came from back to the front, unless focus should move to the new tabs or windows
 *
 * @param {Tab} sourceTab    The tab the links were selected in, its window may have been closed meanwhile
 * @return {Promise<void>}
 */
async function KeepSourceWindowInFront(sourceTab) {
	if(!Prefs.SwitchFocusToNewTab)
		await browser.windows.update(sourceTab.windowId, { focused: true })
			.catch(error => console.error(`Error while focusing window ${sourceTab.windowId}: `, error));
}

/**
 * Opens the urls, in order, as the tabs of one new window, in the container and private browsing mode of the tab they came from
 *
 * @param {string[]} urls
 * @param {Tab}      [sourceTab]    The tab the links were selected in, defaults to the active tab
 * @return {Promise<void>}
 */
async function OpenUrlsInWindow(urls, sourceTab) {
	if(!urls || urls.length === 0)
		return;

	// Firefox for Android has no windows
	if(!browser.windows)
		return OpenUrlsInTabs(urls, sourceTab);

	sourceTab = sourceTab || await ActiveTab();

	let rest = urls.slice(),
		newWindow;

	// The window opens with the first link that can be opened
	while(!newWindow && rest.length)
		newWindow = await CreateWindow(rest.shift(), sourceTab);

	if(!newWindow)
		return;

	await KeepSourceWindowInFront(sourceTab);

	for(let url of rest) {
		await sleep(Prefs.NewTabDelayMS);

		let tabProps = {
			url:      url,
			active:   false,
			windowId: newWindow.id,
		};

		if(isFirefox) {
			tabProps.cookieStoreId = sourceTab.cookieStoreId;
			if(Prefs.NewTabsOpenUnloaded)
				tabProps.discarded = true;
		}

		try {
			await browser.tabs.create(tabProps);
		} catch(error) {
			// Skip this URL and keep opening the rest
			console.error(`Error while opening ${url} in a new tab: `, error);
		}
	}
}

/**
 * Opens each url in its own new window, in the container and private browsing mode of the tab they came from (#576)
 *
 * @param {string[]} urls
 * @param {Tab}      [sourceTab]    The tab the links were selected in, defaults to the active tab
 * @return {Promise<void>}
 */
async function OpenUrlsInSeparateWindows(urls, sourceTab) {
	if(!urls || urls.length === 0)
		return;

	// Firefox for Android has no windows
	if(!browser.windows)
		return OpenUrlsInTabs(urls, sourceTab);

	sourceTab = sourceTab || await ActiveTab();

	let opened = false;

	for(let [index, url] of urls.entries()) {
		if(index > 0)
			await sleep(Prefs.NewTabDelayMS);

		// A url that cannot be opened is skipped
		if(await CreateWindow(url, sourceTab))
			opened = true;
	}

	if(opened)
		await KeepSourceWindowInFront(sourceTab);
}

/**
 * Whether the tab is open, in the given window: the browser does not open a tab whose openerTabId is closed or in another window
 *
 * @param {number} tabId
 * @param {number} windowId
 * @return {Promise<boolean>}
 */
async function TabIsInWindow(tabId, windowId) {
	try {
		return (await browser.tabs.get(tabId)).windowId === windowId;
	} catch(error) {
		return false;
	}
}

/**
 * Check storage.LastInstalledVersion to see if we're newly installed or a new version or what
 */
async function CheckInstallation() {
	try {
		let item     = await browser.storage.local.get('LastInstalledVersion'),
			manifest = browser.runtime.getManifest();

		//noinspection ES6MissingAwait
		browser.storage.local.set({ 'LastInstalledVersion': manifest.version });

		if(Prefs.ShowUpdateNotification) {
			if(!item || !item.LastInstalledVersion) {
				// New installation
				Notify(NOTIFICATION_INSTALLED, 'Snap Links Installed', `Click for a quick tutorial on usage.`);
			} else if(item.LastInstalledVersion != manifest.version) {
				Notify(NOTIFICATION_UPDATED, 'Snap Links Updated', `Version ${manifest.version} is now installed.\n\nClick here for more information.`);
			}
		}
		if(item.LastInstalledVersion && item.LastInstalledVersion.localeCompare('3.1.7', undefined, { numeric: true }) < 0) {
			// Transition to sync storage for v3.1.7 upgrade
			let local = await browser.storage.local.get();

			if(Object.keys(local).length > 1) {
				local.LastInstalledVersion = manifest.version;
				local.StorageAPI           = 'sync';
				await browser.storage.sync.set(local);
			}
		}
	} catch(e) {
		console.error('Error while getting LastInstalledVersion: ', e);
	}
}

/**
 * Opens the options page, which asks for access to all websites, when Snap Links was installed or updated without it (see
 * ALL_SITES_PERMISSION).  Only then, so a user who later limits Snap Links to some sites is not asked again.
 *
 * @return {Promise<void>}
 */
async function CheckSitesPermission() {
	try {
		if(!await browser.permissions.contains(ALL_SITES_PERMISSION))
			await browser.runtime.openOptionsPage();
	} catch(e) {
		console.error('Error while checking access to websites: ', e);
	}
}

/** Notification ids, and the page a click on each opens (see onNotificationClicked) */
const NOTIFICATION_INSTALLED = 'SnapLinksInstalled',
	NOTIFICATION_UPDATED     = 'SnapLinksUpdated',
	NotificationPages        = {
		[NOTIFICATION_INSTALLED]: 'https://cpriest.github.io/SnapLinksPlus/#/Tutorial',
		[NOTIFICATION_UPDATED]:   'https://cpriest.github.io/SnapLinksPlus/#/Updated',
	};

/**
 * Opens the page of the notification clicked.  The id names the page, rather than a listener added along with the
 * notification, so that a click still works after the event page was unloaded: it wakes the page through this listener.
 *
 * @param {string} id
 */
function onNotificationClicked(id) {
	if(NotificationPages[id])
		browser.tabs.create({ url: NotificationPages[id], active: true });
}

/**
 * @param {string} id         One of the NOTIFICATION_* ids
 * @param {string} title
 * @param {string} message
 */
function Notify(id, title, message) {
	browser.notifications.create(id, {
			type:    'basic',
			title:   title,
			iconUrl: browser.runtime.getURL('res/SnapLinksLogo32.png'),	// Chrome's service worker resolves relative paths from src/background-scripts/
			message: message,
//			buttons: [
//				{ title: 'Disable This Notification' },
//			],
		})
		.then(r => {});
}

// The event page's listeners: added here, at the top level, so that their events wake a suspended page (see the top of this file)
browser.runtime.onInstalled.addListener((e) => {
	DOMReady.then(() => {
		CheckInstallation();
		if(e.reason == 'install' || e.reason == 'update')
			CheckSitesPermission();
	});
});
browser.runtime.onMessage.addListener(onMessage);
browser.notifications.onClicked.addListener(onNotificationClicked);
browser.action.onClicked.addListener(onToolbarButtonClicked);	// Also the button's shortcut, the _execute_action command

// Wakes the page when a preference changes, so a new ActivateMouseButton or Enabled takes effect at once: a page woken by it
// reads the new value as it starts (below), a page already running hears of it from Prefs.onChanged()
browser.storage.onChanged.addListener(() => {});

// Wakes the page when the browser starts: the browser forgets the toolbar button's badge and title when it closes
browser.runtime.onStartup.addListener(() => {});

DOMReady.then(() => {
	Prefs.onChanged(key => {
		if(key == 'ActivateMouseButton' || key == 'Enabled')
			ApplyPrefs();
	});
	// StoragePrefs may reload a different store without notifying its observers.
	browser.storage.onChanged.addListener((changes, area) => {
		if(area == 'local' && 'StorageAPI' in changes)
			Prefs.Ready.then(ApplyPrefs).catch(error => {
				console.error('Snap Links could not load context menu preferences:', error);
			});
	});
	ApplyPrefs();

	if(Prefs.DevMode)
		console.log('Snap Links reloaded %s', (new Date()).toLocaleString());

	// noinspection JSIgnoredPromiseFromCall
//	browser.notifications.create({
//		'type':         'basic',
//		'iconUrl':      browser.extension.getURL('res/SnapLinksLogo48.png'),
//		'title':        'Test Notification Title',
//		'message':      'Test Notification Content 4',
//		contextMessage: 'Context Message',
//	});
	//noinspection JSIgnoredPromiseFromCall
});
