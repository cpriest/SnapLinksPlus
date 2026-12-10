/**
 * @jest-environment jsdom
 *
 * Drives the whole content-script stack (every script in manifest order) with synthetic mouse events:
 * EventHandler → SelectionRect → ElementIndexer → CategorizedCollection → SvgOverlay → ActionMgr.
 */
'use strict';

/* global test, expect, describe, beforeEach, afterEach, jest, require */

const { loadScriptsInDom, makeBrowser }                                           = require('./_support/loadScripts');
const { place, build, setDocumentSize, stubEmptyLayout, stubHitTesting, trackListeners } = require('./_support/dom');

const Scripts = [
	'StoragePrefs.js', 'CSP.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/SelectionRect.js', 'content-scripts/ElementIndexer.js',
	'content-scripts/SvgOverlay.js', 'content-scripts/CategorizedCollection.js', 'content-scripts/ActionMgr.js', 'content-scripts/EventHandler.js',
];

const LMB = 1, RMB = 2;

/**
 * Page layout (client == document coordinates, the page is not scrolled):
 *   a, b  links in the upper band         c  link far below        cb1..cb3  checkboxes in the middle band
 */
const Layout = {
	a:   [100, 100, 130, 200],
	b:   [100, 300, 130, 400],
	c:   [600, 100, 630, 200],
	cb1: [300, 100, 320, 120],
	cb2: [300, 150, 320, 170],
	cb3: [300, 200, 320, 220],
};

let run, browser, els, cleanup;

const mouse = (type, init = {}, target = document.body) => {
	let e = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(e);
	return e;
};

const down = (x, y, init = {}) => mouse('mousedown', { buttons: RMB, button: 2, clientX: x, clientY: y, ...init });
const move = (x, y, init = {}) => { mouse('mousemove', { buttons: RMB, clientX: x, clientY: y, ...init }); jest.advanceTimersByTime(30); };
const up   = (x, y, init = {}) => mouse('mouseup', { clientX: x, clientY: y, ...init });
const key  = (k, init = {}) => {
	let e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init });
	document.body.dispatchEvent(e);
	return e;
};

/** A complete right-button drag from one corner to another */
const drag = (from, to, upInit = {}) => { down(...from); move(...to); return up(...to, upInit); };

const container = () => document.querySelector('.SnapLinksContainer');
/** Action messages sent to the background, without the context menu recovery handshake (#580) */
const sent      = () => browser.runtime.sendMessage.mock.calls.map(([msg]) => msg).filter(msg => !/ContextMenu/.test(msg.Action));

/**
 * @param {object}  [stores]      Starting storage contents, see makeBrowser()
 * @param {boolean} [recovery]    Turn on Linux context menu drag recovery (#580), as the background does on Linux
 */
async function load(stores, recovery = false) {
	browser = makeBrowser(stores);
	if(recovery)
		browser.runtime.sendMessage.mockImplementation(async msg => msg.Action === 'GetContextMenuDragRecovery' || undefined);
	({ run } = loadScriptsInDom(Scripts, browser));
	await run('DOMReady');
	await run('SnapLinks.ContextMenuRecoveryReady');
}

beforeEach(async () => {
	jest.useFakeTimers();
	cleanup = trackListeners();
	stubEmptyLayout();
	window.scrollBy = jest.fn();

	document.head.innerHTML = '';
	els = build(`
		<a id="a" href="http://x.test/a">a</a><a id="b" href="http://x.test/b">b</a><a id="c" href="http://x.test/c">c</a>
		<input id="cb1" type="checkbox"><input id="cb2" type="checkbox"><input id="cb3" type="checkbox">`);
	Object.entries(Layout).forEach(([id, rect]) => place(els[id], rect));
	setDocumentSize(1000, 1000);
	stubHitTesting(Layout, els);

	await load();
});

afterEach(() => {
	cleanup();
	jest.useRealTimers();
	// Undo sizes and modes faked by a test, the jsdom document is shared
	delete document.body.clientHeight;
	delete document.documentElement.clientHeight;
	delete document.compatMode;
});

describe('activation', () => {
	test('a right-button drag over links opens them, once each', () => {
		drag([50, 50], [450, 200]);

		expect(sent()).toEqual([{ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['http://x.test/a', 'http://x.test/b'] }]);
	});

	test('the action is sent synchronously inside the mouseup handler (browsers refuse tab/clipboard actions otherwise)', () => {
		down(50, 50);
		move(450, 200);

		mouse('mouseup', { clientX: 450, clientY: 200 });

		expect(sent()).toHaveLength(1);
	});

	test('the left button does not start a drag', () => {
		down(50, 50, { buttons: LMB, button: 0 });
		move(450, 200, { buttons: LMB });
		up(450, 200);

		expect(container()).toBeNull();
		expect(sent()).toEqual([]);
	});

	test('a modifier that is not configured prevents activation', () => {
		down(50, 50, { ctrlKey: true });
		move(450, 200);
		up(450, 200);

		expect(sent()).toEqual([]);
	});

	test('the configured mouse button and modifier activate (ActivateMouseButton / ActivateModifiers prefs)', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { ActivateMouseButton: LMB, ActivateModifiers: 4 } });

		down(50, 50, { buttons: LMB, button: 0, shiftKey: true });
		move(450, 200, { buttons: LMB, shiftKey: true });
		up(450, 200);

		expect(sent()).toHaveLength(1);
	});

	test('mousedown calls preventDefault only when it starts a drag', () => {
		expect(down(50, 50).defaultPrevented).toBe(true);
		up(50, 50);
		expect(down(50, 50, { buttons: LMB }).defaultPrevented).toBe(false);
	});
});

