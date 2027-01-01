/**
 * @jest-environment jsdom
 */
'use strict';

/* global test, expect, describe, beforeEach, jest, require */

const { loadScriptsInDom }                            = require('./_support/loadScripts');
const { place, setDocumentSize, stubCheckVisibility } = require('./_support/dom');

const Scripts = [
	'StoragePrefs.js', 'CSP.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/SelectionRect.js',
	'content-scripts/ElementIndexer.js', 'content-scripts/CategorizedCollection.js',
];

let run;

/** Gives the element an open shadow root with the HTML and returns the root */
const shadow = (host, html) => {
	let root = host.attachShadow({ mode: 'open' });
	root.innerHTML = html;
	return root;
};
const byId = (id, root = document) => root.getElementById(id);

beforeEach(() => {
	document.body.innerHTML = '';
	({ run } = loadScriptsInDom(Scripts, undefined, ['LastModifierKeys', 'ElemDocRects', 'SvgOverlay']));
	run(`Prefs = { DevMode: false, IndexBuckets: 10, DisableFontWeightFiltering: true }`);
	run('LastModifierKeys = 0');
});

describe('QueryAll', () => {
	const ids = (...args) => run('QueryAll')(document, ...args).map(el => el.id);

	test('finds the elements in nested shadow roots, in page order, and reports the roots', () => {
		document.body.innerHTML = '<a id="1" href="/1"></a><div id="host"></div><a id="5" href="/5"></a>';
		let outer = shadow(byId('host'), '<a id="2" href="/2"></a><div id="inner"></div><a id="4" href="/4"></a>'),
			inner = shadow(byId('inner', outer), '<a id="3" href="/3"></a>'),
			roots = [];

		expect(ids('a', roots)).toEqual(['1', '2', '3', '4', '5']);
		expect(roots).toEqual([outer, inner]);
	});

	test.each([
		['a component with role="checkbox"', '<div id="host" role="checkbox"></div>', ['host']],
		['a component with aria-checked', '<div id="host" role="menuitemcheckbox" aria-checked="true"></div>', ['host']],
		['a component with role="button"', '<div id="host" role="button"></div>', ['host']],
		['a component inside a role="checkbox" element', '<div id="outer" role="checkbox"><p><span id="host"></span></p></div>', ['outer']],
	])('does not look into %s: the control inside is the same one, and both would be clicked', (_label, html, expected) => {
		document.body.innerHTML = html;
		shadow(byId('host'), '<input id="box" type="checkbox">');

		expect(ids('input, [role="checkbox"], [role="button"], [aria-checked]')).toEqual(expected);
	});

	test('looks into a component with role="link", the link inside it has the address', () => {
		document.body.innerHTML = '<div id="host" role="link"></div>';
		shadow(byId('host'), '<a id="link" href="/1"></a>');

		expect(ids('a[href], [role="link"]')).toEqual(['host', 'link']);
	});

	test('a closed shadow root stays closed', () => {
		document.body.innerHTML = '<div id="host"></div>';
		byId('host').attachShadow({ mode: 'closed' }).innerHTML = '<a id="1" href="/1"></a>';

		expect(ids('a')).toEqual([]);
	});
});

describe('IsWithin', () => {
	test('looks through slots and shadow roots, where contains() does not', () => {
		document.body.innerHTML = '<a id="page" href="/"><div id="host"><span id="text">Text</span></div></a><p id="other"></p>';
		let root     = shadow(byId('host'), '<a id="link" href="/1"><slot></slot></a><i id="icon"></i>'),
			IsWithin = run('IsWithin');

		expect(IsWithin(byId('text'), byId('link', root))).toBe(true);
		expect(IsWithin(byId('icon', root), byId('page'))).toBe(true);
		expect(IsWithin(byId('link', root), byId('link', root))).toBe(true);
		expect(IsWithin(byId('icon', root), byId('link', root))).toBe(false);
		expect(IsWithin(byId('other'), byId('page'))).toBe(false);
		expect(IsWithin(null, byId('page'))).toBe(false);
	});
});

describe('ElementText', () => {
	const textOf = (elem) => run('ElementText')(elem).replace(/\s+/g, ' ').trim();

	test('reads the text put into a slot, in the order it shows, and leaves hidden elements out', () => {
		document.body.innerHTML = '<div id="host">Plain <b>bold</b><i style="display: none">hidden</i></div>';
		let root = shadow(byId('host'), '<a id="link" href="/"><span>Read </span><slot></slot><span> now</span></a>');

		expect(textOf(byId('link', root))).toBe('Read Plain bold now');
	});

	test('adds a space only where a new line starts: around a block and at a <br>', () => {
		// jsdom does not say that a <b> is inline
		document.body.innerHTML = '<div id="host">Fo<b style="display: inline">o</b><p>Block</p>One<br>Two</div>';
		let root = shadow(byId('host'), '<a id="link" href="/"><slot></slot></a>');

		expect(textOf(byId('link', root))).toBe('Foo Block One Two');
	});

	test('leaves out the text of a hidden slot', () => {
		document.body.innerHTML = '<div id="host">Hidden</div>';
		let root = shadow(byId('host'), '<a id="link" href="/">Shown<slot style="visibility: hidden"></slot></a>');

		expect(textOf(byId('link', root))).toBe('Shown');
	});

	test('reads a slot inside a slot, and a slot\'s own text when nothing is put into it', () => {
		document.body.innerHTML = '<div id="host">Text</div>';
		let outer = shadow(byId('host'), '<div id="inner"><slot></slot></div>'),
			inner = shadow(byId('inner', outer), '<a id="link" href="/"><slot></slot><slot name="empty">default</slot></a>');

		expect(textOf(byId('link', inner))).toBe('Text default');
	});

	test('reads what is inside a <slot> that is in no shadow root, or is not an HTML element', () => {
		document.body.innerHTML = '<a id="stray" href="/"><slot>Stray</slot></a><a id="svg" href="/"><svg><slot></slot></svg>Text</a>';

		expect(textOf(byId('stray'))).toBe('Stray');
		expect(textOf(byId('svg'))).toBe('Text');
	});

	test('without a slot it is the innerText', () => {
		expect(run('ElementText')({ innerText: 'Shown', textContent: 'Shown and hidden' })).toBe('Shown');
		expect(run('ElementText')({ textContent: 'SVG' })).toBe('SVG');
		expect(run('ElementText')({})).toBe('');
	});
});

