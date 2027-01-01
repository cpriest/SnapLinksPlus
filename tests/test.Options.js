/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "moz-extension://snaplinks/src/html/options.html"}
 *
 * Loads the real options.html markup and the real Options.js / StoragePrefs / globals.
 */
'use strict';

/* global test, expect, describe, beforeEach, afterEach, jest, require */

const fs   = require('fs');
const path = require('path');

const { loadScriptsInDom, makeBrowser } = require('./_support/loadScripts');
const { trackListeners }                = require('./_support/dom');

const OptionsHtml = fs.readFileSync(path.resolve(__dirname, '../src/html/options.html'), 'utf8');
const BodyHtml    = OptionsHtml.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];

let run, browser, cleanup;

const el      = (id) => document.getElementById(id);
const flush   = async () => { jest.advanceTimersByTime(250); await jest.runAllTicks(); await Promise.resolve(); await Promise.resolve(); };
const stored  = () => browser.storage.sync.data;
const change  = (node, type = 'change') => node.dispatchEvent(new Event(type, { bubbles: true }));

async function load(sync = {}, extraApis = {}, local = {}) {
	document.body.innerHTML = BodyHtml;
	browser                 = Object.assign(makeBrowser({ sync, local }), extraApis);
	({ run } = loadScriptsInDom(['StoragePrefs.js', 'globals.js', 'lib/Options.js'], browser));
	await run('DOMReady');
	await Promise.resolve();
	await Promise.resolve();
}

beforeEach(() => {
	jest.useFakeTimers();
	cleanup = trackListeners();
});

afterEach(() => {
	cleanup();
	jest.useRealTimers();
});