describe('during the drag', () => {
	test('the lasso is shown with the count of distinct links inside it', () => {
		down(50, 50);
		move(450, 200);

		expect(container()).not.toBeNull();
		expect(container().style.display).toBe('');
		expect(container().querySelector('.SL_SelectionLabel').innerHTML).toBe('2 Links');
	});

	test('links are highlighted with one SVG rect each, and only those inside the lasso', () => {
		down(50, 50);
		move(450, 200);

		expect(container().querySelectorAll('rect.ActOn')).toHaveLength(2);

		move(250, 200);

		expect(Array.from(container().querySelectorAll('rect.ActOn')).filter(r => r.style.display !== 'none')).toHaveLength(1);
		expect(container().querySelector('.SL_SelectionLabel').innerHTML).toBe('1 Links');
	});

	test('the lasso and the highlights are styled through element.style, which a page CSP cannot block (#527)', () => {
		// With a CSP such as `style-src 'self'`, Firefox drops a <style> element and style attributes that come from markup or
		// setAttribute(): the lasso lost its outline and position and its counter ended up in the top-left corner.
		let setAttribute = jest.spyOn(Element.prototype, 'setAttribute');
		try {
			down(50, 50);
			move(450, 200);

			let rect = container().querySelector('.SL_SelectionRect');

			expect(document.querySelector('style')).toBeNull();
			expect(setAttribute.mock.calls.filter(([name]) => name.toLowerCase() === 'style')).toEqual([]);
			expect([getComputedStyle(container()).position, getComputedStyle(container()).zIndex]).toEqual(['absolute', '999999']);
			expect(getComputedStyle(rect).position).toBe('absolute');
			expect(rect.style.outline).toMatch(/dashed/);
			expect(getComputedStyle(rect.firstElementChild).position).toBe('absolute');
			expect(getComputedStyle(container().querySelector('svg')).position).toBe('absolute');
			expect(container().querySelector('rect.ActOn').style.cssText)
				.toBe(run('`fill: ${Prefs.HighlightColor}; stroke: ${Prefs.HighlightColor}; ${Prefs.HighlightStyles_ActOnElements}`'));
		} finally {
			setAttribute.mockRestore();
		}
	});

	test('dragging past the bottom of the window autoscrolls', () => {
		down(50, 50);
		move(450, 900);

		expect(window.scrollBy).toHaveBeenCalledWith(0, expect.any(Number));
		expect(window.scrollBy.mock.calls.at(-1)[1]).toBeGreaterThan(0);
	});

	test('dragging past the bottom of the window autoscrolls on a page taller than the window (#566, #516)', () => {
		// A long page in standards mode: the body is as tall as the content, the root element reports the viewport
		Object.defineProperty(document.body, 'clientHeight', { value: 5000, configurable: true });
		Object.defineProperty(document.documentElement, 'clientHeight', { value: 700, configurable: true });

		down(50, 50);
		move(450, 750);

		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 50]);
	});

	// jsdom: the window is 1024 x 768 and the root element reports no size, so GetClientDims() is the window
	test('dragging down into the bottom 20px of the window autoscrolls, faster closer to the edge', () => {
		down(50, 50);
		move(450, 750);
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 1]);

		move(450, 767);
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 10]);
	});

	test('dragging up into the top 20px of the window scrolls up', () => {
		down(50, 400);
		move(450, 4);

		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, -8]);
	});

	test('a press near the bottom edge does not scroll until the drag is large enough to activate', () => {
		down(50, 755);
		move(52, 758);	// Within Activation_Min (5px): still an ordinary right-click
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 0]);

		move(52, 762);
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 7]);
	});

	test('a drag that starts near the bottom edge and moves sideways does not scroll', () => {
		down(50, 760);
		move(450, 760);

		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 0]);
	});

	test('AutoScrollEdgeZone 0 scrolls only once the mouse leaves the window', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { AutoScrollEdgeZone: 0 } });

		down(50, 50);
		move(450, 767);
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 0]);

		move(450, 778);
		expect(window.scrollBy.mock.calls.at(-1)).toEqual([0, 10]);
	});

	test('links the page adds during the drag, eg: more results loaded as the page scrolls, are selected too (#141)', () => {
		down(50, 50);
		move(450, 200);

		let d = Object.assign(document.createElement('a'), { id: 'd', href: 'http://x.test/d', textContent: 'd' });
		document.body.appendChild(d);
		place(d, [150, 100, 180, 200]);
		stubHitTesting({ ...Layout, d: [150, 100, 180, 200] }, { ...els, d });
		setDocumentSize(1000, 1200);

		move(460, 210);
		up(460, 210);

		expect(sent()).toEqual([{ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['http://x.test/a', 'http://x.test/b', 'http://x.test/d'] }]);
	});
});

