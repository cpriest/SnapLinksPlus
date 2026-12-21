/**
 * @jest-environment jsdom
 */
'use strict';

/* global test, expect, describe, beforeEach, afterEach, jest, require */

const { loadScriptsInDom }                              = require('./_support/loadScripts');
const { build, setDocumentSize, stubEmptyLayout, trackListeners } = require('./_support/dom');

const Scripts = ['StoragePrefs.js', 'CSP.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/SelectionRect.js', 'content-scripts/CategorizedCollection.js'];

let run, selection, published, cleanup;

const container = () => document.querySelector('.SnapLinksContainer');
const label     = () => selection.elRect.firstElementChild;

beforeEach(async () => {
	cleanup = trackListeners();
	stubEmptyLayout();
	build('');
	setDocumentSize(1000, 800);

	({ run } = loadScriptsInDom(Scripts, undefined, ['LastModifierKeys']));
	await run('DOMReady');

	published = [];
	run('(log) => { sub(DragRectChanged, d => log.push({ ...d, dims: { ...d.dims } })); }')(published);

	selection = new(run('SelectionRect'))();
});

afterEach(() => cleanup());

describe('construction', () => {
	test('builds a hidden container, positioned by its own inline style rather than a style node (#527)', () => {
		let el = selection.elContainer;
		expect(el.style.display).toBe('none');
		expect(el.querySelector('.SL_SelectionRect > .SL_SelectionLabel')).not.toBeNull();
		expect(document.querySelector('style')).toBeNull();
		let { position, top, left, pointerEvents } = el.style;
		expect({ position, top, left, pointerEvents }).toEqual({ position: 'absolute', top: '0px', left: '0px', pointerEvents: 'none' });
		expect(selection.elRect.style.position).toBe('absolute');
		expect(selection.elRect.style.outline).toMatch(/dashed/);
		expect(label().style.position).toBe('absolute');
	});

	test('leaves the page alone: the container goes in only when the lasso shows (#355)', () => {
		expect(container()).toBeNull();
	});

	test('announces the container so the SVG overlay can attach to it', () => {
		let announced = [];
		run('(log) => { sub(ContainerElementCreated, c => log.push(c)); }')(announced);

		let second = new(run('SelectionRect'))();

		expect(announced).toEqual([second.elContainer]);
	});
});

describe('SetBottomRight', () => {
	test('sizes and positions the selection element and shows the container once it is large enough', () => {
		selection.SetOrigin(100, 200).SetBottomRight(300, 500);

		expect(selection.elRect.style).toMatchObject({ top: '100px', left: '200px', height: '200px', width: '300px' });
		expect(container().style.display).toBe('');
		expect(published).toEqual([expect.objectContaining({ visible: true, dims: expect.objectContaining({ top: 100, left: 200, bottom: 300, right: 500 }) })]);
	});

	test('stays hidden, and reports not visible, until the drag exceeds Activation_Min', () => {
		selection.SetOrigin(100, 200).SetBottomRight(103, 204);

		expect(selection.elContainer.style.display).toBe('none');
		expect(container()).toBeNull();
		expect(published.map(p => p.visible)).toEqual([false]);
	});

	test('publishes nothing when the size has not changed', () => {
		selection.SetOrigin(100, 200).SetBottomRight(300, 500);
		selection.SetBottomRight(300, 500);

		expect(published).toHaveLength(1);
	});

	test('dragging up and to the left still produces a normalized rect', () => {
		selection.SetOrigin(300, 500).SetBottomRight(100, 200);

		expect(published[0].dims).toMatchObject({ top: 100, left: 200, bottom: 300, right: 500 });
	});

	test('the selection is clipped to the document, less the 3px outline', () => {
		selection.SetOrigin(100, 200).SetBottomRight(5000, 5000);

		expect(published[0].dims).toMatchObject({ bottom: 797, right: 997 });
	});
});

