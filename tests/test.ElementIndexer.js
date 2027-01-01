/**
 * @jest-environment jsdom
 */
'use strict';

/* global test, expect, describe, beforeEach, jest, require */

const { loadScriptsInDom }                    = require('./_support/loadScripts');
const { place, build, setDocumentSize, stubHitTesting, stubCheckVisibility } = require('./_support/dom');

const Scripts = [
	'StoragePrefs.js', 'CSP.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/SelectionRect.js',
	'content-scripts/ElementIndexer.js', 'content-scripts/CategorizedCollection.js',
];

let run, Rect;

beforeEach(() => {
	({ run } = loadScriptsInDom(Scripts, undefined, ['LastModifierKeys', 'ElemDocRects', 'SvgOverlay']));
	Rect = run('Rect');

	run(`Prefs = { DevMode: false, IndexBuckets: 10, DisableFontWeightFiltering: true,
		Debug_Measure_IndexingSpeed: false, Debug_Measure_SearchSpeed: false, Debug_Show_IndexBoundaryMarkers: false,
		Debug_Log_OutOfBoundElements: false, Debug_Show_ObscuredMarks: false }`);
	run('LastModifierKeys = 0');
});

describe('RectMapper', () => {
	let mapper;

	beforeEach(() => {
		mapper = new(run('RectMapper'))();
	});

	describe('GetElementRects', () => {
		test('applies the scroll offset to turn client rects into document rects', () => {
			let { a } = build('<a id="a" href="/"></a>');
			place(a, [10, 20, 30, 60]);

			let [r] = mapper.get(a, { x: 5, y: 100 });

			expect(r).toMatchObject({ top: 110, left: 25, bottom: 130, right: 65 });
		});

		test('drops rects with no width or height', () => {
			let { a } = build('<a id="a" href="/"></a>');
			place(a, [10, 20, 30, 60], [10, 20, 10, 60], [10, 20, 30, 20]);

			expect(mapper.get(a)).toHaveLength(1);
		});

		test('an anchor also covers the IMG elements inside it', () => {
			let { a, img } = build('<a id="a" href="/"><img id="img"></a>');
			place(a, [0, 0, 10, 10]);
			place(img, [20, 0, 40, 10]);

			expect(mapper.get(a).map(r => r.top)).toEqual([0, 20]);
		});

		test('an anchor also covers the inline SVG elements inside it', () => {
			let { a, svg } = build('<a id="a" href="/"><svg id="svg"></svg></a>');
			place(a, [0, 0, 10, 10]);
			place(svg, [50, 0, 60, 10]);

			expect(mapper.get(a).map(r => r.top)).toEqual([0, 50]);
		});

		test('a checkbox also covers its wrapping label', () => {
			let { cb, lbl } = build('<label id="lbl"><input id="cb" type="checkbox"> text</label>');
			place(cb, [0, 0, 10, 10]);
			place(lbl, [0, 0, 10, 80]);

			expect(mapper.getBounding(cb)).toMatchObject({ left: 0, right: 80 });
		});

		test('a radio button also covers labels that point at it with for=', () => {
			let { rd, l1, l2 } = build('<input id="rd" type="radio"><label id="l1" for="rd"></label><label id="l2" for="rd"></label>');
			place(rd, [0, 0, 10, 10]);
			place(l1, [0, 20, 10, 40]);
			place(l2, [30, 0, 40, 10]);

			expect(mapper.get(rd)).toHaveLength(3);
		});

		test('a checkbox whose id holds a quote, eg: a 13" filter in a shop', () => {
			let { f, l } = build('<div id="f"><input type="checkbox"></div><label id="l"></label>'),
				cb       = f.firstElementChild;

			cb.id = l.htmlFor = 'size-13"';
			place(cb, [10, 10, 20, 20]);
			place(l, [10, 30, 20, 90]);

			expect(mapper.get(cb).map(r => [r.top, r.left, r.bottom, r.right])).toEqual([[10, 10, 20, 20], [10, 30, 20, 90]]);
		});

		test('other input types do not pick up labels', () => {
			let { t, l } = build('<input id="t" type="text"><label id="l" for="t"></label>');
			place(t, [0, 0, 10, 10]);
			place(l, [0, 20, 10, 40]);

			expect(mapper.get(t)).toHaveLength(1);
		});
	});

	describe('getBounding', () => {
		test('is the smallest rect containing every element rect', () => {
			let { a } = build('<a id="a" href="/"></a>');
			place(a, [10, 50, 20, 60], [40, 10, 50, 30]);

			expect(mapper.getBounding(a)).toMatchObject({ top: 10, left: 10, bottom: 50, right: 60 });
		});

		test('is an empty Rect for an element with no layout', () => {
			let { a } = build('<a id="a" href="/"></a>');
			place(a);

			expect(mapper.getBounding(a)).toMatchObject({ width: 0, height: 0 });
		});
	});

	describe('font score', () => {
		test.each([
			['bold', 700], ['normal', 400], ['600', 600], ['', 400],
		])('TranslateWeight(%j) = %d', (weight, expected) => {
			expect(mapper.TranslateWeight(weight)).toBe(expected);
		});

		test('combines font size and weight, and caches per element until cleared', () => {
			let { a } = build('<a id="a" href="/" style="font-size: 16px; font-weight: 700"></a>');
			let spy   = jest.spyOn(window, 'getComputedStyle');

			expect(mapper.GetFontScore(a)).toBe(16 * 100 + 70);
			mapper.GetFontScore(a);
			expect(spy).toHaveBeenCalledTimes(1);

			mapper.clear();
			mapper.GetFontScore(a);
			expect(spy).toHaveBeenCalledTimes(2);
			spy.mockRestore();
		});

		test('a fractional font size scores below the next whole size up', () => {
			let { a, b } = build('<a id="a" href="/" style="font-size: 12.5px"></a><a id="b" href="/" style="font-size: 13px"></a>');

			expect(mapper.GetFontScore(a)).toBeLessThan(mapper.GetFontScore(b));
		});

		test.each([
			['an H3', '<h3 id="h" style="font-size: 20px; font-weight: 400">Title</h3>'],
			['a role="heading" element', '<div id="h" role="heading" style="font-size: 20px; font-weight: 400">Title</div>'],
		])('a link scores as high as %s inside it, the title of a search result (#526)', (_label, heading) => {
			let { a, h } = build(`<a id="a" href="/" style="font-size: 13px; font-weight: 400">${heading}<cite>example.com</cite></a>`);
			place(h, [0, 0, 24, 60]);

			expect(mapper.GetFontScore(a)).toBe(20 * 100 + 40);
		});

		test.each([
			['hidden (no box)', []],
			['screen reader text (a 1px box)', [[0, 0, 1, 1]]],
		])('a heading inside a link that is %s does not count', (_label, rects) => {
			let { a, h } = build('<a id="a" href="/" style="font-size: 14px; font-weight: 400"><h1 id="h" style="font-size: 32px">Site</h1><img></a>');
			place(h, ...rects);

			expect(mapper.GetFontScore(a)).toBe(14 * 100 + 40);
		});

		test('larger text that is not a heading, eg: an icon font ligature, does not raise a link\'s score', () => {
			let { a } = build('<a id="a" href="/" style="font-size: 13px; font-weight: 400"><span style="font-size: 24px">share</span></a>');

			expect(mapper.GetFontScore(a)).toBe(13 * 100 + 40);
		});
	});

	test.each(['DocSizeChanged', 'ElementPositionsChanged'])('the font cache is discarded on %s', (channel) => {
		let { a } = build('<a id="a" href="/" style="font-size: 16px"></a>');
		let spy   = jest.spyOn(window, 'getComputedStyle');

		mapper.GetFontScore(a);
		run(`pub(${channel}, {})`);
		mapper.GetFontScore(a);

		expect(spy).toHaveBeenCalledTimes(2);
		spy.mockRestore();
	});
});