describe('a tap of a key switches to the next group: smaller links, then other kinds (SwitchGroupKey)', () => {
	/** a, b are titles (font score 1650), u1, u2 their authors in smaller text (1240), all in the upper band */
	const Authors = { u1: [135, 100, 150, 160], u2: [135, 300, 150, 360] };

	const keyEvent = (type, k, init = {}) => {
		let e = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: k, ...init });
		document.body.dispatchEvent(e);
		return e;
	};
	const tap   = (k) => [keyEvent('keydown', k, { altKey: k == 'Alt' }), keyEvent('keyup', k)];
	const label = () => container().querySelector('.SL_SelectionLabel').textContent;
	const urls  = () => sent().map(msg => msg.tUrls);

	async function setup(stores) {
		for(let id of Object.keys(Authors)) {
			els[id] = Object.assign(document.createElement('a'), { id, href: `http://x.test/${id}`, textContent: 'author' });
			document.body.appendChild(els[id]);
			place(els[id], Authors[id]);
		}
		stubHitTesting({ ...Layout, ...Authors }, els);
		if(stores) {
			cleanup();
			cleanup = trackListeners();
			await load(stores);
		}
		// Font scores come from layout, which jsdom has not
		run('RectMapper.prototype.GetFontScore = (el) => ({ a: 1650, b: 1650, u1: 1240, u2: 1240 })[el.id] || 1000');
	}

	afterEach(() => Object.keys(Authors).forEach(id => els[id].remove()));

	test('a tap of Alt selects the smaller links, the label shows which group of how many', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		expect(label()).toBe('2 Links');

		tap('Alt');
		expect(label()).toBe('2 Links (2/2)');

		up(450, 200);
		expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2']]);
	});

	test('a tap after the last group goes back to the first', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		tap('Alt');
		tap('Alt');
		expect(label()).toBe('2 Links (1/2)');

		up(450, 200);
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('the chosen group stays while the lasso changes, the next drag starts with the largest again', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('Alt');
		move(460, 210);
		up(460, 210);
		drag([50, 50], [450, 200]);

		expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2'], ['http://x.test/a', 'http://x.test/b']]);
	});

	test('other kinds are groups too: from the checkboxes (the most) to the links of each size, and back', async () => {
		await setup();
		down(50, 50);
		move(450, 330);
		expect(label()).toBe('3 Checkboxes');

		tap('Alt');
		expect(label()).toBe('2 Links (1/3)');
		tap('Alt');
		expect(label()).toBe('2 Links (2/3)');
		tap('Alt');
		expect(label()).toBe('3 Checkboxes (3/3)');
	});

	test('Alt and its release are kept from the browser during the drag, so Firefox does not show its menu bar', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		let [press, release] = tap('Alt');

		expect(press.defaultPrevented).toBe(true);
		expect(release.defaultPrevented).toBe(true);

		up(450, 200);
		expect(tap('Alt')[1].defaultPrevented).toBe(false);
	});

	test('Alt still held when the mouse button is released: its release is kept from the browser too, once, and switches nothing', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Alt', { altKey: true });
		up(450, 200, { altKey: true });

		expect(keyEvent('keyup', 'Alt').defaultPrevented).toBe(true);
		expect(tap('Alt')[1].defaultPrevented).toBe(false);
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('Alt pressed, the mouse moved during the tap time, then released with Alt still down: links of every size, as before', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Alt', { altKey: true });
		move(460, 210, { altKey: true });
		expect(label()).toBe('2 Links');

		up(460, 210, { altKey: true });

		expect(urls().map(list => list.sort())).toEqual([['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']]);
	});

	test('Alt pressed, then another key (Ctrl to copy), then released with Alt still down: links of every size, Alt\'s release kept', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Alt', { altKey: true });
		move(460, 210, { altKey: true });
		keyEvent('keydown', 'Control', { altKey: true, ctrlKey: true });
		up(460, 210, { altKey: true, ctrlKey: true });

		expect(sent()).toEqual([expect.objectContaining({ Action: run('COPY_TO_CLIPBOARD') })]);
		expect(sent()[0].tUrls.sort()).toEqual(['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']);
		expect(keyEvent('keyup', 'Alt').defaultPrevented).toBe(true);
	});

	test('Alt held past the tap time shows every size without another mouse move', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Alt', { altKey: true });
		move(460, 210, { altKey: true });
		expect(label()).toBe('2 Links');

		jest.advanceTimersByTime(500);
		expect(label()).toBe('4 Links');
	});

	test('a release of Alt that never reaches the page after the drag (eg: it went to a new tab): the wait for it ends when the page loses the focus', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Alt', { altKey: true });
		up(450, 200, { altKey: true });

		window.dispatchEvent(new Event('blur'));
		expect(keyEvent('keyup', 'Alt').defaultPrevented).toBe(false);
	});

	test('the release of another key after the drag, eg: the activation modifier, does not end the wait for Alt', async () => {
		await setup({ sync: { ActivateModifiers: 1 } });
		down(50, 50, { ctrlKey: true });
		move(450, 200, { ctrlKey: true });
		keyEvent('keydown', 'Alt', { altKey: true, ctrlKey: true });
		up(450, 200, { altKey: true, ctrlKey: true });

		expect(keyEvent('keyup', 'Control', { altKey: true }).defaultPrevented).toBe(false);
		expect(keyEvent('keyup', 'Alt').defaultPrevented).toBe(true);
	});

	test('auto-repeated presses of Alt are still one tap', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', 'Alt', { altKey: true });
		keyEvent('keydown', 'Alt', { altKey: true, repeat: true });
		keyEvent('keyup', 'Alt');

		expect(label()).toBe('2 Links (2/2)');
	});

	test('holding Alt is not a tap: it selects every size, as before', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', 'Alt', { altKey: true });
		jest.advanceTimersByTime(600);
		move(460, 210, { altKey: true });
		expect(label()).toBe('4 Links');

		keyEvent('keyup', 'Alt');
		expect(label()).toBe('4 Links');
	});

	test('a mouse move during a tap of Alt does not show every size for a moment', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', 'Alt', { altKey: true });
		move(460, 210, { altKey: true });
		expect(label()).toBe('2 Links');

		keyEvent('keyup', 'Alt');
		expect(label()).toBe('2 Links (2/2)');
	});

	test('another key between the press and the release of Alt makes it a shortcut, not a tap', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', 'Alt', { altKey: true });
		keyEvent('keydown', 'Tab', { altKey: true });
		keyEvent('keyup', 'Alt');

		expect(label()).toBe('2 Links');
	});

	test('the auto-repeat of a key held from before, eg: the activation modifier, does not cancel a tap', async () => {
		await setup({ sync: { ActivateModifiers: 4 } });
		down(50, 50, { shiftKey: true });
		move(450, 200, { shiftKey: true });

		keyEvent('keydown', 'Alt', { altKey: true, shiftKey: true });
		keyEvent('keydown', 'Shift', { altKey: true, shiftKey: true, repeat: true });
		keyEvent('keyup', 'Alt', { shiftKey: true });

		expect(label()).toBe('2 Links (2/2)');
	});

	test('a tap before the lasso shows does nothing', async () => {
		await setup();
		down(50, 50);
		tap('Alt');
		move(450, 200);
		up(450, 200);

		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('SwitchGroupKey sets the key: with Shift, Alt does not switch and Shift does', async () => {
		await setup({ sync: { SwitchGroupKey: 'Shift' } });
		down(50, 50);
		move(450, 200);

		tap('Alt');
		expect(label()).toBe('2 Links');

		tap('Shift');
		expect(label()).toBe('2 Links (2/2)');
	});

	test('with Shift as the key, Shift held at the release still reverses the order and does not switch', async () => {
		await setup({ sync: { SwitchGroupKey: 'Shift' } });
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'Shift', { shiftKey: true });
		up(450, 200, { shiftKey: true });
		keyEvent('keyup', 'Shift');

		expect(urls()).toEqual([['http://x.test/b', 'http://x.test/a']]);
	});

	test('releasing the modifier that started the drag is not a tap', async () => {
		await setup({ sync: { SwitchGroupKey: 'Shift', ActivateModifiers: 4 } });
		down(50, 50, { shiftKey: true });
		move(450, 200, { shiftKey: true });
		keyEvent('keyup', 'Shift');

		expect(label()).toBe('2 Links');
	});

	test('with Control as the key, a tap switches and Control held at the release still copies', async () => {
		await setup({ sync: { SwitchGroupKey: 'Control' } });
		down(50, 50);
		move(450, 200);
		tap('Control');
		expect(label()).toBe('2 Links (2/2)');

		keyEvent('keydown', 'Control', { ctrlKey: true });
		up(450, 200, { ctrlKey: true });

		expect(sent()).toEqual([expect.objectContaining({ Action: run('COPY_TO_CLIPBOARD'), tUrls: ['http://x.test/u1', 'http://x.test/u2'] })]);
	});

	test('a tap when the lasso holds one group changes nothing', async () => {
		await setup();
		down(50, 50);
		move(450, 125);
		expect(label()).toBe('2 Links');

		tap('Alt');
		expect(label()).toBe('2 Links');
	});

	test('the chosen group stays when the page scrolls during the drag', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('Alt');

		document.documentElement.dispatchEvent(new Event('scroll'));
		expect(label()).toBe('2 Links (2/2)');
	});

	test('Shift+Escape, which ends a drag but keeps the lasso shown (for debugging), does not carry the group into the next drag', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('Alt');
		keyEvent('keydown', 'Escape', { shiftKey: true });
		up(450, 200);

		drag([50, 50], [460, 210]);
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('an empty SwitchGroupKey turns switching off and leaves Alt alone', async () => {
		await setup({ sync: { SwitchGroupKey: '' } });
		down(50, 50);
		move(450, 200);

		let [press, release] = tap('Alt');

		expect(label()).toBe('2 Links');
		expect([press.defaultPrevented, release.defaultPrevented]).toEqual([false, false]);
	});

	describe('a tap of a second key adds the group, held it adds them all (AddGroupKey)', () => {
		const checked = () => ['cb1', 'cb2', 'cb3'].map(id => els[id].checked);

		test('z adds the titles, Alt moves to the authors: both are opened, in page order', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			tap('z');
			expect(label()).toBe('2 Links (1/2, 1 added)');
			tap('Alt');
			expect(label()).toBe('4 Links (2/2, 1 added)');

			up(450, 200);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']]);
		});

		test('groups of different kinds: the links open and the checkboxes toggle', async () => {
			await setup();
			down(50, 50);
			move(450, 330);
			expect(label()).toBe('3 Checkboxes');

			tap('z');
			tap('Alt');
			expect(label()).toBe('2 Links + 3 Checkboxes (1/3, 1 added)');

			up(450, 330);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
			expect(checked()).toEqual([true, true, true]);
		});

		test('a second tap takes the group out again', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			tap('z');
			tap('z');
			expect(label()).toBe('2 Links');
			tap('Alt');
			expect(label()).toBe('2 Links (2/2)');

			up(450, 200);
			expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2']]);
		});

		test('z held adds every group in the lasso at once, also those it reaches later', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			keyEvent('keydown', 'z');
			jest.advanceTimersByTime(500);
			expect(label()).toBe('4 Links (all)');
			keyEvent('keyup', 'z');
			move(450, 330);
			expect(label()).toBe('4 Links + 3 Checkboxes (all)');

			up(450, 330);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']]);
			expect(checked()).toEqual([true, true, true]);
		});

		test('z held again goes back to the current group alone', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			tap('z');

			for(let i = 0; i < 2; i++) {
				keyEvent('keydown', 'z');
				jest.advanceTimersByTime(500);
				keyEvent('keyup', 'z');
			}
			expect(label()).toBe('2 Links');
		});

		test('a tap while every group is added takes the current one out, the others stay', async () => {
			await setup();
			down(50, 50);
			move(450, 330);
			keyEvent('keydown', 'z');
			jest.advanceTimersByTime(500);
			keyEvent('keyup', 'z');

			tap('z');
			tap('Alt');
			expect(label()).toBe('4 Links (1/3, 2 added)');

			up(450, 330);
			expect(checked()).toEqual([false, false, false]);
		});

		test('z and its release are kept from the page during the drag: no typing, no page shortcut', async () => {
			await setup();
			let page = jest.fn();
			document.body.addEventListener('keydown', page);
			down(50, 50);
			move(450, 200);

			let [press, release] = tap('z');

			expect([press.defaultPrevented, release.defaultPrevented]).toEqual([true, true]);
			expect(page).not.toHaveBeenCalled();

			up(450, 200);
			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(page).toHaveBeenCalledTimes(1);
			document.body.removeEventListener('keydown', page);
		});

		test('auto-repeated presses within the tap time are one tap, an upper case Z (Shift, Caps Lock) is the same key', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			keyEvent('keydown', 'Z', { shiftKey: true });
			keyEvent('keydown', 'Z', { shiftKey: true, repeat: true });
			keyEvent('keyup', 'Z', { shiftKey: true });

			expect(label()).toBe('2 Links (1/2, 1 added)');
		});

		test('the next drag starts with no added groups', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			tap('z');
			tap('Alt');
			up(450, 200);

			drag([50, 50], [450, 200]);
			expect(urls()[1]).toEqual(['http://x.test/a', 'http://x.test/b']);
		});

		test('z held at the release adds nothing: a tap is a press and release during the drag', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			tap('Alt');
			keyEvent('keydown', 'z');
			up(450, 200);
			jest.advanceTimersByTime(500);
			keyEvent('keyup', 'z');

			expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2']]);
		});

		test('z pressed during a press of Alt makes Alt a shortcut, not a tap: the group is added, not switched', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			keyEvent('keydown', 'Alt', { altKey: true });
			tap('z');
			keyEvent('keyup', 'Alt');

			expect(label()).toBe('2 Links (1/2, 1 added)');
		});

		test('z still held at the release: its auto-repeat and release are kept from the page, then the page gets z again', async () => {
			await setup();
			let page = jest.fn();
			document.body.addEventListener('keydown', page);
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			let repeat  = keyEvent('keydown', 'z', { repeat: true }),
				release = keyEvent('keyup', 'z'),
				other   = keyEvent('keydown', 'x');

			expect([repeat.defaultPrevented, release.defaultPrevented, other.defaultPrevented]).toEqual([true, true, false]);
			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(page.mock.calls.map(([e]) => e.key)).toEqual(['x', 'z']);
			document.body.removeEventListener('keydown', page);
		});

		test('Alt and z both held at the release, z released first: the release of Alt is still kept from the browser', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'Alt', { altKey: true });
			keyEvent('keydown', 'z', { altKey: true });
			up(450, 200, { altKey: true });

			expect(keyEvent('keyup', 'z', { altKey: true }).defaultPrevented).toBe(true);
			expect(keyEvent('keyup', 'Alt').defaultPrevented).toBe(true);
			expect(tap('Alt')[1].defaultPrevented).toBe(false);
		});

		test('another key released after the drag does not end the wait for z: its auto-repeat and release are still kept from the page', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			expect(keyEvent('keyup', 'Shift').defaultPrevented).toBe(false);
			expect(keyEvent('keydown', 'z', { repeat: true }).defaultPrevented).toBe(true);
			expect(keyEvent('keyup', 'z').defaultPrevented).toBe(true);
		});

		test('a release of z that never reaches the page after the drag (eg: links opened in a new tab took the focus): the page losing the focus ends the wait', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			window.dispatchEvent(new Event('blur'));
			expect(tap('z').map(e => e.defaultPrevented)).toEqual([false, false]);
		});

		test('an auto-repeat without the repeat flag (Firefox on Linux) is still the held key: the hold counts from the first press, nothing types after the release', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			keyEvent('keydown', 'z');
			jest.advanceTimersByTime(300);
			keyEvent('keydown', 'z');
			jest.advanceTimersByTime(200);
			expect(label()).toBe('4 Links (all)');

			up(450, 200);
			expect(keyEvent('keydown', 'z').defaultPrevented).toBe(true);
			expect(keyEvent('keyup', 'z').defaultPrevented).toBe(true);
			expect(tap('z')[0].defaultPrevented).toBe(false);
		});

		test('z still held when the next drag starts: kept from the page in that drag and after it, its release adds nothing', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			down(50, 50);
			move(450, 200);
			expect(keyEvent('keydown', 'z', { repeat: true }).defaultPrevented).toBe(true);
			up(450, 200);
			expect(keyEvent('keydown', 'z', { repeat: true }).defaultPrevented).toBe(true);
			expect(keyEvent('keyup', 'z').defaultPrevented).toBe(true);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b'], ['http://x.test/a', 'http://x.test/b']]);
		});

		test('z released during the next drag adds nothing, a new tap there does', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			down(50, 50);
			move(450, 200);
			keyEvent('keyup', 'z');
			expect(label()).toBe('2 Links');
			tap('z');
			expect(label()).toBe('2 Links (1/2, 1 added)');
		});

		test('Escape after the drag, while z is still held, is left to the page', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			up(450, 200);

			expect(keyEvent('keydown', 'Escape').defaultPrevented).toBe(false);
			expect(sent()).toHaveLength(1);
		});

		test('AddGroupKey sets the key: with q, z goes to the page and q adds', async () => {
			await setup({ sync: { AddGroupKey: 'q' } });
			down(50, 50);
			move(450, 200);

			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(label()).toBe('2 Links');
			tap('q');
			expect(label()).toBe('2 Links (1/2, 1 added)');
		});

		test('an empty AddGroupKey turns adding off and leaves z to the page', async () => {
			await setup({ sync: { AddGroupKey: '' } });
			down(50, 50);
			move(450, 200);

			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(label()).toBe('2 Links');
		});
	});
});