describe('ElementIndexer', () => {
	let indexer;

	/** Indexes the page as it is now.  The element at every point is pageHit, and in a shadow root the first of rootHits' elements for it */
	const index = (pageHit, rootHits = new Map()) => {
		document.body.insertAdjacentHTML('beforeend', '<div class="SnapLinksContainer"><svg id="overlay"></svg></div>');
		setDocumentSize(1000, 1000);
		stubCheckVisibility();
		document.elementFromPoint = jest.fn(() => pageHit);
		for(let [root, hits] of rootHits)
			root.elementsFromPoint = jest.fn(() => hits);

		run('ElemDocRects = new RectMapper()');
		run('SvgOverlay = { Release() {} }').Overlay = byId('overlay');
		indexer = new(run('ElementIndexer'))();
		indexer.UpdateIndex();
	};
	const search = () => indexer.Search(new(run('Rect'))(0, 0, 200, 200)).All.map(el => el.id);
	const box    = [10, 10, 40, 110];

	test('a link in nested shadow roots is selected', () => {
		document.body.innerHTML = '<div id="host"></div>';
		let outer = shadow(byId('host'), '<div id="inner"></div>'),
			inner = shadow(byId('inner', outer), '<a id="link" href="/1">1</a>'),
			link  = place(byId('link', inner), box);

		index(byId('host'), new Map([[outer, [byId('inner', outer)]], [inner, [link]]]));
		expect(search()).toEqual(['link']);
	});

	test('a link covered by an element of the page is not, though its own root finds it (Firefox)', () => {
		document.body.innerHTML = '<div id="host"></div><div id="cover"></div>';
		let root = shadow(byId('host'), '<a id="link" href="/1">1</a>'),
			link = place(byId('link', root), box);

		index(byId('cover'), new Map([[root, [link]]]));
		expect(search()).toEqual([]);
	});

	test('a link whose text the page puts into a slot is selected, hit on that text or on an element in the slot', () => {
		document.body.innerHTML = '<div id="host"><b id="bold">1</b></div>';
		let root = shadow(byId('host'), '<a id="link" href="/1"><slot></slot></a>'),
			link = place(byId('link', root), box);

		index(byId('bold'), new Map([[root, [byId('bold'), link]]]));
		expect(search()).toEqual(['link']);

		index(byId('host'), new Map([[root, [link, byId('host')]]]));
		expect(search()).toEqual(['link']);
	});

	test('a link of the page whose center is inside a component in it is selected', () => {
		document.body.innerHTML = '<a id="link" href="/1"><div id="icon"></div></a>';
		shadow(byId('icon'), '<svg></svg>');
		place(byId('link'), box);

		index(byId('icon'));
		expect(search()).toEqual(['link']);
	});

	// Chrome finds the component itself for such a point, Firefox nothing
	test.each([['Chrome', true], ['Firefox', false]])('pointer-events: none (%s): the visible link and checkbox are selected, not the hidden ones', (browser, findsHost) => {
		document.body.innerHTML = '<div id="host"></div>';
		let root = shadow(byId('host'), `<a id="link" href="/1" style="pointer-events: none">1</a>
			<a id="hidden" href="/2" style="pointer-events: none; visibility: hidden">2</a>`);

		place(byId('link', root), box);
		place(byId('hidden', root), [110, 10, 140, 110]);
		index(byId('host'), new Map([[root, findsHost ? [byId('host')] : []]]));
		expect(search()).toEqual(['link']);

		document.body.innerHTML = '<div id="host"></div>';
		root = shadow(byId('host'), '<input id="check" type="checkbox" style="pointer-events: none; opacity: 0">');
		place(byId('check', root), box);
		index(byId('host'), new Map([[root, findsHost ? [byId('host')] : []]]));
		expect(search()).toEqual(['check']);
	});

	test('a checkbox also covers the label for it in its own shadow root', () => {
		document.body.innerHTML = '<div id="host"></div><label id="other" for="check"></label>';
		let root = shadow(byId('host'), '<input id="check" type="checkbox"><label id="label" for="check"></label>');

		place(byId('check', root), [0, 0, 10, 10]);
		place(byId('label', root), [0, 20, 10, 40]);
		place(byId('other'), [500, 0, 510, 10]);

		expect(new(run('RectMapper'))().get(byId('check', root)).map(r => [r.top, r.left])).toEqual([[0, 0], [0, 20]]);
	});

	test('a scroll inside a shadow root, which the document does not hear of, updates the positions once', () => {
		document.body.innerHTML = '<div id="host"></div>';
		let root  = shadow(byId('host'), '<div id="scroller"></div>'),
			count = 0;

		index(byId('host'));
		run('pub(DocSizeChanged, {})');	// The page is queried again during a drag: still one listener
		expect(indexer.Elements.size).toBe(0);
		run('(fn) => sub(ElementPositionsChanged, fn)')(() => count++);
		byId('scroller', root).dispatchEvent(new Event('scroll'));

		expect(count).toBe(1);
	});
});