describe('IsLargeEnoughToActivate', () => {
	test.each([
		[5, 5, false], [6, 0, true], [0, 6, true], [0, 0, false],
	])('%ipx wide by %ipx high → %s', (width, height, expected) => {
		selection.SetOrigin(100, 100).SetBottomRight(100 + height, 100 + width);

		expect(selection.IsLargeEnoughToActivate()).toBe(expected);
	});
});

describe('link counter', () => {
	const select = (...hrefs) => {
		let links = hrefs.map(href => ({ href }));
		run('(c) => pub(ElementsSelected, c)')({ Links: links });
	};
	/** Selects a CategorizedCollection of the given markup, ALT held so font weight filtering (which needs layout) is skipped */
	const selectMarkup = (html) => {
		run('LastModifierKeys = ALT');
		run('(c) => pub(ElementsSelected, c)')(new(run('CategorizedCollection'))(Object.values(build(html))));
	};

	test('counts distinct hrefs', () => {
		select('http://a/', 'http://b/', 'http://a/');

		expect(label().textContent).toBe('2 Links');
	});

	/* eslint-disable max-len -- one line of markup per case */
	test.each([
		['only checkboxes', '<input id="c1" type="checkbox"><input id="c2" type="checkbox"><input id="c3" type="checkbox">', '3 Checkboxes'],
		['only radio buttons', '<input id="r1" type="radio"><input id="r2" type="radio">', '2 Radio Buttons'],
		['more checkboxes than links', '<a id="a" href="/a"></a><input id="c1" type="checkbox"><input id="c2" type="checkbox">', '2 Checkboxes (group 1/2)'],
		['more links than checkboxes', '<a id="a" href="/a"></a><a id="b" href="/b"></a><input id="c1" type="checkbox">', '2 Links (group 1/2)'],
		['only buttons', '<button id="b1">Save</button><button id="b2">Share</button>', '2 Clickable'],
		['more buttons than checkboxes (#282)', '<button id="b1">Save</button><button id="b2">Share</button><input id="c1" type="checkbox">', '1 Checkboxes (group 1/2)'],
		['more buttons than links (#282)', '<button id="b1">Save</button><button id="b2">Share</button><a id="a" href="/a"></a>', '1 Links (group 1/2)'],
		['links to one page outnumbering checkboxes', '<a id="a" href="/a"></a><a id="b" href="/a"></a><a id="c" href="/a"></a><input id="c1" type="checkbox"><input id="c2" type="checkbox">', '1 Links (group 1/2)'],
	])('counts the greatest category, which the action acts upon (#416): %s', (_label, html, expected) => {
		selectMarkup(html);

		expect(label().textContent).toBe(expected);
	});
	/* eslint-enable max-len */

	test.each([
		[true, '1 Links'],
		[false, '3 Links'],
	])('with SmartDuplicateDetection %s, links to the same page count %s', (on, expected) => {
		run('(on) => { Prefs = { ...Prefs, SelectionLabel_CursorMargin: 2, ShowNumberOfLinks: true, SmartDuplicateDetection: on }; }')(on);
		select('https://a.test/x', 'https://a.test/x#top', 'http://www.a.test/x/?utm_source=feed');

		expect(label().textContent).toBe(expected);
	});

	test('pins to the bottom right of the rect for a normal drag', () => {
		selection.SetOrigin(100, 100).SetBottomRight(200, 200);
		select('http://a/');

		expect(label().style).toMatchObject({ right: '2px', left: '', bottom: '2px', top: '' });
	});

	test.each([
		['left', 200, 50, { right: '', left: '2px', bottom: '2px', top: '' }],
		['up', 50, 200, { right: '2px', left: '', bottom: '', top: '2px' }],
		['up and left', 50, 50, { right: '', left: '18px', bottom: '', top: '2px' }],
	])('moves to follow the cursor when dragging %s', (_dir, bottom, right, expected) => {
		selection.SetOrigin(100, 100).SetBottomRight(bottom, right);
		select('http://a/');

		expect(label().style).toMatchObject(expected);
	});

	test('lists each kind acted upon and how many groups were added (AddGroupKey)', () => {
		run('(c) => pub(ElementsSelected, c)')({
			ActTypes:      ['Links', 'Clickable'],
			Links:         [{ href: 'http://a/' }],
			FilteredLinks: [{ href: 'http://a/' }, { href: 'http://b/' }],
			Counts:        new Map([['Clickable', 3]]),
			AddedCount:    1,
			Groups:        [{ Key: 'Links 1650' }, { Key: 'Links 1240' }, { Key: 'Clickable 1440' }],
			GroupKey:      'Clickable 1440',
		});
		expect(label().textContent).toBe('1 of 2 Links + 3 Clickable (group 3/3, 1 added)');
	});

	test.each([
		['the left edge', 100, 0, 200, 300, { right: '2px', left: '', bottom: '2px', top: '' }],
		['the top edge', 0, 100, 200, 300, { right: '2px', left: '', bottom: '2px', top: '' }],
		['the left edge, dragging up', 200, 1, 100, 300, { right: '2px', left: '', bottom: '', top: '2px' }],
	])('stays at the cursor in a drag that starts at %s, where the rect is clipped a little', (_edge, top, left, bottom, right, expected) => {
		run('Prefs = { ...Prefs, SelectionLabel_CursorMargin: 2, ShowNumberOfLinks: true }');
		selection.SetOrigin(top, left).SetBottomRight(bottom, right);
		select('http://a/');

		expect(label().style).toMatchObject(expected);
	});

	test.each([
		['left', { left: -40.5, right: 200, top: 50, bottom: 70 }, 'translate(41px, 0px)'],
		['right', { left: 900, right: 1100, top: 50, bottom: 70 }, 'translate(-76px, 0px)'],
		['top', { left: 50, right: 200, top: -12, bottom: 10 }, 'translate(0px, 12px)'],
		['bottom', { left: 50, right: 200, top: 760, bottom: 782 }, 'translate(0px, -14px)'],
	])('a label that runs out of the window at the %s stays at the cursor, moved in only as far as it needs to', (_edge, box, expected) => {
		run('Prefs = { ...Prefs, SelectionLabel_CursorMargin: 2, ShowNumberOfLinks: true }');
		selection.SetOrigin(100, 100).SetBottomRight(200, 200);
		label().getBoundingClientRect = () => box;
		select('http://a/');
		expect(label().style).toMatchObject({ right: '2px', left: '', bottom: '2px', top: '', transform: expected });

		label().getBoundingClientRect = () => ({ left: 50, right: 200, top: 50, bottom: 70 });
		select('http://a/');
		expect(label().style.transform).toBe('');
	});

	test('is hidden when ShowNumberOfLinks is off', () => {
		run('Prefs = { ...Prefs, SelectionLabel_CursorMargin: 2, ShowNumberOfLinks: false }');
		select('http://a/');

		expect(label().style.display).toBe('none');
	});
});