describe('finishing the drag', () => {
	test('removes the lasso and its style from the page', () => {
		drag([50, 50], [450, 200]);

		expect(container()).toBeNull();
		expect(document.head.querySelector('style')).toBeNull();
	});

	test('suppresses exactly one context menu after a successful drag', () => {
		drag([50, 50], [450, 200]);

		expect(mouse('contextmenu').defaultPrevented).toBe(true);
		expect(mouse('contextmenu').defaultPrevented).toBe(false);
	});

	test('a drag too small to activate does nothing and leaves the context menu alone', () => {
		drag([50, 50], [53, 53]);

		expect(sent()).toEqual([]);
		expect(mouse('contextmenu').defaultPrevented).toBe(false);
	});

	test('a right-click that does not become a lasso does not touch the page, eg: an editor\'s content (#355)', () => {
		let observer = new MutationObserver(() => {});
		observer.observe(document.body, { childList: true, subtree: true });
		let started = 0;
		run('(f) => sub(DragStarted, f)')(() => started++);

		down(50, 50);
		move(52, 52);
		up(52, 52);

		expect(observer.takeRecords()).toEqual([]);
		expect(started).toBe(0);
		observer.disconnect();
	});

	test('Escape cancels, and the mouseup that follows does nothing', () => {
		down(50, 50);
		move(450, 200);

		let e = key('Escape');
		up(450, 200);

		expect(e.defaultPrevented).toBe(true);
		expect(container()).toBeNull();
		expect(sent()).toEqual([]);
	});

	test('a second drag works after the first', () => {
		drag([50, 50], [450, 200]);
		drag([50, 50], [450, 200]);

		expect(sent()).toHaveLength(2);
	});

	test('selecting nothing sends nothing', () => {
		drag([700, 700], [900, 900]);

		expect(sent()).toEqual([]);
	});
});