describe('ElementIndexer', () => {
	let indexer;

	/**
	 * A 1000px tall, 1000px wide document with the SnapLinks container present.
	 * Elements are placed 100px apart vertically so each lands in its own bucket (IndexBuckets = 10).
	 */
	const setup = (html, positions, { obscuredBy = {} } = {}) => {
		let els = build(`${html}<div class="SnapLinksContainer"><svg id="overlay" class="SnapLinksHighlighter"></svg></div>`);

		for(let [id, rect] of Object.entries(positions))
			place(els[id], rect);

		setDocumentSize(1000, 1000);
		stubHitTesting(positions, els, obscuredBy);
		stubCheckVisibility();

		run('ElemDocRects = new RectMapper()');
		run('SvgOverlay = { AddRect() {}, AddPoint() {}, AddIndexBoundaryMark() {}, Release() {} }').Overlay = els.overlay;
		indexer = new(run('ElementIndexer'))();

		return els;
	};

	const search = (top, left, bottom, right) => indexer.Search(new Rect(top, left, bottom, right));
	const ids    = (collection) => collection.All.map(el => el.id).sort();

	describe('which elements are indexed', () => {
		test('includes links, buttons, checkboxes, radios and ARIA widgets', () => {
			setup(`<a id="a" href="/x"></a><input id="b" type="button"><input id="s" type="submit"><input id="r" type="reset">
					<input id="c" type="checkbox"><input id="d" type="radio"><button id="e"></button>
					<div id="f" aria-checked="true"></div><div id="g" role="link"></div>`,
				Object.fromEntries('abcdefg'.split('').concat(['s', 'r']).map((id, i) => [id, [i * 10, 0, i * 10 + 5, 50]])));

			expect(Array.from(indexer.Elements).map(el => el.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'r', 's']);
		});

		test('excludes anchors without an href, text inputs and elements with no size', () => {
			setup('<a id="named"></a><a id="empty" href=""></a><input id="t" type="text"><a id="zero" href="/z"></a><a id="ok" href="/ok"></a>',
				{ named: [0, 0, 10, 10], empty: [0, 0, 10, 10], t: [0, 0, 10, 10], zero: [20, 0, 20, 10], ok: [40, 0, 50, 10] });

			expect(Array.from(indexer.Elements).map(el => el.id)).toEqual(['ok']);
		});
	});

	describe('Search', () => {
		const html = '<a id="top" href="/1"></a><a id="mid" href="/2"></a><a id="low" href="/3"></a>';
		const rects = { top: [10, 10, 40, 110], mid: [410, 10, 440, 110], low: [810, 10, 840, 110] };

		test('returns the elements intersecting the selection', () => {
			setup(html, rects);
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 500, 200))).toEqual(['mid']);
		});

		test('a selection spanning several buckets finds everything inside, in any bucket', () => {
			setup(html, rects);
			indexer.UpdateIndex();

			expect(ids(search(0, 0, 900, 200))).toEqual(['low', 'mid', 'top']);
		});

		test('partially overlapping elements are included', () => {
			setup(html, rects);
			indexer.UpdateIndex();

			expect(ids(search(430, 100, 500, 300))).toEqual(['mid']);
		});

		test('elements outside the selection are excluded', () => {
			setup(html, rects);
			indexer.UpdateIndex();

			expect(ids(search(100, 0, 300, 200))).toEqual([]);
			expect(ids(search(400, 200, 500, 300))).toEqual([]);
		});

		test('an element covered by another element is excluded', () => {
			setup(`${html}<div id="cover"></div>`, { ...rects, cover: [405, 5, 445, 115] }, { obscuredBy: { mid: 'cover' } });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 500, 200))).toEqual([]);
		});

		test('a pointer-events: none element hit-tested through to an ancestor is not considered covered', () => {
			// elementFromPoint skips pointer-events: none elements and returns the ancestor behind them (#552)
			setup('<div id="page"><input id="bare" type="checkbox" style="pointer-events: none">' +
					'<div id="wrap"><input id="cb" type="checkbox" style="pointer-events: none"></div></div>',
				{ wrap: [405, 5, 445, 50], page: [200, 0, 460, 60], bare: [210, 10, 240, 40], cb: [410, 10, 440, 40] });
			indexer.UpdateIndex();

			expect(ids(search(200, 0, 460, 60))).toEqual(['bare', 'cb']);
		});

		test.each([
			['visibility: hidden', 'visibility: hidden; pointer-events: none'],
			['opacity: 0', 'opacity: 0; pointer-events: none'],
		])('links in a closed menu (%s; pointer-events: none) are not selected', (name, style) => {
			setup(`<div id="page"><div id="menu" style="${style}"><a id="hidden" href="/1">1</a></div><a id="shown" href="/2">2</a></div>`,
				{ hidden: [210, 10, 240, 40], shown: [310, 10, 340, 40], page: [200, 0, 460, 60] },
				{ obscuredBy: { hidden: 'page' } });
			indexer.UpdateIndex();

			expect(ids(search(200, 0, 460, 60))).toEqual(['shown']);
		});

		test('a link that is transparent itself is not selected', () => {
			setup('<div id="page"><a id="hidden" href="/1" style="opacity: 0; pointer-events: none">1</a></div>',
				{ hidden: [210, 10, 240, 40], page: [200, 0, 460, 60] }, { obscuredBy: { hidden: 'page' } });
			indexer.UpdateIndex();

			expect(ids(search(200, 0, 460, 60))).toEqual([]);
		});

		test.each([
			['checkbox', ['cb']],
			['radio', ['cb']],
			['button', []],
			['submit', []],
			['reset', []],
		])('a transparent pointer-events: none %s over a drawn box selects %j', (type, expected) => {
			setup(`<div id="wrap"><input id="cb" type="${type}" style="opacity: 0; pointer-events: none"></div>`,
				{ cb: [410, 10, 440, 40], wrap: [405, 5, 445, 50] }, { obscuredBy: { cb: 'wrap' } });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual(expected);
		});

		test.each([
			['<button id="el">Save</button>', []],
			['<input id="el" type="button">', []],
			['<input id="el" type="submit">', []],
			['<input id="el" type="reset">', []],
			['<div id="el" role="button">Save</div>', []],
			['<a id="el" href="/1">Save</a>', ['el']],
			['<a id="el" href="/1" role="button">Save</a>', ['el']],
			['<button id="el" role="checkbox">Save</button>', ['el']],
		])('a visible %s with pointer-events: none selects %j', (html, expected) => {
			let { el } = setup(`<div id="wrap">${html}</div>`, { el: [410, 10, 440, 40], wrap: [405, 5, 445, 50] }, { obscuredBy: { el: 'wrap' } });
			el.style.pointerEvents = 'none';
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual(expected);
		});

		test('an element whose center is in the last half pixel of the window, where Chrome finds nothing, does not stop the search', () => {
			setup('<a id="a" href="/1">1</a><a id="b" href="/2">2</a>', { a: [window.innerHeight - 10.4, 10, window.innerHeight + 10, 40], b: [700, 10, 720, 40] });
			let find = document.elementFromPoint;
			document.elementFromPoint = (x, y) => (Math.round(y) < window.innerHeight ? find(x, y) : null);
			indexer.UpdateIndex();

			expect(ids(search(690, 0, 800, 60))).toEqual(['a', 'b']);
		});

		test('a pointer-events: none element covered by an unrelated element is still excluded', () => {
			setup('<input id="cb" type="checkbox" style="pointer-events: none"><div id="cover"></div>',
				{ cover: [405, 5, 445, 50], cb: [410, 10, 440, 40] });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual([]);
		});

		test('an element whose center is a descendant of itself, or a label, is not considered covered', () => {
			let els = setup('<a id="a" href="/1"><span id="inner">1</span></a><input id="cb" type="checkbox"><label id="lbl" for="cb"></label>',
				{ a: [10, 10, 40, 110], cb: [210, 10, 240, 40], lbl: [210, 10, 240, 40] },
				{ obscuredBy: { a: 'inner', cb: 'lbl' } });
			indexer.UpdateIndex();

			expect(ids(search(0, 0, 300, 200))).toEqual(['a', 'cb']);
			expect(els.inner).toBeDefined();
		});

		test('a checkbox whose center hits something inside its own label is not considered covered (#602)', () => {
			// Shopee's EDS checkbox: the input is display: none, and a span inside the label draws the box
			setup('<label id="lbl"><input id="cb" type="checkbox" style="display: none"><span id="box"></span></label>',
				{ cb: [410, 10, 440, 40], lbl: [410, 10, 440, 40], box: [410, 10, 440, 40] },
				{ obscuredBy: { cb: 'box' } });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual(['cb']);
		});

		test('the same through a <label for>: a hit on something inside it is not considered covered', () => {
			setup('<input id="cb" type="checkbox"><label id="lbl" for="cb"><span id="box"></span></label>',
				{ cb: [410, 10, 440, 40], lbl: [405, 5, 445, 50], box: [405, 5, 445, 50] },
				{ obscuredBy: { cb: 'box' } });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual(['cb']);
		});

		test('a checkbox whose center hits something inside another element\'s label is still considered covered', () => {
			setup('<input id="cb" type="checkbox"><label id="other"><span id="box"></span></label>',
				{ cb: [410, 10, 440, 40], other: [405, 5, 445, 50], box: [405, 5, 445, 50] },
				{ obscuredBy: { cb: 'box' } });
			indexer.UpdateIndex();

			expect(ids(search(400, 0, 460, 60))).toEqual([]);
		});

		test('a non-Rect argument yields an empty collection', () => {
			setup(html, rects);

			expect(indexer.Search(undefined).All).toEqual([]);
		});

		test('the highlights let document.elementFromPoint through while searching and get their own pointer-events back after (#527)', () => {
			let els = setup(`<svg id="page" class="SnapLinksHighlighter"></svg>${html}`, rects);
			indexer.UpdateIndex();
			let { style } = els.overlay;
			style.pointerEvents = 'auto';
			let seen;
			document.elementFromPoint.mockImplementation(() => { seen = [style.pointerEvents, els.page.style.pointerEvents]; return els.mid; });

			search(400, 0, 500, 200);

			expect(seen).toEqual(['none', '']);	// Our highlights, not a page element with the same class
			expect(style.pointerEvents).toBe('auto');
		});
	});

	describe('pub/sub integration', () => {
		const html = '<a id="a" href="/1"></a><a id="b" href="/2"></a>';

		test('DragRectChanged publishes ElementsSelected with a CategorizedCollection of the hits', () => {
			setup(html, { a: [10, 10, 40, 110], b: [610, 10, 640, 110] });
			let received = [];
			run('(fn) => sub(ElementsSelected, fn)')(c => received.push(c));

			run('(data) => pub(DragRectChanged, data)')({ dims: new Rect(600, 0, 700, 200), visible: true });

			expect(received).toHaveLength(1);
			expect(ids(received[0])).toEqual(['b']);
			expect(received[0].GreatestType).toBe(run('CT_LINKS'));
		});

		test('nothing is published for a rect that is not visible', () => {
			setup(html, { a: [10, 10, 40, 110], b: [610, 10, 640, 110] });
			let received = [];
			run('(fn) => sub(ElementsSelected, fn)')(c => received.push(c));

			run('(data) => pub(DragRectChanged, data)')({ dims: new Rect(600, 0, 700, 200), visible: false });

			expect(received).toEqual([]);
		});

		test('DragCompleted forgets the element set so the next drag re-queries the page', () => {
			let els = setup(html, { a: [10, 10, 40, 110], b: [610, 10, 640, 110] });
			let first = indexer.Elements;

			run('pub(DragCompleted, {})');
			els.a.remove();

			expect(indexer.Elements).not.toBe(first);
			expect(Array.from(indexer.Elements).map(el => el.id)).toEqual(['b']);
		});

		test('DocSizeChanged forgets the element set too, so links the page added during the drag are found (#141)', () => {
			setup(html, { a: [10, 10, 40, 110], b: [610, 10, 640, 110] });
			let first = indexer.Elements,
				added = Object.assign(document.createElement('a'), { id: 'c', href: '/3' });

			document.body.append(added);
			place(added, [910, 10, 940, 110]);
			run('pub(DocSizeChanged, {})');

			expect(indexer.Elements).not.toBe(first);
			expect(Array.from(indexer.Elements).map(el => el.id)).toEqual(['a', 'b', 'c']);
		});
	});
});
