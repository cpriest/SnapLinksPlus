'use strict';

/* global test, expect, describe, beforeEach, jest, require */

const { loadScripts, makeBrowser, makeAction } = require('./_support/loadScripts');

const Scripts = ['StoragePrefs.js', 'globals.js', 'background-scripts/background.js'];

const flush = () => new Promise(resolve => setImmediate(resolve));

/**
 * A minimal in-memory tab strip: tabs.create() inserts at props.index and renumbers the tabs after it.
 * Tab 2 (index 1) is the active tab; tabs 1 and 3 are its neighbours.
 */
function makeTabStrip() {
	let tabs   = [
		{ id: 1, index: 0, windowId: 7, cookieStoreId: 'c1' },
		{ id: 2, index: 1, windowId: 7, cookieStoreId: 'c2', active: true },
		{ id: 3, index: 2, windowId: 7, cookieStoreId: 'c3' },
	];
	let nextId = 100;

	const renumber = () => tabs.forEach((t, i) => t.index = i);

	return {
		tabs,
		/** URLs in strip order, tabs that were pre-existing show as their id */
		order:    () => tabs.map(t => t.url || `#${t.id}`),
		closeUrl: (url) => { tabs.splice(tabs.findIndex(t => t.url === url), 1); renumber(); },
		api:      {
			query:  jest.fn(async (q) => q.active ? tabs.filter(t => t.active) : tabs.filter(t => q.hidden !== false || !t.hidden)),
			get:    jest.fn(async (id) => {
				let tab = tabs.find(t => t.id === id);
				if(!tab)
					throw new Error(`No tab with id ${id}`);
				return tab;
			}),
			create: jest.fn(async (props) => {
				let tab = { ...props, id: nextId++ };
				tabs.splice(props.index, 0, tab);
				renumber();
				return tab;
			}),
			update: jest.fn(async (id, props) => {
				let tab = tabs.find(t => t.id === id);
				if(!tab)
					throw new Error(`Invalid tab ID: ${id}`);
				return Object.assign(tab, props);
			}),
			reload: jest.fn(),
		},
	};
}

let run, browser, strip;

/** What load() reports to background.js, change before calling load() */
let platformOs;

/** Replaces the storage-backed Prefs so each test controls exactly what background.js sees */
const setPrefs = (overrides = {}) => run('(p) => { Prefs = p; }')({
	OpenTabs:             run('TABS_OPEN_NATURAL'),
	SwitchFocusToNewTab:  true,
	NewTabDelayMS:        0,
	SetOwnershipTabID_FF: false,
	NewTabsOpenUnloaded:  false,
	SingleOpenQueue:      false,
	...overrides,
});

/**
 * @param {object}  [globals]    Extra globals for the scripts' context
 * @param {object}  [stores]     Starting contents of storage.local / storage.sync, in which case the real storage-backed Prefs are kept
 */
const load = async (globals = {}, stores = undefined) => {
	strip   = makeTabStrip();
	browser = {
		...makeBrowser(stores),
		tabs:            strip.api,
		action:          makeAction(),
		notifications:   { create: jest.fn(async () => 'n'), onClicked: { addListener: jest.fn() } },
		browserSettings: {
			contextMenuShowEvent: {
				get:   jest.fn(async () => ({ value: 'mousedown', levelOfControl: 'controllable_by_this_extension' })),
				set:   jest.fn(async () => true),
				clear: jest.fn(async () => true),
			},
		},
	};
	browser.runtime = {
		sendMessage:     jest.fn(),
		onMessage:       { addListener: jest.fn(), removeListener: jest.fn() },
		onInstalled:     { addListener: jest.fn() },
		onStartup:       { addListener: jest.fn() },
		getManifest:     () => ({ version: '3.1.16' }),
		getPlatformInfo: async () => ({ os: platformOs }),
		getURL:          (path) => `moz-extension://snaplinks/${path}`,
		reload:          jest.fn(),
	};

	({ run } = loadScripts(Scripts, browser, {
		navigator: { clipboard: { writeText: jest.fn() } },
		chrome:    { runtime: { PlatformOs: { WIN: 'win' } } },
		...globals,
	}));
	await run('DOMReady');

	if(!stores)
		setPrefs();
};

beforeEach(() => {
	platformOs = 'linux';
	return load();
});