describe('theme', () => {
	const Style = OptionsHtml.match(/<style>([\s\S]*?)<\/style>/)[1];

	test('follows the light or dark theme of the browser: the default colors of the page and its controls come from color-scheme', () => {
		expect(Style).toMatch(/:root\s*\{[^}]*color-scheme:\s*light dark/);
	});

	test('the permission notes have dark theme colors, so they do not glare on a dark page', () => {
		expect(Style).toMatch(/@media \(prefers-color-scheme: dark\)\s*\{[^@]*#SitesPermission/);
	});

	test('HTML and BODY are blocks: Chrome sizes its options dialog to the preferred width of the page, which a flex layout reports as its 400px minimum', () => {
		expect(Style).not.toMatch(/(HTML|BODY)[^{]*\{[^}]*display:\s*flex/i);
	});

	test('Edge has no minimum width: its options dialog has a fixed width, so the lines wrap instead of scrolling sideways', () => {
		expect(Style).toMatch(/HTML\.Edge BODY\s*\{[^}]*min-width:\s*0/);
		expect(Style).toMatch(/TEXTAREA[^{]*\{[^}]*max-width:\s*100%/);
	});

	test('the page is marked with its browser, for the styles that match the options page around it', async () => {
		await load();

		expect(document.documentElement.classList.contains('Firefox')).toBe(true);
	});
});

describe('markup matches the code', () => {
	const controls = () => Array.from(document.querySelectorAll('input[id], select[id], textarea[id], details[id], button.Key'));

	beforeEach(() => load());

	test('every id is used once: a second element with an id is never bound, its changes are not saved', () => {
		let ids = Array.from(document.querySelectorAll('[id]'), el => el.id);

		expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
	});

	test('every control id is a preference with a default', () => {
		let defaults = Object.keys(run('DefaultPrefs'));

		expect(controls().map(c => c.id).filter(id => !defaults.includes(id))).toEqual([]);
	});

	test.each([
		['ActivateMouseButton', { 'Left Click': 'LMB', 'Middle Click': 'MMB', 'Right Click': 'RMB' }],
	])('%s options carry the matching mouse button constants', (id, names) => {
		let values = Array.from(el(id).options).map(o => [o.textContent.trim(), Number(o.value)]);

		for(let [label, constant] of Object.entries(names))
			expect(values).toContainEqual([label, run(constant)]);
	});

	test('ActivateModifiers options are every combination of CTRL, ALT and SHIFT', () => {
		let values = Array.from(el('ActivateModifiers').options).map(o => Number(o.value)).sort();

		expect(values).toEqual([run('NONE'), run('CTRL'), run('ALT'), run('CTRL | ALT'), run('SHIFT'), run('CTRL | SHIFT'), run('ALT | SHIFT'), run('CTRL | ALT | SHIFT')].sort());
	});

	test('DefaultAction options are OPEN_LINKS, COPY_LINKS, OPEN_IN_WINDOW, BOOKMARK_LINKS and OPEN_IN_SEPARATE_WINDOWS', () => {
		let expected = [run('OPEN_LINKS'), run('COPY_LINKS'), run('OPEN_IN_WINDOW'), run('BOOKMARK_LINKS'), run('OPEN_IN_SEPARATE_WINDOWS')];
		expect(Array.from(el('DefaultAction').options).map(o => Number(o.value)).sort()).toEqual(expected.sort());
	});

	test('OpenTabs options are the three TABS_OPEN_* constants', () => {
		expect(Array.from(el('OpenTabs').options).map(o => o.value).sort()).toEqual([run('TABS_OPEN_END'), run('TABS_OPEN_RIGHT'), run('TABS_OPEN_NATURAL')].sort());
	});

	test('CopyFormat options are the COPY_* constants', () => {
		expect(Array.from(el('CopyFormat').options).map(o => o.value).sort())
			.toEqual(['COPY_URLS', 'COPY_TITLES_URLS', 'COPY_TITLES', 'COPY_MARKDOWN', 'COPY_HTML', 'COPY_HTML_LIST', 'COPY_URLS_SPACED'].map(c => run(c)).sort());
	});

	test('StorageAPI is a checkbox for the local storage area, unchecked for sync', () => {
		expect(el('StorageAPI').type).toBe('checkbox');
		expect([el('StorageAPI').dataset.checked, el('StorageAPI').dataset.unchecked]).toEqual(['local', 'sync']);
		expect(el('StorageAPI').closest('label').textContent).toContain('Use local storage for preferences');
	});
});

describe('showing preferences', () => {
	test('controls show the defaults when nothing is stored', async () => {
		await load();

		expect(el('ShowNumberOfLinks').checked).toBe(true);
		expect(el('ActivateMouseButton').value).toBe(String(run('RMB')));
		expect(el('OpenTabs').value).toBe(run('TABS_OPEN_NATURAL'));
		expect(el('Activation_Min').value).toBe('5');
		expect(el('DevMode').checked).toBe(false);
	});

	test('"Use local storage for preferences" is checked when the settings are in local storage', async () => {
		await load({}, {}, { StorageAPI: 'local' });

		expect(el('StorageAPI').checked).toBe(true);
	});

	test('stored values override the defaults, for every control type', async () => {
		await load({ ShowNumberOfLinks: false, ActivateMouseButton: 4, Activation_Min: 12, UI_AdvancedOptions_Section: true });

		expect(el('ShowNumberOfLinks').checked).toBe(false);
		expect(el('ActivateMouseButton').value).toBe('4');
		expect(el('Activation_Min').value).toBe('12');
		expect(el('UI_AdvancedOptions_Section').open).toBe(true);
	});
});

describe('saving preferences', () => {
	beforeEach(() => load());

	test('a checkbox change is saved after the 250ms throttle', async () => {
		el('SwitchFocusToNewTab').checked = false;
		change(el('SwitchFocusToNewTab'));

		expect(stored().SwitchFocusToNewTab).toBeUndefined();
		await flush();

		expect(stored().SwitchFocusToNewTab).toBe(false);
	});

	test('a select change is saved', async () => {
		el('OpenTabs').value = run('TABS_OPEN_END');
		change(el('OpenTabs'));
		await flush();

		expect(stored().OpenTabs).toBe(run('TABS_OPEN_END'));
	});

	describe('a key: a click waits for the next key press, which is saved', () => {
		const press = (id, key, init = {}) => {
			let e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init });
			el(id).dispatchEvent(e);
			return e;
		};

		test.each([['SwitchGroupKey', 'X'], ['AddGroupKey', 'Z']])('%s: click, press q, and it is q', async (id, shown) => {
			expect(el(id).textContent).toBe(shown);

			el(id).click();
			expect(el(id).textContent).toBe('Press a key…');
			expect(el(id).classList.contains('recording')).toBe(true);

			expect(press(id, 'Q', { shiftKey: true }).defaultPrevented).toBe(true);
			expect(el(id).textContent).toBe('Q');
			expect(el(id).classList.contains('recording')).toBe(false);

			await flush();
			expect(stored()[id]).toBe('q');
		});

		test.each(['Backspace', 'Delete'])('%s turns the key off, waiting for a key or not', async (key) => {
			el('AddGroupKey').click();
			press('AddGroupKey', key);
			press('SwitchGroupKey', key);
			await flush();

			expect([el('AddGroupKey').textContent, el('SwitchGroupKey').textContent]).toEqual(['None', 'None']);
			expect([stored().AddGroupKey, stored().SwitchGroupKey]).toEqual(['', '']);
		});

		test('Escape, or leaving the button, keeps the key', async () => {
			el('SwitchGroupKey').click();
			press('SwitchGroupKey', 'Escape');
			expect(el('SwitchGroupKey').textContent).toBe('X');

			el('SwitchGroupKey').click();
			el('SwitchGroupKey').dispatchEvent(new Event('blur'));
			expect(el('SwitchGroupKey').textContent).toBe('X');
			press('SwitchGroupKey', 'q');
			await flush();

			expect(stored().SwitchGroupKey).toBeUndefined();
		});

		test('keys without a character, and the held Enter or Space that started it, are not taken', () => {
			el('SwitchGroupKey').click();

			expect(['Shift', 'F5', 'ArrowDown', 'Enter'].map(key => press('SwitchGroupKey', key).defaultPrevented)).toEqual([true, true, true, true]);
			expect(press('SwitchGroupKey', ' ', { repeat: true }).defaultPrevented).toBe(true);
			expect(el('SwitchGroupKey').textContent).toBe('Press a key…');
		});

		test('Tab and the shortcuts of the browser are left alone', () => {
			el('SwitchGroupKey').click();

			expect(press('SwitchGroupKey', 'Tab').defaultPrevented).toBe(false);
			expect(press('SwitchGroupKey', 'w', { ctrlKey: true }).defaultPrevented).toBe(false);
			expect(el('SwitchGroupKey').textContent).toBe('Press a key…');
		});

		test('a space is shown by its name', () => {
			el('SwitchGroupKey').click();
			press('SwitchGroupKey', ' ');

			expect(el('SwitchGroupKey').textContent).toBe('Space');
		});

		test('the same key for both shows a warning, until one of them is changed or turned off', () => {
			expect(el('SameKeyNote').hidden).toBe(true);

			el('AddGroupKey').click();
			press('AddGroupKey', 'x');
			expect(el('SameKeyNote').hidden).toBe(false);

			press('SwitchGroupKey', 'Backspace');
			expect(el('SameKeyNote').hidden).toBe(true);

			press('AddGroupKey', 'Backspace');
			expect(el('SameKeyNote').hidden).toBe(true);
		});
	});

	test('a checkbox with data-checked/data-unchecked saves those values: checking "Use local storage" moves the settings to local', async () => {
		expect(el('StorageAPI').checked).toBe(false);

		el('StorageAPI').checked = true;
		change(el('StorageAPI'));
		await flush();
		await Promise.resolve();

		expect(browser.storage.local.data.StorageAPI).toBe('local');
	});

	test('typing in a text field saves the final value only', async () => {
		for(let v of ['1', '12', '123']) {
			el('NewTabDelayMS').value = v;
			change(el('NewTabDelayMS'), 'input');
			jest.advanceTimersByTime(100);
		}
		await flush();

		expect(browser.storage.sync.set.mock.calls.filter(([o]) => 'NewTabDelayMS' in o)).toHaveLength(1);
		expect(stored().NewTabDelayMS).toBe('123');
	});

	test('the DisabledSites textarea saves its lines', async () => {
		el('DisabledSites').value = 'example.com\nexample.org/forum';
		change(el('DisabledSites'), 'input');
		await flush();

		expect(stored().DisabledSites).toBe('example.com\nexample.org/forum');
	});

	test('toggling a details section is remembered', async () => {
		el('UI_AdvancedOptions_Section').open = true;
		change(el('UI_AdvancedOptions_Section'), 'toggle');
		await flush();

		expect(stored().UI_AdvancedOptions_Section).toBe(true);
	});
});

describe('colors', () => {
	test('the color pickers show the default colors when nothing is stored', async () => {
		await load();

		expect(el('SelectionRectColor').value).toBe('#009900');
		expect(el('HighlightColor').value).toBe('#ff0000');
	});

	test('a picked color is saved', async () => {
		await load();

		el('SelectionRectColor').value = '#ff8800';
		change(el('SelectionRectColor'), 'input');
		await flush();

		expect(stored().SelectionRectColor).toBe('#ff8800');
	});

	test('Default colors puts both default colors back, and saves them', async () => {
		await load({ SelectionRectColor: '#ff0000', HighlightColor: '#0000ff' });
		expect(el('SelectionRectColor').value).toBe('#ff0000');

		el('ResetColors').click();
		await flush();

		expect([el('SelectionRectColor').value, el('HighlightColor').value]).toEqual(['#009900', '#ff0000']);
		expect(stored()).toMatchObject({ SelectionRectColor: '#009900', HighlightColor: '#ff0000' });
	});

	test('Use legacy colors puts the colors of 3.2.1 and earlier back, and saves them', async () => {
		await load();

		el('LegacyColors').click();
		await flush();

		expect([el('SelectionRectColor').value, el('HighlightColor').value]).toEqual(['#00c800', '#00ff00']);
		expect(stored()).toMatchObject({ SelectionRectColor: '#00c800', HighlightColor: '#00ff00' });
	});
});

describe('developer options', () => {
	test('are disabled until Dev Mode is on, and follow the checkbox', async () => {
		await load();
		expect(el('DevMode_Options').disabled).toBe(true);

		el('DevMode').checked = true;
		change(el('DevMode'));
		expect(el('DevMode_Options').disabled).toBe(false);

		el('DevMode').checked = false;
		change(el('DevMode'));
		expect(el('DevMode_Options').disabled).toBe(true);
	});

	test('start enabled when Dev Mode is already stored on', async () => {
		await load({ DevMode: true });

		expect(el('DevMode_Options').disabled).toBe(false);
	});
});

describe('browser-specific options', () => {
	test('Firefox-only options stay enabled in Firefox', async () => {
		await load();

		expect(el('NewTabsOpenUnloaded').disabled).toBe(false);
		expect(el('NewTabsOpenUnloaded').closest('label').classList.contains('disabled')).toBe(false);
	});
});

describe('constructing Options', () => {
	test('refuses a missing or non-StoragePrefs argument', async () => {
		await load();
		let Options = run('Options');

		expect(() => new Options()).toThrow('No configuration given to Options');
		expect(() => new Options({})).toThrow('No configuration given to Options');
	});
});

describe('bookmarks permission (#216)', () => {
	let granted;
	const permissions = () => ({
		contains: jest.fn(async () => granted),
		request:  jest.fn(async () => (granted = true)),
	});
	const settle = async () => { for(let i = 0; i < 5; i++) await Promise.resolve(); };

	beforeEach(() => { granted = false; });

	test('the Allow note is hidden while bookmarking is not the default action', async () => {
		await load({}, { permissions: permissions() });
		await settle();

		expect(el('BookmarkPermission').hidden).toBe(true);
	});

	test('the Allow note shows when bookmarking is the default action and the permission is missing', async () => {
		await load({ DefaultAction: 4 }, { permissions: permissions() });
		await settle();

		expect(el('BookmarkPermission').hidden).toBe(false);
	});

	test('the Allow note stays hidden when the permission was already granted', async () => {
		granted = true;
		await load({ DefaultAction: 4 }, { permissions: permissions() });
		await settle();

		expect(el('BookmarkPermission').hidden).toBe(true);
	});

	/** Chooses bookmarking in the Default Action select, as a user would */
	const chooseBookmarking = async () => {
		el('DefaultAction').value = String(run('BOOKMARK_LINKS'));
		change(el('DefaultAction'));
		await settle();
		await flush();
	};

	test('choosing bookmarking asks for the permission at once, and no Allow note shows once it is granted', async () => {
		await load({}, { permissions: permissions() });
		await settle();

		await chooseBookmarking();

		expect(browser.permissions.request).toHaveBeenCalledWith({ permissions: ['bookmarks'] });
		expect(el('BookmarkPermission').hidden).toBe(true);
		expect(stored().DefaultAction).toBe(String(run('BOOKMARK_LINKS')));
	});

	test('refusing the permission puts the previous default action back, and saves it', async () => {
		let apis = permissions();
		apis.request = jest.fn(async () => false);
		await load({ DefaultAction: run('COPY_LINKS') }, { permissions: apis });
		await settle();

		await chooseBookmarking();

		expect(el('DefaultAction').value).toBe(String(run('COPY_LINKS')));
		expect(stored().DefaultAction).toBe(String(run('COPY_LINKS')));
		expect(el('BookmarkPermission').hidden).toBe(true);
	});

	test('when the browser rejects the request (not user input), the Allow note is the fallback', async () => {
		let apis = permissions(), request = apis.request;
		apis.request = jest.fn().mockRejectedValueOnce(new Error('permissions.request may only be called from a user input handler')).mockImplementation(request);
		await load({}, { permissions: apis });
		await settle();

		await chooseBookmarking();
		expect(el('DefaultAction').value).toBe(String(run('BOOKMARK_LINKS')));
		expect(el('BookmarkPermission').hidden).toBe(false);

		el('GrantBookmarkPermission').click();
		await settle();

		expect(el('BookmarkPermission').hidden).toBe(true);
	});

});

describe('history permission for skipping visited links (#475)', () => {
	let granted;
	const permissions = () => ({
		contains: jest.fn(async () => granted),
		request:  jest.fn(async () => (granted = true)),
	});
	const settle = async () => { for(let i = 0; i < 5; i++) await Promise.resolve(); };

	beforeEach(() => { granted = false; });

	/** Ticks the checkbox, as a user would */
	const tick = async () => {
		el('SkipVisitedLinks').checked = true;
		change(el('SkipVisitedLinks'));
		await settle();
		await flush();
	};

	test('turning it on asks for the permission at once, and saves it once granted', async () => {
		await load({}, { permissions: permissions() });
		await settle();

		await tick();

		expect(browser.permissions.request).toHaveBeenCalledWith({ permissions: ['history'] });
		expect(el('HistoryPermission').hidden).toBe(true);
		expect(stored().SkipVisitedLinks).toBe(true);
	});

	test('refusing the permission unticks it again, and saves it off', async () => {
		let apis = permissions();
		apis.request = jest.fn(async () => false);
		await load({}, { permissions: apis });
		await settle();

		await tick();

		expect(el('SkipVisitedLinks').checked).toBe(false);
		expect(stored().SkipVisitedLinks).toBe(false);
		expect(el('HistoryPermission').hidden).toBe(true);
	});

	test('the Allow note shows while it is on and the permission is missing, eg: withdrawn in about:addons', async () => {
		await load({ SkipVisitedLinks: true }, { permissions: permissions() });
		await settle();

		expect(el('HistoryPermission').hidden).toBe(false);

		el('GrantHistoryPermission').click();
		await settle();

		expect(browser.permissions.request).toHaveBeenCalledWith({ permissions: ['history'] });
		expect(el('HistoryPermission').hidden).toBe(true);
	});

	test('the note follows a permission removed or granted elsewhere while the page is open (eg: about:addons)', async () => {
		let listeners = [], apis = { ...permissions(), onAdded: { addListener: fn => listeners.push(fn) }, onRemoved: { addListener: fn => listeners.push(fn) } };
		granted = true;
		await load({ SkipVisitedLinks: true }, { permissions: apis });
		await settle();
		expect(el('HistoryPermission').hidden).toBe(true);

		granted = false;
		listeners.forEach(fn => fn({ permissions: ['history'] }));
		await settle();
		expect(el('HistoryPermission').hidden).toBe(false);

		granted = true;
		listeners.forEach(fn => fn({ permissions: ['history'] }));
		await settle();
		expect(el('HistoryPermission').hidden).toBe(true);
	});

	test('turning it off asks for nothing', async () => {
		granted = true;
		await load({ SkipVisitedLinks: true }, { permissions: permissions() });
		await settle();

		el('SkipVisitedLinks').checked = false;
		change(el('SkipVisitedLinks'));
		await settle();
		await flush();

		expect(browser.permissions.request).not.toHaveBeenCalled();
		expect(stored().SkipVisitedLinks).toBe(false);
	});
});

describe('turning Snap Links on and off (#612)', () => {
	const settle = async () => { for(let i = 0; i < 8; i++) await Promise.resolve(); };
	const commands = (shortcut) => ({
		getAll:               jest.fn(async () => [{ name: '_execute_action', shortcut }]),
		openShortcutSettings: jest.fn(async () => {}),
	});

	test('no note while it is on', async () => {
		await load();
		await settle();

		expect(el('TurnedOff').hidden).toBe(true);
	});

	test('while it is off a note says so, and its button turns it on', async () => {
		await load({ Enabled: false });
		await settle();
		expect(el('TurnedOff').hidden).toBe(false);

		el('TurnOn').click();
		await settle();
		expect(stored().Enabled).toBe(true);

		browser.fireStorageChanged({ Enabled: { newValue: true, oldValue: false } }, 'sync');
		expect(el('TurnedOff').hidden).toBe(true);
	});

	test('the note follows the toolbar button', async () => {
		await load();
		await settle();

		browser.fireStorageChanged({ Enabled: { newValue: false } }, 'sync');
		expect(el('TurnedOff').hidden).toBe(false);
	});

	test('shows the shortcut, and a new one on coming back from the browser\'s shortcuts page', async () => {
		await load({}, { commands: commands('') });
		await settle();
		expect(el('ToggleShortcutKeys').textContent).toBe('not set');

		el('ChangeToggleShortcut').click();
		expect(browser.commands.openShortcutSettings).toHaveBeenCalledTimes(1);

		browser.commands.getAll.mockResolvedValue([{ name: '_execute_action', shortcut: 'Alt+Shift+S' }]);
		window.dispatchEvent(new Event('focus'));
		await settle();
		expect(el('ToggleShortcutKeys').textContent).toBe('Alt+Shift+S');
	});

	test('a browser without shortcuts (Firefox for Android) shows no shortcut line', async () => {
		await load();
		await settle();

		expect(el('ToggleShortcut').hidden).toBe(true);
	});
});

describe('access to all websites (Manifest V3)', () => {
	let allSites, onAdded;
	const permissions = () => ({
		contains:  jest.fn(async (perm) => (perm.origins ? allSites : true)),
		request:   jest.fn(async () => (allSites = true)),
		onAdded:   { addListener: (fn) => { onAdded = fn; } },
		onRemoved: { addListener: jest.fn() },
	});
	const settle = async () => { for(let i = 0; i < 5; i++) await Promise.resolve(); };

	test('no note while Snap Links may run on all websites', async () => {
		allSites = true;
		await load({}, { permissions: permissions() });
		await settle();

		expect(browser.permissions.contains).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
		expect(el('SitesPermission').hidden).toBe(true);
	});

	test('without it, the Allow button asks for it and the note goes away once granted', async () => {
		allSites = false;
		await load({}, { permissions: permissions() });
		await settle();

		expect(el('SitesPermission').hidden).toBe(false);

		el('GrantSitesPermission').click();
		await settle();

		expect(browser.permissions.request).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
		expect(el('SitesPermission').hidden).toBe(true);
	});

	test('the note follows a permission granted elsewhere (eg: about:addons)', async () => {
		allSites = false;
		await load({}, { permissions: permissions() });
		await settle();

		allSites = true;
		onAdded({ origins: ['<all_urls>'] });
		await settle();

		expect(el('SitesPermission').hidden).toBe(true);
	});
});