describe('DOM lifecycle', () => {
	test('a press that does not become a lasso starts no drag and leaves the page alone, eg: a right-click in an editor (#355)', () => {
		let started = 0;
		run('(f) => sub(DragStarted, f)')(() => started++);
		selection.SetOrigin(100, 200).SetBottomRight(102, 203);

		expect([started, container()]).toEqual([0, null]);
	});

	test('DragStarted is published once, when the lasso is first large enough to show, and puts the container in the page', () => {
		let started = [];
		run('(f) => sub(DragStarted, f)')(() => started.push('started'));
		run('(f) => sub(DragRectChanged, f)')(d => d.visible && started.push(container() ? 'visible, in the page' : 'visible'));

		selection.SetOrigin(100, 200).SetBottomRight(300, 500).SetBottomRight(320, 520);

		expect(started).toEqual(['started', 'visible, in the page', 'visible, in the page']);
		expect(container()).toBe(selection.elContainer);
	});

	test('the rect is outlined in SelectionRectColor, read at each drag so a color chosen in the options needs no reload', () => {
		selection.SetOrigin(100, 200).SetBottomRight(300, 500);
		expect(selection.elRect.style.outlineColor).toMatch(/^(#009900|rgb\(0, 153, 0\))$/);

		run('pub(DragCompleted, {})');
		run('Prefs = { ...DefaultPrefs, SelectionRectColor: "#ff8800" }');
		selection.SetOrigin(100, 200).SetBottomRight(300, 500);
		expect(selection.elRect.style.outlineColor).toMatch(/^(#ff8800|rgb\(255, 136, 0\))$/);
	});

	test('the container is moved to the top left corner of the page at each drag, also when the page offsets it (eg: a body margin)', () => {
		let style = selection.elContainer.style;
		// Laid out 8px right and 16px down, plus its own margins
		selection.elContainer.getClientRects = () => [{ left: 8 + (parseFloat(style.marginLeft) || 0), top: 16 + (parseFloat(style.marginTop) || 0) }];

		for(let drag = 1; drag <= 2; drag++) {
			selection.SetOrigin(100, 200).SetBottomRight(300, 500);
			expect([drag, style.marginLeft, style.marginTop]).toEqual([drag, '-8px', '-16px']);
			run('pub(DragCompleted, {})');
		}
	});

	test('the container is moved back down when the page lies above the window, eg: a pop-up locks the scrolled page behind it', () => {
		let style = selection.elContainer.style;
		selection.elContainer.getClientRects = () => [{ left: -40.5, top: -1301.25 }];

		selection.SetOrigin(100, 200).SetBottomRight(300, 500);

		expect([style.marginLeft, style.marginTop]).toEqual(['40.5px', '1301.25px']);
	});

	test('DragCompleted removes it, hides the container and resets the rect', () => {
		selection.SetOrigin(100, 200).SetBottomRight(300, 500);

		run('pub(DragCompleted, {})');

		expect(container()).toBeNull();
		expect(selection.elContainer.style.display).toBe('none');
		expect(selection.dims).toMatchObject({ width: 0, height: 0 });
	});

	test('each drag shows the container in the top layer, above the page\'s z-indexes and its open <dialog>', () => {
		let showPopover = jest.spyOn(HTMLElement.prototype, 'showPopover');
		try {
			for(let drag = 1; drag <= 2; drag++) {
				selection.SetOrigin(100, 200).SetBottomRight(300, 500).SetBottomRight(320, 520);
				expect(showPopover.mock.contexts).toEqual(Array(drag).fill(container()));
				run('pub(DragCompleted, {})');
			}
			expect(selection.elContainer.getAttribute('popover')).toBe('manual');	// 'auto' would close the page's own popovers
		} finally {
			showPopover.mockRestore();
		}
	});

	test('only the rect is visible, not the container: a page\'s ::backdrop rule would dim the page, and ::backdrop inherits visibility', () => {
		expect([selection.elContainer.style.visibility, selection.elRect.style.visibility]).toEqual(['hidden', 'visible']);
	});
});

describe('site CSS resets (#567)', () => {
	test('a `background-color: inherit` reset does not paint the selection rect opaque', () => {
		// notepad-plus-plus.org resets every element to `background-color: inherit`, so the rect inherited the opaque page background.
		// The extension's inline styles win over the site's rule.
		let siteStyle = document.createElement('style');
		siteStyle.textContent = 'html { background-color: #fefefe; } *, *::before, *::after { background-color: inherit; }';
		document.head.appendChild(siteStyle);

		let second = new(run('SelectionRect'))();
		second.SetOrigin(100, 200).SetBottomRight(300, 500);

		expect(getComputedStyle(second.elRect).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		expect(getComputedStyle(second.elContainer).backgroundColor).toBe('rgba(0, 0, 0, 0)');

		siteStyle.remove();
	});
});

describe('selection rect outline', () => {
	test('is a 3px dashed line', () => {
		expect(selection.elRect.style.outline.split(' ')).toEqual(expect.arrayContaining(['3px', 'dashed']));
	});
});