describe('middle button release (middlemouse.paste) (#421)', () => {
	const middle  = { buttons: 4, button: 1 };
	const auxclick = () => mouse('auxclick', { button: 1 });

	/** @param {object} sync    Activation prefs */
	async function reload(sync) {
		cleanup();
		cleanup = trackListeners();
		await load({ sync });
	}

	beforeEach(() => reload({ ActivateMouseButton: 4 }));

	test('a middle-button lasso\'s release is canceled, and so is its auxclick: neither pastes into the focused text box', () => {
		down(50, 50, middle);
		move(450, 200, middle);
		let release = up(450, 200, { button: 1 });

		expect(sent()).toHaveLength(1);
		expect(release.defaultPrevented).toBe(true);
		expect(auxclick().defaultPrevented).toBe(true);
	});

	test('the next right-click after a middle-button lasso shows its context menu: only a right-button release is followed by one', () => {
		down(50, 50, middle);
		move(450, 200, middle);
		up(450, 200, { button: 1 });
		jest.advanceTimersByTime(1);

		expect(mouse('contextmenu').defaultPrevented).toBe(false);
	});

	test('the same after a left-button lasso', async () => {
		await reload({ ActivateMouseButton: LMB });
		down(50, 50, { buttons: LMB, button: 0 });
		move(450, 200, { buttons: LMB });
		up(450, 200, { button: 0 });

		expect(sent()).toHaveLength(1);
		expect(mouse('contextmenu').defaultPrevented).toBe(false);
	});

	test('only that release: a later middle click is left alone', () => {
		down(50, 50, middle);
		move(450, 200, middle);
		up(450, 200, { button: 1 });
		jest.advanceTimersByTime(1);

		expect(auxclick().defaultPrevented).toBe(false);
	});

	test('a middle press that does not become a lasso is a normal middle click', () => {
		down(50, 50, middle);
		move(52, 52, middle);

		expect(up(52, 52, { button: 1 }).defaultPrevented).toBe(false);
		expect(auxclick().defaultPrevented).toBe(false);
	});

	test('a right-button lasso\'s release is left as it was', async () => {
		await reload({ ActivateMouseButton: RMB });
		down(50, 50);
		move(450, 200);

		expect(up(450, 200).defaultPrevented).toBe(false);
		expect(auxclick().defaultPrevented).toBe(false);
	});
});

