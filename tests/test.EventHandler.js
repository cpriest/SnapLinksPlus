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
			expect(getComputedStyle(container()).position).toBe('absolute');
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

describe('a key switches to the next group: smaller links, then other kinds (SwitchGroupKey)', () => {
	/** a, b are titles (font score 1650), u1, u2 their authors in smaller text (1240), all in the upper band */
	const Authors = { u1: [135, 100, 150, 160], u2: [135, 300, 150, 360] };

	const keyEvent = (type, k, init = {}) => {
		let e = new KeyboardEvent(type, { bubbles: true, cancelable: true, key: k, ...init });
		document.body.dispatchEvent(e);
		return e;
	};
	const tap   = (k) => [keyEvent('keydown', k), keyEvent('keyup', k)];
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

	test('a press of x selects the smaller links, the label shows which group of how many', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		expect(label()).toBe('2 of 4 Links (group 1/2)');

		tap('x');
		expect(label()).toBe('2 of 4 Links (group 2/2)');

		up(450, 200);
		expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2']]);
	});

	test('the label shows at once, with no key pressed, that the lasso holds more than is selected; the group it picks itself is the first', async () => {
		await setup();
		down(50, 50);
		move(450, 125);
		expect(label()).toBe('2 Links');
		move(450, 200);
		expect(label()).toBe('2 of 4 Links (group 1/2)');
		move(450, 330);
		expect(label()).toBe('3 Checkboxes (group 1/3)');
	});

	test('the group x selects next is marked in the lasso, fainter; nothing outside the lasso is', async () => {
		await setup();
		let marked = (css) => Array.from(container().querySelectorAll(css)).filter(r => r.style.display !== 'none')
			.map(r => `${r.getAttribute('y')},${r.getAttribute('x')}`).sort();
		down(50, 50);
		move(450, 125);
		expect([marked('rect.ActOn'), marked('rect.NextOn')]).toEqual([['100,100', '100,300'], []]);

		move(450, 200);
		expect([marked('rect.ActOn'), marked('rect.NextOn')]).toEqual([['100,100', '100,300'], ['135,100', '135,300']]);

		tap('x');
		expect([marked('rect.ActOn'), marked('rect.NextOn')]).toEqual([['135,100', '135,300'], ['100,100', '100,300']]);

		move(250, 125);
		expect([marked('rect.ActOn'), marked('rect.NextOn')]).toEqual([['100,100'], []]);
	});

	test('a press after the last group goes back to the first', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		tap('x');
		tap('x');
		expect(label()).toBe('2 of 4 Links (group 1/2)');

		up(450, 200);
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('the chosen group stays while the lasso changes, the next drag starts with the largest again', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('x');
		move(460, 210);
		up(460, 210);
		drag([50, 50], [450, 200]);

		expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2'], ['http://x.test/a', 'http://x.test/b']]);
	});

	test('other kinds are groups too: from the checkboxes (the most) to the links of each size, and back', async () => {
		await setup();
		down(50, 50);
		move(450, 330);
		expect(label()).toBe('3 Checkboxes (group 1/3)');

		tap('x');
		expect(label()).toBe('2 of 4 Links (group 2/3)');
		tap('x');
		expect(label()).toBe('2 of 4 Links (group 3/3)');
		tap('x');
		expect(label()).toBe('3 Checkboxes (group 1/3)');
	});

	test('a press before the lasso shows does nothing', async () => {
		await setup();
		down(50, 50);
		tap('x');
		move(450, 200);
		up(450, 200);

		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('a press when the lasso holds one group changes nothing', async () => {
		await setup();
		down(50, 50);
		move(450, 125);
		expect(label()).toBe('2 Links');

		tap('x');
		expect(label()).toBe('2 Links');
	});

	test('the chosen group stays when the page scrolls during the drag', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('x');

		document.documentElement.dispatchEvent(new Event('scroll'));
		expect(label()).toBe('2 of 4 Links (group 2/2)');
	});

	test('Shift+Escape, which ends a drag but keeps the lasso shown (for debugging), does not carry the group into the next drag', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		tap('x');
		keyEvent('keydown', 'Escape', { shiftKey: true });
		up(450, 200);

		drag([50, 50], [460, 210]);
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
	});

	test('it switches on the press, once: the auto-repeat, flagged or not (Firefox on Linux), and the release switch nothing', async () => {
		await setup();
		down(50, 50);
		move(450, 330);

		keyEvent('keydown', 'x');
		expect(label()).toBe('2 of 4 Links (group 2/3)');
		keyEvent('keydown', 'x', { repeat: true });
		keyEvent('keydown', 'x');
		jest.advanceTimersByTime(1000);
		keyEvent('keyup', 'x');
		expect(label()).toBe('2 of 4 Links (group 2/3)');
	});

	test('an upper case X (Shift, Caps Lock) is the same key, also when Shift changes while it is down', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', 'X', { shiftKey: true });
		keyEvent('keyup', 'x');
		expect(label()).toBe('2 of 4 Links (group 2/2)');
		tap('x');
		expect(label()).toBe('2 of 4 Links (group 1/2)');
	});

	test('a sign as the key: Shift pressed while it is down changes its character, its auto-repeat and release are still kept from the page', async () => {
		await setup({ sync: { SwitchGroupKey: '1' } });
		down(50, 50);
		move(450, 200);

		keyEvent('keydown', '1', { code: 'Digit1' });
		let kept = [keyEvent('keydown', '!', { code: 'Digit1' }), keyEvent('keyup', '!', { code: 'Digit1' })];
		expect(kept.map(e => e.defaultPrevented)).toEqual([true, true]);

		keyEvent('keydown', '1', { code: 'Digit1' });
		expect(label()).toBe('2 of 4 Links (group 1/2)');
	});

	test.each([
		['a Russian layout', 'ч', 'я'],
		['Option on a Mac', '≈', 'Ω'],
	])('x and z work by their place on the keyboard when they type no Latin letter: %s', async (_case, x, z) => {
		await setup();
		down(50, 50);
		move(450, 200);

		expect(keyEvent('keydown', x, { code: 'KeyX' }).defaultPrevented).toBe(true);
		expect(keyEvent('keyup', x, { code: 'KeyX' }).defaultPrevented).toBe(true);
		expect(label()).toBe('2 of 4 Links (group 2/2)');
		keyEvent('keydown', z, { code: 'KeyZ' });
		expect(label()).toBe('2 of 4 Links (group 2/2, 1 added)');
	});

	test('a Latin layout goes by the letter, not the place: on a German keyboard z types y at KeyZ', async () => {
		await setup();
		down(50, 50);
		move(450, 200);

		expect(keyEvent('keydown', 'y', { code: 'KeyZ' }).defaultPrevented).toBe(false);
		keyEvent('keydown', 'z', { code: 'KeyY' });
		expect(label()).toBe('2 of 4 Links (group 1/2, 1 added)');
	});

	test('the auto-repeat of x held since before the drag switches nothing', async () => {
		await setup();
		down(50, 50);
		move(450, 200);
		keyEvent('keydown', 'x', { repeat: true });

		expect(label()).toBe('2 of 4 Links (group 1/2)');
	});

	test('Alt held selects every size at once and x then switches between the kinds', async () => {
		await setup();
		down(50, 50);
		move(450, 330);
		keyEvent('keydown', 'Alt', { altKey: true });
		move(460, 330, { altKey: true });
		expect(label()).toBe('4 Links (group 1/2)');

		tap('x');
		expect(label()).toBe('3 Checkboxes (group 2/2)');
		tap('x');
		expect(label()).toBe('4 Links (group 1/2)');

		up(460, 330, { altKey: true });
		expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']]);
	});

	test('Alt alone switches nothing, and is kept from the browser during the drag only, so Firefox does not show its menu bar', async () => {
		await setup();
		expect(tap('Alt').map(e => e.defaultPrevented)).toEqual([false, false]);
		down(50, 50);
		move(450, 200);

		expect(tap('Alt').map(e => e.defaultPrevented)).toEqual([true, true]);
		expect(label()).toBe('2 of 4 Links (group 1/2)');

		up(450, 200);
		expect(tap('Alt').map(e => e.defaultPrevented)).toEqual([false, false]);
	});

	test('SwitchGroupKey sets the key: with q, x goes to the page and q switches', async () => {
		await setup({ sync: { SwitchGroupKey: 'q' } });
		down(50, 50);
		move(450, 200);

		expect(tap('x')[0].defaultPrevented).toBe(false);
		expect(label()).toBe('2 of 4 Links (group 1/2)');
		tap('q');
		expect(label()).toBe('2 of 4 Links (group 2/2)');
	});

	test('an empty SwitchGroupKey turns switching off and leaves x to the page', async () => {
		await setup({ sync: { SwitchGroupKey: '' } });
		down(50, 50);
		move(450, 200);

		expect(tap('x').map(e => e.defaultPrevented)).toEqual([false, false]);
		expect(label()).toBe('2 of 4 Links (group 1/2)');
	});

	describe('a second key adds the group of links or buttons (AddGroupKey)', () => {
		const checked = () => ['cb1', 'cb2', 'cb3'].map(id => els[id].checked);

		test('z adds the titles, x moves to the authors: both are opened, in page order', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			tap('z');
			expect(label()).toBe('2 of 4 Links (group 1/2, 1 added)');
			tap('x');
			expect(label()).toBe('4 Links (group 2/2, 1 added)');

			up(450, 200);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b', 'http://x.test/u1', 'http://x.test/u2']]);
		});

		test('checkboxes are not added: z does nothing on them', async () => {
			await setup();
			down(50, 50);
			move(450, 330);
			expect(label()).toBe('3 Checkboxes (group 1/3)');

			expect(tap('z')[0].defaultPrevented).toBe(true);
			tap('x');
			expect(label()).toBe('2 of 4 Links (group 2/3)');

			up(450, 330);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
			expect(checked()).toEqual([false, false, false]);
		});

		test('checkboxes are not acted on together with added links, which are back on the next link group', async () => {
			await setup();
			down(50, 50);
			move(450, 330);
			tap('x');
			tap('z');
			tap('x');
			expect(label()).toBe('4 Links (group 3/3, 1 added)');
			tap('x');
			expect(label()).toBe('3 Checkboxes (group 1/3)');
			tap('x');
			expect(label()).toBe('2 of 4 Links (group 2/3, 1 added)');
			tap('x');
			tap('x');

			up(450, 330);
			expect(urls()).toEqual([]);
			expect(checked()).toEqual([true, true, true]);
		});

		test('links added stay acted on when the lasso grows over more checkboxes than links', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			tap('z');
			move(450, 330);
			expect(label()).toBe('2 of 4 Links (group 2/3, 1 added)');

			up(450, 330);
			expect(urls()).toEqual([['http://x.test/a', 'http://x.test/b']]);
			expect(checked()).toEqual([false, false, false]);
		});

		test('it adds on the press, once: the auto-repeat, flagged or not, does not take the group out again', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			keyEvent('keydown', 'Z', { shiftKey: true });
			keyEvent('keydown', 'Z', { shiftKey: true, repeat: true });
			keyEvent('keydown', 'z');
			jest.advanceTimersByTime(1000);
			keyEvent('keyup', 'z');

			expect(label()).toBe('2 of 4 Links (group 1/2, 1 added)');
		});

		test('x and z both held at the release: each is kept from the page until it is released', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'z');
			keyEvent('keydown', 'x');
			up(450, 200);

			expect(keyEvent('keyup', 'z').defaultPrevented).toBe(true);
			expect(keyEvent('keydown', 'x').defaultPrevented).toBe(true);
			expect(keyEvent('keyup', 'x').defaultPrevented).toBe(true);
			expect(tap('x').map(e => e.defaultPrevented)).toEqual([false, false]);
		});

		test('the page losing the focus during the drag: the next press counts, its release may have gone elsewhere', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			keyEvent('keydown', 'x');
			window.dispatchEvent(new Event('blur'));
			tap('x');

			expect(label()).toBe('2 of 4 Links (group 1/2)');
		});

		test('a second tap takes the group out again', async () => {
			await setup();
			down(50, 50);
			move(450, 200);

			tap('z');
			tap('z');
			expect(label()).toBe('2 of 4 Links (group 1/2)');
			tap('x');
			expect(label()).toBe('2 of 4 Links (group 2/2)');

			up(450, 200);
			expect(urls()).toEqual([['http://x.test/u1', 'http://x.test/u2']]);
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

		test('the next drag starts with no added groups', async () => {
			await setup();
			down(50, 50);
			move(450, 200);
			tap('z');
			tap('x');
			up(450, 200);

			drag([50, 50], [450, 200]);
			expect(urls()[1]).toEqual(['http://x.test/a', 'http://x.test/b']);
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
				other   = keyEvent('keydown', 'c');

			expect([repeat.defaultPrevented, release.defaultPrevented, other.defaultPrevented]).toEqual([true, true, false]);
			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(page.mock.calls.map(([e]) => e.key)).toEqual(['c', 'z']);
			document.body.removeEventListener('keydown', page);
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
			expect(label()).toBe('2 of 4 Links (group 1/2)');
			tap('z');
			expect(label()).toBe('2 of 4 Links (group 1/2, 1 added)');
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
			expect(label()).toBe('2 of 4 Links (group 1/2)');
			tap('q');
			expect(label()).toBe('2 of 4 Links (group 1/2, 1 added)');
		});

		test('an empty AddGroupKey turns adding off and leaves z to the page', async () => {
			await setup({ sync: { AddGroupKey: '' } });
			down(50, 50);
			move(450, 200);

			expect(tap('z')[0].defaultPrevented).toBe(false);
			expect(label()).toBe('2 of 4 Links (group 1/2)');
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

	test('a press after a lost release starts over, and its release leaves no lasso behind', () => {
		down(90, 90);
		move(210, 140);	// Around a.  Its release never comes, eg: the page stops the event

		down(290, 90);
		move(410, 140);	// Around b
		up(410, 140);
		jest.advanceTimersByTime(300);

		expect(container()).toBeNull();
		expect(sent().map(msg => msg.tUrls)).toEqual([['http://x.test/b']]);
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

describe('turned off with the toolbar button (Enabled pref) (#612)', () => {
	const setEnabled = (newValue) => browser.fireStorageChanged({ Enabled: { newValue, oldValue: !newValue } }, 'sync');

	test('a drag does nothing and leaves the press and the context menu to the page', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { Enabled: false } });

		let e = down(50, 50);
		move(450, 200);
		up(450, 200);
		let menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
		document.body.dispatchEvent(menu);

		expect(e.defaultPrevented).toBe(false);
		expect(menu.defaultPrevented).toBe(false);
		expect(container()).toBeNull();
		expect(sent()).toEqual([]);
	});

	test('a page that is already open follows the button at once, both ways', () => {
		setEnabled(false);
		drag([50, 50], [450, 200]);
		expect(sent()).toEqual([]);

		setEnabled(true);
		drag([50, 50], [450, 200]);
		expect(sent()).toHaveLength(1);
	});

	test('drag recovery after a context menu does not start a drag', async () => {
		cleanup();
		cleanup = trackListeners();
		await load({ sync: { Enabled: false } }, true);

		window.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		move(50, 50);
		move(450, 200);

		expect(run('SnapLinks.Dragging')).toBeFalsy();
		expect(sent()).toEqual([]);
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