describe('OpenUrlsInTabs placement', () => {
	const open = (urls) => run('OpenUrlsInTabs')(urls);

	test('TABS_OPEN_END appends after the last tab', async () => {
		setPrefs({ OpenTabs: run('TABS_OPEN_END') });

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', '#3', 'u1', 'u2']);
	});

	test('TABS_OPEN_RIGHT inserts directly right of the active tab, keeping link order', async () => {
		setPrefs({ OpenTabs: run('TABS_OPEN_RIGHT') });

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
	});

	test('TABS_OPEN_RIGHT puts every batch right next to the active tab, in front of the previous batch', async () => {
		setPrefs({ OpenTabs: run('TABS_OPEN_RIGHT') });

		await open(['u1']);
		await open(['u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u2', 'u1', '#3']);
	});

	test('TABS_OPEN_NATURAL continues to the right of the tab it last opened', async () => {
		await open(['u1', 'u2']);
		await open(['u3']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', 'u3', '#3']);
	});

	test('TABS_OPEN_NATURAL skips opened tabs that have since been closed', async () => {
		await open(['u1', 'u2']);
		strip.closeUrl('u2');
		await open(['u3']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u3', '#3']);
	});

	test('TABS_OPEN_NATURAL skips opened tabs that were moved to another window, their place is one in that window', async () => {
		await open(['u1', 'u2']);
		Object.assign(strip.tabs.find(t => t.url === 'u2'), { windowId: 8, index: 9 });
		strip.api.query.mockClear();
		await open(['u3']);

		expect(strip.api.create.mock.calls.at(-1)[0]).toMatchObject({ url: 'u3', index: 3 });	// After u1
	});

	test('TABS_OPEN_NATURAL forgets only the closed tab, not one in another window, so it counts again once it is back', async () => {
		const tab = (url) => strip.tabs.find(t => t.url === url);

		await open(['u1', 'u2']);
		tab('u2').windowId = 8;
		strip.closeUrl('u1');
		await open(['u3']);

		tab('u2').windowId = 7;
		strip.closeUrl('u3');
		await open(['u4']);

		expect(strip.order()).toEqual(['#1', '#2', 'u2', 'u4', '#3']);
	});

	test('TABS_OPEN_NATURAL falls back to the active tab when every opened tab is gone', async () => {
		await open(['u1']);
		strip.closeUrl('u1');
		await open(['u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u2', '#3']);
	});
});

describe('OpenUrlsInTabs tab properties', () => {
	const open = (urls) => run('OpenUrlsInTabs')(urls);
	const created = () => strip.api.create.mock.calls.map(([props]) => props);

	test('only the last tab is activated when SwitchFocusToNewTab is set', async () => {
		await open(['u1', 'u2', 'u3']);

		expect(created().map(p => p.active)).toEqual([false, false, true]);
	});

	test('no tab is activated when SwitchFocusToNewTab is off', async () => {
		setPrefs({ SwitchFocusToNewTab: false });

		await open(['u1', 'u2']);

		expect(created().map(p => p.active)).toEqual([false, false]);
	});

	test('tabs open in the active tab\'s window', async () => {
		await open(['u1']);

		expect(created()[0]).toMatchObject({ url: 'u1', windowId: 7 });
	});

	test('Firefox: keeps the container (cookieStoreId) of the active tab', async () => {
		await open(['u1']);

		expect(created()[0].cookieStoreId).toBe('c2');
	});

	test('Firefox: optional opener id and discarded (unloaded) tabs', async () => {
		setPrefs({ SetOwnershipTabID_FF: true, NewTabsOpenUnloaded: true });

		await open(['u1']);

		expect(created()[0]).toMatchObject({ openerTabId: 2, discarded: true });
	});

	test('Firefox options are off by default', async () => {
		await open(['u1']);

		expect(created()[0]).not.toHaveProperty('openerTabId');
		expect(created()[0]).not.toHaveProperty('discarded');
	});

	test('other browsers get none of the Firefox-only properties', async () => {
		await load({ location: { protocol: 'chrome-extension:' } });
		setPrefs({ SetOwnershipTabID_FF: true, NewTabsOpenUnloaded: true });

		await run('OpenUrlsInTabs')(['u1']);

		let props = strip.api.create.mock.calls[0][0];
		expect(props).not.toHaveProperty('cookieStoreId');
		expect(props).not.toHaveProperty('discarded');
	});

	test('other browsers always get the opener id, without an option, while the opener tab exists (#531)', async () => {
		await load({ location: { protocol: 'chrome-extension:' } });
		strip.api.create.mockImplementationOnce(async (props) => {
			strip.tabs.splice(1, 1);	// The opener (active tab 2) closes after the first tab opens
			return { ...props, id: 99 };
		});

		await run('OpenUrlsInTabs')(['u1', 'u2']);

		expect(created().map(p => p.openerTabId)).toEqual([2, undefined]);
	});
});

describe('OpenUrlsInTabs and tab groups (#528)', () => {
	const open    = (urls) => run('OpenUrlsInTabs')(urls);
	const grouped = () => strip.api.group.mock.calls.map(([props]) => props);

	beforeEach(() => {
		strip.tabs.forEach(t => t.groupId = -1);
		strip.tabs[1].groupId = 5;
		strip.api.group = jest.fn(async () => 5);
	});

	test('tabs opened next to a tab in a group join its group, as a middle-clicked link\'s tab does', async () => {
		await open(['u1', 'u2']);

		expect(grouped()).toEqual([{ groupId: 5, tabIds: 100 }, { groupId: 5, tabIds: 101 }]);
	});

	test('the same with TABS_OPEN_RIGHT', async () => {
		setPrefs({ OpenTabs: run('TABS_OPEN_RIGHT') });

		await open(['u1']);

		expect(grouped()).toEqual([{ groupId: 5, tabIds: 100 }]);
	});

	test('tabs opened at the end of the tab bar (TABS_OPEN_END) stay out of the group', async () => {
		setPrefs({ OpenTabs: run('TABS_OPEN_END') });

		await open(['u1']);

		expect(grouped()).toEqual([]);
	});

	test('a tab that is in no group, or a browser without tab groups, groups nothing', async () => {
		strip.tabs[1].groupId = -1;
		await open(['u1']);
		delete strip.tabs[1].groupId;
		await open(['u2']);

		expect(grouped()).toEqual([]);
	});

	test('a tab that cannot join the group stays open, and the rest still open', async () => {
		strip.api.group.mockRejectedValueOnce(new Error('No group with id: 5'));
		let errors = [];
		run('(log) => { console.error = (...args) => log.push(args.join(" ")); }')(errors);

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
		expect(grouped()).toHaveLength(2);
		expect(errors).toEqual(['Error while adding u1 to its tab group:  Error: No group with id: 5']);
	});
});

describe('OpenUrlsInTabs and the tab selected when a new tab closes (SelectNeighborOnClose_FF, #484)', () => {
	const open       = (urls) => run('OpenUrlsInTabs')(urls);
	/** Each tab's successor, as the URL (or #id) of the tab it leads to */
	const successors = () => Object.fromEntries(strip.tabs.filter(t => t.successorTabId !== undefined)
		.map(t => [t.url || `#${t.id}`, strip.order()[strip.tabs.findIndex(s => s.id === t.successorTabId)]]));

	beforeEach(() => setPrefs({ SetOwnershipTabID_FF: true, SelectNeighborOnClose_FF: true }));

	test('each new tab leads to the tab on its right, as a tab with no owner does', async () => {
		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
		expect(successors()).toEqual({ u1: 'u2', u2: '#3' });
	});

	test('at the end of the tab bar, the last new tab leads to the tab on its left', async () => {
		setPrefs({ SetOwnershipTabID_FF: true, SelectNeighborOnClose_FF: true, OpenTabs: run('TABS_OPEN_END') });

		await open(['u1', 'u2']);

		expect(successors()).toEqual({ u1: 'u2', u2: 'u1' });
	});

	test('hidden tabs are skipped, as Firefox skips them', async () => {
		strip.tabs[2].hidden = true;

		await open(['u1']);

		expect(successors()).toEqual({ u1: '#2' });
	});

	test('a tab of an earlier selection keeps its successor', async () => {
		setPrefs({ SetOwnershipTabID_FF: true, SelectNeighborOnClose_FF: true, OpenTabs: run('TABS_OPEN_RIGHT') });

		await open(['u1']);
		await open(['u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u2', 'u1', '#3']);
		expect(successors()).toEqual({ u1: '#3', u2: 'u1' });
	});

	test('off by default, and only with "Set opening tab property for new tabs", the tabs\' owner', async () => {
		setPrefs({ SetOwnershipTabID_FF: true });
		await open(['u1']);
		setPrefs({ SelectNeighborOnClose_FF: true });
		await open(['u2']);

		expect(strip.api.update).not.toHaveBeenCalled();
	});

	test('a tab opened after the opener tab closed gets no successor: it has no owner', async () => {
		strip.api.create.mockImplementationOnce(async (props) => {
			strip.tabs.splice(1, 1);	// The opener (active tab 2) closes after the first tab opens
			return { ...props, id: 99 };
		});

		await open(['a', 'b']);

		expect(strip.api.create.mock.calls.map(([p]) => p.openerTabId)).toEqual([2, undefined]);
		expect(strip.api.update.mock.calls.map(([id]) => id)).not.toContain(strip.tabs.find(t => t.url === 'b').id);
		expect(successors()).toEqual({});
	});

	test('other browsers set no successor', async () => {
		await load({ location: { protocol: 'chrome-extension:' } });
		setPrefs({ SetOwnershipTabID_FF: true, SelectNeighborOnClose_FF: true });

		await run('OpenUrlsInTabs')(['u1']);

		expect(strip.api.update).not.toHaveBeenCalled();
	});

	test('a successor that cannot be set is logged, and the rest still open', async () => {
		strip.api.update.mockRejectedValueOnce(new Error('Invalid successorTabId'));
		let errors = [];
		run('(log) => { console.error = (...args) => log.push(args.join(" ")); }')(errors);

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
		expect(successors()).toEqual({ u1: 'u2', u2: '#3' });
		expect(errors).toEqual(['Error while setting the tab to select when u1 closes:  Error: Invalid successorTabId']);
	});
});

describe('message handling', () => {
	const send = (msg) => run('onMessage')(msg, {}, () => {});

	test('registers its message listener', () => {
		expect(browser.runtime.onMessage.addListener).toHaveBeenCalledWith(run('onMessage'));
	});

	test('messages without an Action are ignored', () => {
		expect(() => send({ nothing: true })).not.toThrow();
		expect(strip.api.create).not.toHaveBeenCalled();
	});

	test('each OPEN_URLS_IN_TABS batch opens at once, so a stalled batch does not hold up the next (#599)', async () => {
		let release;
		strip.api.create.mockImplementationOnce((props) => new Promise(resolve => release = () => resolve({ ...props, id: 99 })));	// a1 stalls

		send({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1', 'a2'] });
		send({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['b1'] });
		await flush();

		expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1', 'b1']);

		release();
		await run('openUrlsPromiseChain');
		expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1', 'b1', 'a2']);
	});

	test('with SingleOpenQueue, OPEN_URLS_IN_TABS batches are processed one after another, in the order received (#534)', async () => {
		setPrefs({ SingleOpenQueue: true });
		send({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1', 'a2'] });
		send({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['b1'] });
		await flush();

		expect(strip.order()).toEqual(['#1', '#2', 'a1', 'a2', 'b1', '#3']);
	});

	test.each([
		['linux', '\n'],
		['win', '\r\n'],
	])('COPY_TO_CLIPBOARD on %s joins URLs with %j', async (os, separator) => {
		let writeText = jest.fn();
		await load({ navigator: { clipboard: { writeText } } });
		browser.runtime.getPlatformInfo = async () => ({ os });

		send({ Action: run('COPY_TO_CLIPBOARD'), tUrls: ['http://a/', 'http://b/'] });
		await flush();

		expect(writeText).toHaveBeenCalledWith(`http://a/${separator}http://b/`);
	});

	test('COPY_TO_CLIPBOARD writes the links in Prefs.CopyFormat with the titles sent along', async () => {
		let writeText = jest.fn();
		await load({ navigator: { clipboard: { writeText } } });
		setPrefs({ CopyFormat: run('COPY_MARKDOWN') });

		send({ Action: run('COPY_TO_CLIPBOARD'), tUrls: ['http://a/', 'http://b/'], tTitles: ['A', ''] });
		await flush();

		expect(writeText).toHaveBeenCalledWith('[A](http://a/)\n[http://b/](http://b/)');
	});

	test('RELOAD_EXTENSION detaches the listener and reloads the tab and extension', async () => {
		send({ Action: run('RELOAD_EXTENSION') });
		await flush();

		expect(browser.runtime.onMessage.removeListener).toHaveBeenCalledWith(run('onMessage'));
		expect(strip.api.reload).toHaveBeenCalledTimes(1);
		expect(browser.runtime.reload).toHaveBeenCalledTimes(1);
	});
});

describe('failed tab opens (#578, #579)', () => {
	const send    = (urls) => run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: urls }, {}, () => {});
	// Messages are queued once DOMReady resolves, so the chain is read after that
	const settled = async () => { await run('DOMReady'); return run('openUrlsPromiseChain'); };
	let errors;

	/** Makes tabs.create() throw for the tabs that fail(props) picks, and create the rest */
	const failCreate = (fail) => {
		let create = strip.api.create.getMockImplementation();
		strip.api.create.mockImplementation(async (props) => {
			if(fail(props))
				throw new Error(`Cannot open ${props.url}`);
			return create(props);
		});
	};

	beforeEach(() => {
		errors = [];
		run('(log) => { console.error = (...a) => log.push(a); }')(errors);
	});

	test('a failed request does not block later requests', async () => {
		strip.api.query.mockRejectedValueOnce(new Error('Invalid tab ID: 2'));

		send(['a']);
		send(['b']);
		await settled();

		expect(strip.order()).toEqual(['#1', '#2', 'b', '#3']);
		expect(errors).toHaveLength(1);
	});

	test('an illegal URL is skipped, and the rest of the batch opens with no gap', async () => {
		failCreate(props => props.url === 'bad');

		send(['a', 'bad', 'b']);
		await settled();

		expect(strip.order()).toEqual(['#1', '#2', 'a', 'b', '#3']);
		expect(errors[0][0]).toContain('bad');
	});

	test('openerTabId is set only while the opener tab exists', async () => {
		setPrefs({ SetOwnershipTabID_FF: true });
		failCreate(props => 'openerTabId' in props && !strip.tabs.some(t => t.id === props.openerTabId));
		strip.api.create.mockImplementationOnce(async (props) => {
			strip.tabs.splice(1, 1);	// The opener (active tab 2) closes after the first tab opens
			return { ...props, id: 99 };
		});

		send(['a', 'b', 'c']);
		await settled();

		expect(strip.api.create.mock.calls.map(([p]) => [p.url, p.openerTabId])).toEqual([['a', 2], ['b', undefined], ['c', undefined]]);
		expect(errors).toEqual([]);
	});

	test('openerTabId is set only while the opener tab is in the window the tabs open in', async () => {
		setPrefs({ SetOwnershipTabID_FF: true });
		failCreate(props => 'openerTabId' in props && strip.tabs.find(t => t.id === props.openerTabId).windowId !== props.windowId);
		strip.api.create.mockImplementationOnce(async (props) => {
			strip.tabs.splice(1, 1, { ...strip.tabs[1], windowId: 8 });	// The opener (active tab 2) moves to another window after the first tab opens
			return { ...props, id: 99 };
		});

		send(['a', 'b']);
		await settled();

		expect(strip.api.create.mock.calls.map(([p]) => [p.url, p.windowId, p.openerTabId])).toEqual([['a', 7, 2], ['b', 7, undefined]]);
		expect(errors).toEqual([]);
	});

	describe('the tab the links were selected in, when another tab is active by the time they open', () => {
		const sendFrom = (tab, urls) => run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: urls }, { tab }, () => {});

		test('is the one the new tabs open next to, in its window, container and as its openers', async () => {
			let source = { ...strip.tabs[1] };	// As it was when the message was sent

			setPrefs({ SetOwnershipTabID_FF: true });
			Object.assign(strip.tabs[1], { active: false });
			Object.assign(strip.tabs[2], { active: true, windowId: 8, cookieStoreId: 'c8' });
			strip.tabs.unshift({ id: 9, windowId: 7, cookieStoreId: 'c1' });	// The source tab moved one to the right
			strip.tabs.forEach((t, i) => t.index = i);

			sendFrom(source, ['a', 'b']);
			await settled();

			expect(strip.order()).toEqual(['#9', '#1', '#2', 'a', 'b', '#3']);
			expect(strip.api.create.mock.calls.map(([p]) => [p.windowId, p.cookieStoreId, p.openerTabId])).toEqual([[7, 'c2', 2], [7, 'c2', 2]]);
		});

		test('also decides which tab bar "at the end" means', async () => {
			let source = { ...strip.tabs[1] };

			setPrefs({ OpenTabs: run('TABS_OPEN_END') });
			sendFrom(source, ['a']);
			await settled();

			expect(strip.api.query).toHaveBeenCalledWith({ windowId: 7 });
			expect(strip.order()).toEqual(['#1', '#2', '#3', 'a']);
		});

		test('is replaced by the active tab when it was closed', async () => {
			let source = { ...strip.tabs[1] };

			strip.tabs.splice(1, 1);
			Object.assign(strip.tabs[1], { active: true, index: 1 });

			sendFrom(source, ['a']);
			await settled();

			expect(strip.order()).toEqual(['#1', '#3', 'a']);
			expect(errors).toEqual([]);
		});
	});

	test('a failed tab is logged and not retried', async () => {
		failCreate(() => true);

		send(['a']);
		await settled();

		expect(strip.api.create).toHaveBeenCalledTimes(1);
		expect(errors).toHaveLength(1);
	});
});

describe('skipping visited links (SkipVisitedLinks, #475)', () => {
	const source = { id: 2, windowId: 7, cookieStoreId: 'c2', incognito: false };
	const send   = (action, tUrls) => run('onMessage')({ Action: run(action), tUrls }, { tab: source }, () => {});
	const opened = () => strip.api.create.mock.calls.map(([p]) => p.url);
	const settled = async () => { await run('DOMReady'); return run('openUrlsPromiseChain'); };
	let granted;

	beforeEach(() => {
		granted = true;
		browser.permissions = { contains: jest.fn(async () => granted) };
		browser.history     = { getVisits: jest.fn(async ({ url }) => (url.startsWith('seen') ? [{ visitId: '1' }] : [])) };
		browser.windows     = { create: jest.fn(async (props) => ({ id: 50, ...props })), update: jest.fn(async () => ({})) };
		setPrefs({ SkipVisitedLinks: true });
	});

	test('links that are in the browser history are left out, the rest open in order', async () => {
		send('OPEN_URLS_IN_TABS', ['new1', 'seen1', 'new2']);
		await settled();

		expect(opened()).toEqual(['new1', 'new2']);
	});

	test('the same when opening in a new window, or in a window each', async () => {
		send('OPEN_URLS_IN_WINDOW', ['seen1', 'new1', 'new2']);
		send('OPEN_URLS_IN_SEPARATE_WINDOWS', ['new3', 'seen2']);
		await settled();

		expect(browser.windows.create.mock.calls.map(([p]) => p.url).sort()).toEqual(['new1', 'new3']);
		expect(opened()).toEqual(['new2']);
	});

	test('everything opens when the option is off, or the history permission is missing', async () => {
		setPrefs({ SkipVisitedLinks: false });
		send('OPEN_URLS_IN_TABS', ['seen1']);
		await settled();

		setPrefs({ SkipVisitedLinks: true });
		granted = false;
		send('OPEN_URLS_IN_TABS', ['seen2']);
		await settled();

		expect(opened()).toEqual(['seen1', 'seen2']);
		expect(browser.history.getVisits).not.toHaveBeenCalled();
	});

	test('a link whose history cannot be read is opened', async () => {
		browser.history.getVisits.mockRejectedValueOnce(new Error('Invalid url'));

		send('OPEN_URLS_IN_TABS', ['seen1', 'new1']);
		await settled();

		expect(opened()).toEqual(['seen1', 'new1']);
	});

	test('everything opens when the history API is missing although the permission is granted, eg: granted after the background started', async () => {
		delete browser.history;

		send('OPEN_URLS_IN_TABS', ['seen1', 'new1']);
		await settled();

		expect(opened()).toEqual(['seen1', 'new1']);
	});

	test('copying and bookmarking are not affected', async () => {
		browser.bookmarks = { create: jest.fn(async (props) => ({ id: 'f', ...props })) };
		send('COPY_TO_CLIPBOARD', ['seen1']);
		send('BOOKMARK_LINKS_IN_FOLDER', ['seen1']);
		await flush();

		expect(browser.history.getVisits).not.toHaveBeenCalled();
	});
});

describe('install and update handling', () => {
	/** Runs the onInstalled handler against the given prior state and waits for CheckInstallation() to finish */
	async function install(stores = {}) {
		await load({}, stores);

		browser.runtime.onInstalled.addListener.mock.calls[0][0]({});
		await flush();
	}

	const notices = () => browser.notifications.create.mock.calls.map(([, opts]) => opts.title);

	test('records the installed version', async () => {
		await install({ local: { LastInstalledVersion: '3.1.15' } });

		expect(browser.storage.local.data.LastInstalledVersion).toBe('3.1.16');
	});

	test('a new version shows the updated notification', async () => {
		await install({ local: { LastInstalledVersion: '3.1.15' } });

		expect(notices()).toEqual(['Snap Links Updated']);
	});

	test('the same version shows no notification', async () => {
		await install({ local: { LastInstalledVersion: '3.1.16' } });

		expect(notices()).toEqual([]);
	});

	test('the ShowUpdateNotification pref silences update notifications', async () => {
		await install({ local: { LastInstalledVersion: '3.1.15' }, sync: { ShowUpdateNotification: false } });

		expect(notices()).toEqual([]);
	});

	test('a fresh install shows the tutorial notification', async () => {
		await install();

		expect(notices()).toEqual(['Snap Links Installed']);
	});

	test('a fresh install completes without logging an error', async () => {
		let errors = [];
		await load({}, {});
		run('(log) => { console.error = (...args) => log.push(args.join(" ")); }')(errors);

		browser.runtime.onInstalled.addListener.mock.calls[0][0]({});
		await flush();

		expect(errors).toEqual([]);
	});

	test('upgrading from before 3.1.7 copies local preferences to sync and selects sync storage', async () => {
		await install({ local: { LastInstalledVersion: '3.1.6', ScrollRate: 20, ActivateMouseButton: 1 } });

		expect(browser.storage.sync.data).toMatchObject({ ScrollRate: 20, ActivateMouseButton: 1, StorageAPI: 'sync', LastInstalledVersion: '3.1.16' });
	});

	describe('access to all websites (Manifest V3: the user can withdraw it)', () => {
		let allSites;

		/** Fires onInstalled for the reason, with or without access to all websites */
		const installed = async (reason, granted) => {
			allSites = granted;
			browser.permissions               = { contains: jest.fn(async () => allSites) };
			browser.runtime.openOptionsPage = jest.fn(async () => {});
			browser.runtime.onInstalled.addListener.mock.calls[0][0]({ reason });
			await flush();
		};

		test.each(['install', 'update'])('on %s without it, the options page opens to ask for it', async (reason) => {
			await installed(reason, false);

			expect(browser.permissions.contains).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
			expect(browser.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
		});

		test('with it, nothing opens', async () => {
			await installed('update', true);

			expect(browser.runtime.openOptionsPage).not.toHaveBeenCalled();
		});

		test('a browser update does not ask again, the user may have limited Snap Links to some sites', async () => {
			await installed('browser_update', false);

			expect(browser.permissions.contains).not.toHaveBeenCalled();
			expect(browser.runtime.openOptionsPage).not.toHaveBeenCalled();
		});
	});

	test('upgrading from 3.1.7 or later leaves sync storage alone', async () => {
		await install({ local: { LastInstalledVersion: '3.1.7', ScrollRate: 20 } });

		expect(browser.storage.sync.data.ScrollRate).toBeUndefined();
	});
});

describe('FormatLinks (copy formats, #198)', () => {
	const urls   = ['https://a.test/1', 'https://a.test/(2)'],
		titles = ['First <b>&</b> "one"', '[Second]'];
	const format = (constant, eol = '\n', t = titles) => run('FormatLinks')(urls, t, run(constant), eol);

	test.each([
		['COPY_URLS', 'https://a.test/1\nhttps://a.test/(2)'],
		['COPY_TITLES_URLS', 'First <b>&</b> "one"\thttps://a.test/1\n[Second]\thttps://a.test/(2)'],
		['COPY_TITLES', 'First <b>&</b> "one"\n[Second]'],
		['COPY_MARKDOWN', '[First <b>&</b> "one"](https://a.test/1)\n[\\[Second\\]](https://a.test/%282%29)'],
		['COPY_HTML', '<a href="https://a.test/1">First &lt;b&gt;&amp;&lt;/b&gt; &quot;one&quot;</a>\n<a href="https://a.test/(2)">[Second]</a>'],
		['COPY_HTML_LIST', '<ul>\n\t<li><a href="https://a.test/1">First &lt;b&gt;&amp;&lt;/b&gt; &quot;one&quot;</a></li>\n\t<li><a href="https://a.test/(2)">[Second]</a></li>\n</ul>'],
		['COPY_URLS_SPACED', 'https://a.test/1 https://a.test/(2)'],
	])('%s', (constant, expected) => {
		expect(format(constant)).toBe(expected);
	});

	test('uses the given line separator', () => {
		expect(format('COPY_TITLES_URLS', '\r\n')).toBe('First <b>&</b> "one"\thttps://a.test/1\r\n[Second]\thttps://a.test/(2)');
	});

	test('a link without a title is titled by its URL', () => {
		expect(format('COPY_TITLES', '\n', ['', undefined])).toBe('https://a.test/1\nhttps://a.test/(2)');
		expect(run('FormatLinks')(urls, undefined, run('COPY_TITLES'), '\n')).toBe('https://a.test/1\nhttps://a.test/(2)');
	});

	test('an unknown format copies URLs', () => {
		expect(run('FormatLinks')(urls, titles, 'Nonsense', '\n')).toBe('https://a.test/1\nhttps://a.test/(2)');
	});
});

describe('OpenUrlsInWindow (#182)', () => {
	const source = { id: 2, windowId: 7, cookieStoreId: 'c2', incognito: false };
	let windows;

	beforeEach(() => {
		windows = {
			create: jest.fn(async (props) => ({ id: 50, ...props })),
			update: jest.fn(async () => ({})),
		};
		browser.windows = windows;
	});

	const open = (urls, tab = source) => run('OpenUrlsInWindow')(urls, tab);

	test('opens the first link as a new window and the rest as its tabs, in order, in the source tab\'s container', async () => {
		await open(['u1', 'u2', 'u3']);

		expect(windows.create).toHaveBeenCalledWith({ url: 'u1', incognito: false, cookieStoreId: 'c2' });
		expect(strip.api.create.mock.calls.map(([p]) => p)).toEqual([
			{ url: 'u2', active: false, windowId: 50, cookieStoreId: 'c2' },
			{ url: 'u3', active: false, windowId: 50, cookieStoreId: 'c2' },
		]);
	});

	test('a private window opens private', async () => {
		await open(['u1'], { ...source, incognito: true, cookieStoreId: 'firefox-private' });

		expect(windows.create).toHaveBeenCalledWith({ url: 'u1', incognito: true, cookieStoreId: 'firefox-private' });
	});

	test.each([
		[true, 0],
		[false, 1],
	])('SwitchFocusToNewTab=%s → refocuses the source window %i time(s)', async (focusNew, calls) => {
		setPrefs({ SwitchFocusToNewTab: focusNew });

		await open(['u1', 'u2']);

		expect(windows.update).toHaveBeenCalledTimes(calls);
		if(calls)
			expect(windows.update).toHaveBeenCalledWith(7, { focused: true });
	});

	test('NewTabsOpenUnloaded opens the extra tabs discarded', async () => {
		setPrefs({ NewTabsOpenUnloaded: true });

		await open(['u1', 'u2']);

		expect(strip.api.create.mock.calls[0][0].discarded).toBe(true);
	});

	test('without a source tab, uses the active tab', async () => {
		await run('OpenUrlsInWindow')(['u1']);

		expect(strip.api.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
		expect(windows.create).toHaveBeenCalledWith({ url: 'u1', incognito: false, cookieStoreId: 'c2' });
	});

	test('does nothing for no links', async () => {
		await open([]);

		expect(windows.create).not.toHaveBeenCalled();
	});

	describe('failures (as #578, #579 for tabs)', () => {
		let errors;

		beforeEach(() => {
			errors = [];
			run('(log) => { console.error = (...a) => log.push(a); }')(errors);
		});

		/** Makes create() throw for the URLs fail(url) picks */
		const failFor = (mock, fail) => {
			let create = mock.getMockImplementation();
			mock.mockImplementation(async (props) => {
				if(fail(props.url))
					throw new Error(`Cannot open ${props.url}`);
				return create(props);
			});
		};

		test('a failed window request does not block later requests', async () => {
			windows.create.mockRejectedValueOnce(new Error('Window failed'));

			run('onMessage')({ Action: run('OPEN_URLS_IN_WINDOW'), tUrls: ['w1'] }, { tab: source }, () => {});
			run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1'] }, { tab: source }, () => {});
			await run('DOMReady');
			await run('openUrlsPromiseChain');

			expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1']);
			expect(errors).toHaveLength(1);
		});

		test('a link that cannot open as a tab is skipped, and the rest still open', async () => {
			failFor(strip.api.create, url => url === 'bad');

			await open(['u1', 'bad', 'u3']);

			expect(strip.order()).toContain('u3');
			expect(errors[0][0]).toContain('bad');
		});

		test('when the first link cannot open a window, the next one does', async () => {
			failFor(windows.create, url => url === 'bad');

			await open(['bad', 'u2', 'u3']);

			expect(windows.create).toHaveBeenLastCalledWith({ url: 'u2', incognito: false, cookieStoreId: 'c2' });
			expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['u3']);
		});

		test('a closed source window does not stop the rest of the links', async () => {
			setPrefs({ SwitchFocusToNewTab: false });
			windows.update.mockRejectedValueOnce(new Error('Invalid window ID: 7'));

			await open(['u1', 'u2']);

			expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['u2']);
		});
	});

	test('without the windows API (Firefox for Android), the links open as tabs', async () => {
		delete browser.windows;

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
	});

	test('OPEN_URLS_IN_WINDOW messages use the sending tab and share the queue with OPEN_URLS_IN_TABS', async () => {
		setPrefs({ SingleOpenQueue: true });
		run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1'] }, { tab: source }, () => {});
		run('onMessage')({ Action: run('OPEN_URLS_IN_WINDOW'), tUrls: ['w1', 'w2'] }, { tab: { ...source, cookieStoreId: 'c9' } }, () => {});
		await flush();
		await flush();

		expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1', 'w2']);
		expect(windows.create).toHaveBeenCalledWith({ url: 'w1', incognito: false, cookieStoreId: 'c9' });
	});
});

describe('OpenUrlsInSeparateWindows (#576)', () => {
	const source = { id: 2, windowId: 7, cookieStoreId: 'c2', incognito: false };
	let windows, nextWindowId;

	beforeEach(() => {
		nextWindowId = 50;
		windows = {
			create: jest.fn(async (props) => ({ id: nextWindowId++, ...props })),
			update: jest.fn(async () => ({})),
		};
		browser.windows = windows;
	});

	const open = (urls, tab = source) => run('OpenUrlsInSeparateWindows')(urls, tab);

	test('opens one window per link, in order, in the source tab\'s container', async () => {
		await open(['u1', 'u2', 'u3']);

		expect(windows.create.mock.calls.map(([p]) => p)).toEqual([
			{ url: 'u1', incognito: false, cookieStoreId: 'c2' },
			{ url: 'u2', incognito: false, cookieStoreId: 'c2' },
			{ url: 'u3', incognito: false, cookieStoreId: 'c2' },
		]);
	});

	test('a private window opens private', async () => {
		await open(['u1'], { ...source, incognito: true, cookieStoreId: 'firefox-private' });

		expect(windows.create).toHaveBeenCalledWith({ url: 'u1', incognito: true, cookieStoreId: 'firefox-private' });
	});

	test.each([
		[true, 0],
		[false, 1],
	])('SwitchFocusToNewTab=%s → refocuses the source window %i time(s)', async (focusNew, calls) => {
		setPrefs({ SwitchFocusToNewTab: focusNew });

		await open(['u1', 'u2']);

		expect(windows.update).toHaveBeenCalledTimes(calls);
		if(calls)
			expect(windows.update).toHaveBeenCalledWith(7, { focused: true });
	});

	test('without a source tab, uses the active tab', async () => {
		await run('OpenUrlsInSeparateWindows')(['u1']);

		expect(strip.api.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
		expect(windows.create).toHaveBeenCalledWith({ url: 'u1', incognito: false, cookieStoreId: 'c2' });
	});

	test('does nothing for no links', async () => {
		await open([]);

		expect(windows.create).not.toHaveBeenCalled();
		expect(windows.update).not.toHaveBeenCalled();
	});

	describe('failures (as #578, #579 for tabs)', () => {
		let errors;

		beforeEach(() => {
			errors = [];
			run('(log) => { console.error = (...a) => log.push(a); }')(errors);
		});

		/** Makes create() throw for the URLs fail(url) picks */
		const failFor = (mock, fail) => {
			let create = mock.getMockImplementation();
			mock.mockImplementation(async (props) => {
				if(fail(props.url))
					throw new Error(`Cannot open ${props.url}`);
				return create(props);
			});
		};

		test('a failed window request does not block later requests', async () => {
			windows.create.mockRejectedValueOnce(new Error('Window failed'));

			run('onMessage')({ Action: run('OPEN_URLS_IN_SEPARATE_WINDOWS'), tUrls: ['w1'] }, { tab: source }, () => {});
			run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1'] }, { tab: source }, () => {});
			await run('DOMReady');
			await run('openUrlsPromiseChain');

			expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1']);
			expect(errors).toHaveLength(1);
		});

		test('a link that cannot open is skipped, and the rest still open', async () => {
			failFor(windows.create, url => url === 'bad');

			await open(['u1', 'bad', 'u3']);

			expect(windows.create.mock.calls.map(([p]) => p.url)).toEqual(['u1', 'bad', 'u3']);
			expect(errors[0][0]).toContain('bad');
		});

		test('a closed source window does not stop the rest of the links', async () => {
			setPrefs({ SwitchFocusToNewTab: false });
			windows.update.mockRejectedValueOnce(new Error('Invalid window ID: 7'));

			await open(['u1', 'u2']);

			expect(windows.create.mock.calls.map(([p]) => p.url)).toEqual(['u1', 'u2']);
		});
	});

	test('without the windows API (Firefox for Android), the links open as tabs', async () => {
		delete browser.windows;

		await open(['u1', 'u2']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', '#3']);
	});

	test('OPEN_URLS_IN_SEPARATE_WINDOWS messages use the sending tab and share the queue with OPEN_URLS_IN_TABS', async () => {
		run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a1'] }, { tab: source }, () => {});
		run('onMessage')({ Action: run('OPEN_URLS_IN_SEPARATE_WINDOWS'), tUrls: ['w1', 'w2'] }, { tab: { ...source, cookieStoreId: 'c9' } }, () => {});
		await flush();
		await flush();

		expect(strip.api.create.mock.calls.map(([p]) => p.url)).toEqual(['a1']);
		expect(windows.create.mock.calls.map(([p]) => p)).toEqual([
			{ url: 'w1', incognito: false, cookieStoreId: 'c9' },
			{ url: 'w2', incognito: false, cookieStoreId: 'c9' },
		]);
	});
});

describe('FormatLinks (copy formats, #198)', () => {
	const urls   = ['https://a.test/1', 'https://a.test/(2)'],
		titles = ['First <b>&</b> "one"', '[Second]'];
	const format = (constant, eol = '\n', t = titles) => run('FormatLinks')(urls, t, run(constant), eol);

	test.each([
		['COPY_URLS', 'https://a.test/1\nhttps://a.test/(2)'],
		['COPY_TITLES_URLS', 'First <b>&</b> "one"\thttps://a.test/1\n[Second]\thttps://a.test/(2)'],
		['COPY_TITLES', 'First <b>&</b> "one"\n[Second]'],
		['COPY_MARKDOWN', '[First <b>&</b> "one"](https://a.test/1)\n[\\[Second\\]](https://a.test/%282%29)'],
		['COPY_HTML', '<a href="https://a.test/1">First &lt;b&gt;&amp;&lt;/b&gt; &quot;one&quot;</a>\n<a href="https://a.test/(2)">[Second]</a>'],
		['COPY_HTML_LIST', '<ul>\n\t<li><a href="https://a.test/1">First &lt;b&gt;&amp;&lt;/b&gt; &quot;one&quot;</a></li>\n\t<li><a href="https://a.test/(2)">[Second]</a></li>\n</ul>'],
		['COPY_URLS_SPACED', 'https://a.test/1 https://a.test/(2)'],
	])('%s', (constant, expected) => {
		expect(format(constant)).toBe(expected);
	});

	test('uses the given line separator', () => {
		expect(format('COPY_TITLES_URLS', '\r\n')).toBe('First <b>&</b> "one"\thttps://a.test/1\r\n[Second]\thttps://a.test/(2)');
	});

	test('a link without a title is titled by its URL', () => {
		expect(format('COPY_TITLES', '\n', ['', undefined])).toBe('https://a.test/1\nhttps://a.test/(2)');
		expect(run('FormatLinks')(urls, undefined, run('COPY_TITLES'), '\n')).toBe('https://a.test/1\nhttps://a.test/(2)');
	});

	test('an unknown format copies URLs', () => {
		expect(run('FormatLinks')(urls, titles, 'Nonsense', '\n')).toBe('https://a.test/1\nhttps://a.test/(2)');
	});
});

describe('BookmarkLinks (#216)', () => {
	let created, granted;

	beforeEach(() => {
		created = [];
		granted = true;
		browser.permissions = { contains: jest.fn(async () => granted) };
		browser.bookmarks   = {
			create: jest.fn(async (props) => {
				let node = { id: `n${created.length}`, ...props };
				created.push(node);
				return node;
			}),
		};
		browser.runtime.openOptionsPage = jest.fn(async () => {});
	});

	test('creates a "Snap Links <date>" folder holding the links in order, named by their titles or URLs', async () => {
		await run('BookmarkLinks')(['http://a/', 'http://b/'], ['A', '']);

		expect(browser.permissions.contains).toHaveBeenCalledWith({ permissions: ['bookmarks'] });
		expect(created[0]).toEqual({ id: 'n0', title: expect.stringMatching(/^Snap Links \S/) });
		expect(created[0].parentId).toBeUndefined();
		expect(created.slice(1)).toEqual([
			{ id: 'n1', parentId: 'n0', title: 'A', url: 'http://a/' },
			{ id: 'n2', parentId: 'n0', title: 'http://b/', url: 'http://b/' },
		]);
	});

	test('without the permission it opens the options page and creates nothing', async () => {
		granted = false;

		await run('BookmarkLinks')(['http://a/'], ['A']);

		expect(browser.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
		expect(browser.bookmarks.create).not.toHaveBeenCalled();
	});

	test('a link that cannot be bookmarked is skipped, and the rest are still bookmarked', async () => {
		let errors = [], create = browser.bookmarks.create.getMockImplementation();
		run('(log) => { console.error = (...a) => log.push(a); }')(errors);
		browser.bookmarks.create.mockImplementation(async (props) => {
			if(props.url === 'bad:')
				throw new Error('Invalid URL');
			return create(props);
		});

		await run('BookmarkLinks')(['http://a/', 'bad:', 'http://c/'], []);

		expect(created.map(n => n.url)).toEqual([undefined, 'http://a/', 'http://c/']);
		expect(errors[0][0]).toContain('bad:');
	});

	test('BOOKMARK_LINKS_IN_FOLDER messages bookmark the links', async () => {
		run('onMessage')({ Action: run('BOOKMARK_LINKS_IN_FOLDER'), tUrls: ['http://a/'], tTitles: ['A'] }, {}, () => {});
		await flush();

		expect(created.map(n => n.url)).toEqual([undefined, 'http://a/']);
	});
});

/*
 * Firefox runs background.js as an event page (Manifest V3): it unloads the page when idle and loads it again for the next
 * event.  Loading the scripts again into a fresh context, with the same browser, is what that looks like to the code.
 */
describe('the toolbar button turns Snap Links on and off (#612)', () => {
	const click = async () => {
		browser.action.onClicked.addListener.mock.calls[0][0]();
		await flush();
	};
	const badge = () => browser.action.setBadgeText.mock.lastCall[0].text;
	const title = () => browser.action.setTitle.mock.lastCall[0].title;

	/** Loads with real preferences, whose changes the storage mock reports as the browser does */
	const loadStored = async (sync) => {
		await load({}, { sync });
		browser.storage.sync.set.mockImplementation(async (items) => {
			let changes = Object.fromEntries(Object.entries(items).map(([key, newValue]) => [key, { newValue, oldValue: browser.storage.sync.data[key] }]));
			Object.assign(browser.storage.sync.data, items);
			browser.fireStorageChanged(changes, 'sync');
		});
	};

	test('each click switches it, saves that, and shows it on the button', async () => {
		await loadStored({});
		expect(badge()).toBe('');
		expect(title()).toBe('Snap Links is on, click to turn it off');

		await click();
		expect(browser.storage.sync.data.Enabled).toBe(false);
		expect(badge()).toBe('off');
		expect(title()).toBe('Snap Links is off, click to turn it on');

		await click();
		expect(browser.storage.sync.data.Enabled).toBe(true);
		expect(badge()).toBe('');
	});

	test('a start of the background shows the saved state, which the browser forgets when it closes', async () => {
		await loadStored({ Enabled: false });

		expect(badge()).toBe('off');
	});

	test('a click that wakes the page waits for the preferences, so it switches the saved state', async () => {
		let ready;
		await loadStored({ Enabled: false });
		run('(p) => { DOMReady = p; }')(new Promise(resolve => { ready = resolve; }));

		await click();
		expect(browser.storage.sync.data.Enabled).toBe(false);

		ready();
		await flush();
		expect(browser.storage.sync.data.Enabled).toBe(true);
	});
});

describe('event page (Manifest V3)', () => {
	const contextGlobals = { navigator: { clipboard: { writeText: jest.fn() } }, chrome: { runtime: { PlatformOs: { WIN: 'win' } } } };

	/** Loads background.js again with the same browser, as a woken event page, and waits until it is ready */
	const reload = async ({ storedPrefs = false, ...globals } = {}) => {
		({ run } = loadScripts(Scripts, browser, { ...contextGlobals, ...globals }));
		await run('DOMReady');
		if(!storedPrefs)
			setPrefs();
	};

	/** A storage.session stand-in that outlives the page loads of a test, as the real one does */
	const makeSession = () => {
		let data = {};
		return {
			data,
			get: jest.fn(async (key) => (key in data ? { [key]: data[key] } : {})),
			set: jest.fn(async (items) => { Object.assign(data, items); }),
		};
	};

	test('adds its listeners while the script runs, before Prefs have loaded, so that their events wake the page', () => {
		let storageListeners = jest.spyOn(browser.storage.onChanged, 'addListener');
		for(let event of [browser.runtime.onMessage, browser.runtime.onInstalled, browser.runtime.onStartup, browser.notifications.onClicked, browser.action.onClicked])
			event.addListener.mockClear();
		browser.storage.local.get = jest.fn(() => new Promise(() => {}));	// Prefs never finish loading

		({ run } = loadScripts(Scripts, browser, contextGlobals));

		expect(browser.runtime.onMessage.addListener).toHaveBeenCalledWith(run('onMessage'));
		expect(browser.runtime.onInstalled.addListener).toHaveBeenCalledTimes(1);
		expect(browser.notifications.onClicked.addListener).toHaveBeenCalledWith(run('onNotificationClicked'));
		expect(browser.action.onClicked.addListener).toHaveBeenCalledWith(run('onToolbarButtonClicked'));
		expect(browser.runtime.onStartup.addListener).toHaveBeenCalledTimes(1);
		expect(storageListeners).toHaveBeenCalledTimes(1);
	});

	test('a message that wakes the page is carried out once Prefs have loaded, with the stored Prefs', async () => {
		let release, get = browser.storage.local.get;
		browser.storage.local.get = jest.fn(key => new Promise(resolve => { release = () => resolve(get(key)); }));
		Object.assign(browser.storage.sync.data, { OpenTabs: run('TABS_OPEN_END'), NewTabDelayMS: 0 });

		({ run } = loadScripts(Scripts, browser, contextGlobals));
		run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['u1', 'u2'] }, {}, () => {});
		await flush();

		expect(strip.api.create).not.toHaveBeenCalled();

		release();
		await run('DOMReady');
		await run('openUrlsPromiseChain');

		expect(strip.order()).toEqual(['#1', '#2', '#3', 'u1', 'u2']);	// TABS_OPEN_END, not the default TABS_OPEN_NATURAL
	});

	test('TABS_OPEN_NATURAL still continues after the tab it last opened when the page was unloaded in between', async () => {
		browser.storage.session = makeSession();
		await reload();

		await run('OpenUrlsInTabs')(['u1', 'u2']);
		await reload();
		await run('OpenUrlsInTabs')(['u3']);

		expect(strip.order()).toEqual(['#1', '#2', 'u1', 'u2', 'u3', '#3']);
		expect(browser.storage.session.data).toEqual({ 'TabStack.2': [102, 101, 100] });
	});

	test('a notification clicked after the page was unloaded still opens its page', async () => {
		browser.storage.local.data.LastInstalledVersion = '3.1.15';
		await reload({ storedPrefs: true });
		browser.runtime.onInstalled.addListener.mock.calls.at(-1)[0]({ reason: 'update' });
		await flush();

		let [[id]] = browser.notifications.create.mock.calls;
		await reload();
		browser.notifications.onClicked.addListener.mock.calls.at(-1)[0](id);

		expect(strip.api.create).toHaveBeenCalledWith({ url: 'https://cpriest.github.io/SnapLinksPlus/#/Updated', active: true });
	});

	test('a click on a notification that is not ours does nothing', async () => {
		run('onNotificationClicked')('another-notification');

		expect(strip.api.create).not.toHaveBeenCalled();
	});

	test('while links are queued to open, an API call every KEEP_AWAKE_MS keeps the page loaded, and stops once they have', async () => {
		let timers = [], cleared = [];
		await reload({
			setInterval:   (fn, ms) => timers.push({ fn, ms }),
			clearInterval: (id) => cleared.push(id),
		});
		setPrefs({ SingleOpenQueue: true });
		let getPlatformInfo = jest.spyOn(browser.runtime, 'getPlatformInfo');

		run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['a'] }, {}, () => {});
		run('onMessage')({ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['b'] }, {}, () => {});
		await run('DOMReady');

		expect(timers.map(t => t.ms)).toEqual([run('KEEP_AWAKE_MS')]);	// One timer for the whole queue
		timers[0].fn();
		expect(getPlatformInfo).toHaveBeenCalledTimes(1);

		await run('openUrlsPromiseChain');
		expect(cleared).toEqual([1]);
		expect(strip.order()).toEqual(['#1', '#2', 'a', 'b', '#3']);
	});
});