describe('Shift+click when Shift+left button activates (#361)', () => {
	const shift = { buttons: LMB, button: 0, shiftKey: true };
	/** [anchorOffset, focusOffset, selected text] */
	const sel   = () => [getSelection().anchorOffset, getSelection().focusOffset, getSelection().toString()];

	let text;

	/** @param {object} sync    Activation prefs */
	async function reload(sync) {
		cleanup();
		cleanup = trackListeners();
		await load({ sync });
	}

	beforeEach(async () => {
		await reload({ ActivateMouseButton: LMB, ActivateModifiers: 4 });

		let p = document.createElement('p');
		p.textContent = 'Alpha bravo charlie';
		document.body.appendChild(p);
		text = p.firstChild;

		getSelection().collapse(text, 2);
		document.caretPositionFromPoint = jest.fn(() => ({ offsetNode: text, offset: 11 }));
	});

	afterEach(() => {
		delete document.caretPositionFromPoint;
		delete document.caretRangeFromPoint;
		getSelection().removeAllRanges();
	});

	test('a Shift+click extends the text selection to the clicked point, as the browser would', () => {
		let e = down(50, 50, shift);
		up(50, 50, shift);

		expect(e.defaultPrevented).toBe(true);
		expect(document.caretPositionFromPoint).toHaveBeenCalledWith(50, 50);
		expect(sel()).toEqual([2, 11, 'pha bravo']);
	});

	test('with no selection yet, a Shift+click places the caret at the clicked point', () => {
		getSelection().removeAllRanges();

		down(50, 50, shift);
		up(50, 50, shift);

		expect(getSelection().isCollapsed).toBe(true);
		expect(sel()).toEqual([11, 11, '']);
	});

	test('Chrome before 128 has no caretPositionFromPoint: caretRangeFromPoint is used', () => {
		delete document.caretPositionFromPoint;
		document.caretRangeFromPoint = jest.fn(() => {
			let range = document.createRange();
			range.setStart(text, 6);
			return range;
		});

		down(50, 50, shift);
		up(50, 50, shift);

		expect(sel()).toEqual([2, 6, 'pha ']);
	});

	test('a Shift+drag still selects links and leaves the text selection alone (#302)', () => {
		down(50, 50, shift);
		move(450, 200, shift);
		up(450, 200, shift);

		expect(sent()).toHaveLength(1);
		expect(sel()).toEqual([2, 2, '']);
	});

	test('a press released further away than Activation_Min is not a click, even before the lasso shows', () => {
		down(50, 50, shift);
		up(60, 50, shift);

		expect(sel()).toEqual([2, 2, '']);
	});

	test('a Shift+click in a text field is left to the field', () => {
		let input = document.createElement('input');
		document.body.appendChild(input);

		mouse('mousedown', { ...shift, clientX: 50, clientY: 50 }, input);
		mouse('mouseup', { shiftKey: true, clientX: 50, clientY: 50 }, input);

		expect(document.caretPositionFromPoint).not.toHaveBeenCalled();
		expect(sel()).toEqual([2, 2, '']);
	});

	test('other activations leave the text selection alone: Ctrl+left click, Shift+right click', async () => {
		await reload({ ActivateMouseButton: LMB, ActivateModifiers: 1 });
		down(50, 50, { buttons: LMB, button: 0, ctrlKey: true });
		up(50, 50, { ctrlKey: true });

		await reload({ ActivateMouseButton: RMB, ActivateModifiers: 4 });
		down(50, 50, { shiftKey: true });
		up(50, 50, { shiftKey: true });

		expect(document.caretPositionFromPoint).not.toHaveBeenCalled();
		expect(sel()).toEqual([2, 2, '']);
	});
});

describe('actions by greatest element type', () => {
	test('lassoing checkboxes toggles them (all unchecked → all checked)', () => {
		drag([80, 280], [240, 340]);

		expect([els.cb1, els.cb2, els.cb3].map(cb => cb.checked)).toEqual([true, true, true]);
		expect(sent()).toEqual([]);
	});

	test('lassoing checked checkboxes unchecks them', () => {
		[els.cb1, els.cb2, els.cb3].forEach(cb => cb.checked = true);

		drag([80, 280], [240, 340]);

		expect([els.cb1, els.cb2, els.cb3].map(cb => cb.checked)).toEqual([false, false, false]);
	});

	test('holding Ctrl at mouseup copies instead of opening (DefaultAction is OPEN_LINKS)', () => {
		drag([50, 50], [450, 200], { ctrlKey: true });

		expect(sent()).toEqual([{ Action: run('COPY_TO_CLIPBOARD'), tUrls: ['http://x.test/a', 'http://x.test/b'], tTitles: ['a', 'b'] }]);
	});

	test('a link covered by another element is not opened', () => {
		els = build(`<a id="a" href="http://x.test/a">a</a><a id="b" href="http://x.test/b">b</a><div id="cover"></div>`);
		place(els.a, Layout.a);
		place(els.b, Layout.b);
		place(els.cover, [95, 295, 135, 405]);
		stubHitTesting({ ...Layout, cover: [95, 295, 135, 405] }, els, { b: 'cover' });

		drag([50, 50], [450, 200]);

		expect(sent()[0].tUrls).toEqual(['http://x.test/a']);
	});

	test('search results with a large heading as title are opened, not only a logo link with a larger font of its own (#526)', () => {
		els = build(`<a id="logo" href="http://x.test/" style="font-size: 14px"><img></a>
			<a id="a" href="http://x.test/a" style="font-size: 13px"><h3 id="ha" style="font-size: 20px">Result a</h3></a>
			<a id="b" href="http://x.test/b" style="font-size: 13px"><h3 id="hb" style="font-size: 20px">Result b</h3></a>`);
		let layout = { logo: [60, 100, 90, 190], a: Layout.a, b: Layout.b, ha: Layout.a, hb: Layout.b };
		Object.entries(layout).forEach(([id, rect]) => place(els[id], rect));
		stubHitTesting(layout, els);

		drag([50, 50], [450, 200]);

		expect(sent()[0].tUrls).toEqual(['http://x.test/a', 'http://x.test/b']);
	});
});

describe('developer mode', () => {
	test('Ctrl+Alt+right-click asks the background to reload the extension, only when DevMode is on', async () => {
		down(50, 50, { ctrlKey: true, altKey: true });
		up(50, 50);
		expect(sent().filter(m => m.Action === 'ReloadExtension')).toEqual([]);

		cleanup();
		cleanup = trackListeners();
		await load({ sync: { DevMode: true } });

		down(50, 50, { ctrlKey: true, altKey: true });

		expect(sent()).toEqual([{ Action: 'ReloadExtension' }]);
	});
});

describe('disabled sites (DisabledSites pref)', () => {
	const matches = (href, list) => run('SiteListMatches')(href, list);

	test.each([
		['the host', 'https://example.com/a', 'example.com', true],
		['a subdomain', 'https://mail.example.com/a', 'example.com', true],
		['not a host that merely ends the same', 'https://badexample.com/a', 'example.com', false],
		['a * wildcard in the host', 'https://maps.example.org/x', '*.example.*', true],
		['a path prefix', 'https://www.example.com/forum/thread?id=1', 'example.com/forum', true],
		['not another path', 'https://example.com/blog', 'example.com/forum', false],
		['a full URL, ignoring its scheme', 'http://example.com/forum/1', 'https://example.com/forum', true],
		['a port only when the pattern has one', 'http://localhost:8080/', 'localhost:8080', true],
		['not a different port', 'http://localhost:9090/', 'localhost:8080', false],
		['any line of several', 'https://b.test/', 'a.test\nb.test\n', true],
		['not comments or blank lines', 'https://b.test/', '# b.test\n\n   ', false],
		['nothing for an empty list', 'https://b.test/', '', false],
		['nothing for a URL that does not parse', 'not a url', '*', false],
		['regex characters literally', 'https://exampleXcom/', 'example.com', false],
	])('matches %s', (_label, href, list, expected) => {
		expect(matches(href, list)).toBe(expected);
	});

	test('a drag on a disabled site does nothing and leaves the mousedown to the page', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { DisabledSites: 'example.com\nlocalhost' } });

		let e = down(50, 50);
		move(450, 200);
		up(450, 200);

		expect(e.defaultPrevented).toBe(false);
		expect(container()).toBeNull();
		expect(sent()).toEqual([]);
	});

	/** Opens a native context menu, then right-drags from (50, 50): with recovery on, the drag starts from mousemove (#580) */
	const dragAfterContextMenu = () => {
		window.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		move(50, 50);
		move(450, 200);
	};

	test('drag recovery after a context menu works on a site that is not listed', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { DisabledSites: 'example.com' } }, true);

		dragAfterContextMenu();
		up(450, 200);

		expect(sent()).toHaveLength(1);
	});

	test('drag recovery after a context menu does not start a drag on a disabled site', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { DisabledSites: 'localhost' } }, true);

		dragAfterContextMenu();

		expect(run('SnapLinks.Dragging')).toBeFalsy();
		expect(sent()).toEqual([]);
	});

	test('a drag on a site that is not listed works as usual', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { DisabledSites: 'example.com' } });

		drag([50, 50], [450, 200]);

		expect(sent()).toHaveLength(1);
	});
});

describe('GetClientDims (the viewport, not the page)', () => {
	const dims = () => run('GetClientDims')();
	const fake = (el, prop, value) => Object.defineProperty(el, prop, { value, configurable: true });

	test('standards mode: the root element\'s size, not the body\'s content height', () => {
		fake(document.documentElement, 'clientHeight', 700);
		fake(document.body, 'clientHeight', 5000);

		expect(dims()[1]).toBe(700);
	});

	test('quirks mode: the body\'s size, not the root element\'s', () => {
		fake(document, 'compatMode', 'BackCompat');
		fake(document.documentElement, 'clientHeight', 5000);
		fake(document.body, 'clientHeight', 700);

		expect(dims()[1]).toBe(700);
	});

	test('never larger than the window, and the window when the element reports nothing', () => {
		fake(document.documentElement, 'clientHeight', 5000);
		expect(dims()).toEqual([1024, 768]);

		fake(document.documentElement, 'clientHeight', 0);
		expect(dims()).toEqual([1024, 768]);
	});
});

describe('after a selection', () => {
	test('scrolling a scrollable part of the page (a sidebar, a chat list) neither searches again nor throws, now that the lasso is gone', () => {
		drag([50, 50], [450, 200]);

		let errors = [], selected = [];
		let onError = (e) => errors.push(e.error);
		window.addEventListener('error', onError);
		run('(log) => sub(ElementsSelected, c => log.push(c))')(selected);

		document.body.dispatchEvent(new Event('scroll'));
		window.removeEventListener('error', onError);

		expect(errors).toEqual([]);
		expect(selected).toEqual([]);
	});

	test('scrolling a scrollable part of the page during a drag still searches again, as before', () => {
		down(50, 50);
		move(450, 200);

		let selected = [];
		run('(log) => sub(ElementsSelected, c => log.push(c))')(selected);
		document.body.dispatchEvent(new Event('scroll'));
		up(450, 200);

		expect(selected.map(c => c.Links.map(a => a.id))).toEqual([['a', 'b']]);
	});

	test('scrolling during a press, before the lasso shows, searches nothing and does not throw (#355)', () => {
		down(50, 50);
		move(52, 52);

		let errors = [], selections = 0;
		let onError = (e) => errors.push(e.error);
		run('(f) => sub(ElementsSelected, f)')(() => selections++);
		window.addEventListener('error', onError);
		document.body.dispatchEvent(new Event('scroll'));
		window.removeEventListener('error', onError);
		up(52, 52);

		expect([errors, selections]).toEqual([[], 0]);
	});

	test('a link that a scroll moves during the press, before the lasso shows, is selected by the lasso', () => {
		down(50, 50);
		move(52, 52);

		place(els.c, [150, 100, 180, 200]);	// eg: a scrollable list scrolled c up into the lasso's path
		stubHitTesting({ ...Layout, c: [150, 100, 180, 200] }, els);
		document.body.dispatchEvent(new Event('scroll'));

		move(450, 200);
		up(450, 200);

		expect(sent()).toEqual([{ Action: run('OPEN_URLS_IN_TABS'), tUrls: ['http://x.test/a', 'http://x.test/b', 'http://x.test/c'] }]);
	});

	test('each drag does not add another ElementsSelected listener', () => {
		drag([50, 50], [450, 200]);
		let afterOne = run('channels.elementsselected.length');

		drag([50, 50], [450, 200]);
		drag([50, 50], [450, 200]);

		expect(run('channels.elementsselected.length')).toBe(afterOne);
	});
});
