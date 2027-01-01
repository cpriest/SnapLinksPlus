/**
 * @jest-environment jsdom
 */
'use strict';

/* global test, expect, describe, beforeEach, require */

const { loadScriptsInDom } = require('./_support/loadScripts');

const Declared = ['LastModifierKeys', 'ElemDocRects'];

let run, make, ElementsOf;

/** Builds elements from markup, returned in document order */
const build = (html) => {
	document.body.innerHTML = html;
	return Array.from(document.body.children);
};

/** Gives an element (or the one a selector finds) a size, jsdom has no layout */
const sized = (elem, width, height) => {
	elem = typeof elem == 'string' ? document.querySelector(elem) : elem;
	elem.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height });
};

/** Font scores are normally computed from layout, tests drive them through data-score */
const useScores = () => run('ElemDocRects = { GetFontScore: (el) => Number(el.dataset.score) }');

beforeEach(() => {
	({ run } = loadScriptsInDom(['StoragePrefs.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/CategorizedCollection.js'], undefined, Declared));
	run('Prefs = { DevMode: false, DisableFontWeightFiltering: true }');
	run('LastModifierKeys = 0');

	make       = (elems) => new(run('CategorizedCollection'))(elems);
	ElementsOf = (list) => list.map(el => el.id);
});

describe('categorizing by tag', () => {
	test('anchors with an href are links', () => {
		let c = make(build('<a id="a" href="http://x/">x</a>'));

		expect(ElementsOf(c.Links)).toEqual(['a']);
	});

	test('an anchor with href="" resolves to the page URL, so it is a link', () => {
		let c = make(build('<a id="a" href="">x</a>'));

		expect(ElementsOf(c.Links)).toEqual(['a']);
	});

	test.each([
		['no href at all (matched via role=button)', '<a id="a" role="button">x</a>'],
		['a javascript: href', '<a id="a" href="javascript:void(0)">x</a>'],
		['href="#"', '<a id="a" href="#">x</a>'],
		['href=" # "', '<a id="a" href=" # ">x</a>'],
		['the address of the same page and an empty #', '<a id="a" href="http://localhost/#">x</a>'],
	])('anchors with %s are clickable, not links', (_label, html) => {
		let c = make(build(html));

		expect(ElementsOf(c.Clickable)).toEqual(['a']);
		expect(c.Links).toEqual([]);
	});

	test('inputs and buttons are sorted by type', () => {
		let c = make(build(`
			<input id="sub" type="submit"><input id="rst" type="reset"><input id="btn" type="BUTTON"><button id="b">b</button>
			<input id="cb" type="checkbox"><input id="rd" type="radio">`));

		expect(ElementsOf(c.Clickable)).toEqual(['sub', 'rst', 'btn', 'b']);
		expect(ElementsOf(c.Checkboxes)).toEqual(['cb']);
		expect(ElementsOf(c.RadioButtons)).toEqual(['rd']);
	});

	test.each([
		['a place on the same page (a table of contents)', '#section-2'],
		['the same page and a #fragment (a hash route such as #inbox)', 'http://localhost/#inbox'],
		['a #/ path (single page apps)', '#/videos'],
		['another page with a #fragment', 'http://localhost/other#top'],
		['another page and an empty #', 'http://localhost/other#'],
	])('anchors with %s are links', (_label, href) => {
		let c = make(build(`<a id="a" href="${href}">x</a>`));

		expect(ElementsOf(c.Links)).toEqual(['a']);
	});

	test('text inputs are not categorized', () => {
		let c = make(build('<input id="t" type="text">'));

		expect(c.All).toEqual([]);
	});
});

describe('categorizing by attributes', () => {
	test('aria-checked means checkbox regardless of tag or role', () => {
		let c = make(build('<div id="d" aria-checked="false" role="button"></div>'));

		expect(ElementsOf(c.Checkboxes)).toEqual(['d']);
		expect(c.Clickable).toEqual([]);
	});

	test.each([
		['checkbox', 'Checkboxes'], ['button', 'Clickable'], ['link', 'Links'], ['radio', 'RadioButtons'], ['BUTTON', 'Clickable'],
	])('role=%s lands in %s', (role, category) => {
		let c = make(build(`<span id="s" role="${role}">s</span>`));

		expect(ElementsOf(c[category])).toEqual(['s']);
	});

	test('elements with unknown roles are ignored', () => {
		expect(make(build('<span id="s" role="tab"></span>')).All).toEqual([]);
	});

	test.each(['tab', 'combobox', 'menuitem', 'switch'])('a button with role=%s is that widget, not a clickable button', (role) => {
		expect(make(build(`<button id="b" role="${role}">b</button>`)).All).toEqual([]);
	});

	test('a button with role=link is still clicked: it has no URL to open', () => {
		let c = make(build('<button id="b" role="link">Go</button>'));

		expect(ElementsOf(c.Clickable)).toEqual(['b']);
		expect(c.Links).toEqual([]);
		expect(c.GreatestType).toBe(run('CT_CLICKABLE'));
	});

	test('a button with role=checkbox is a checkbox', () => {
		let c = make(build('<button id="b" role="checkbox">b</button>'));

		expect(ElementsOf(c.Checkboxes)).toEqual(['b']);
	});
});

describe('GreatestType', () => {
	const CT = () => ({ links: run('CT_LINKS'), clickable: run('CT_CLICKABLE'), checkboxes: run('CT_CHECKBOXES'), radios: run('CT_RADIOBUTTONS') });

	test('is the category with the most elements, and Greatest is its list', () => {
		let c = make(build('<a href="/1">1</a><a href="/2">2</a><button>b</button><input type="checkbox">'));

		expect(c.GreatestType).toBe(CT().links);
		expect(c.Greatest).toBe(c.Links);
	});

	test('a tie goes to the earlier category (Links, Checkboxes, Radio Buttons)', () => {
		expect(make(build('<input type="radio"><input type="checkbox">')).GreatestType).toBe(CT().checkboxes);
		expect(make(build('<input type="checkbox"><a href="/1">1</a>')).GreatestType).toBe(CT().links);
	});

	test.each([
		['a link', '<a href="/1">video</a>', 'links'],
		['a checkbox', '<input type="checkbox">', 'checkboxes'],
		['a radio button', '<input type="radio">', 'radios'],
		['nothing else', '', 'clickable'],
	])('buttons are clicked only when the lasso holds nothing else (#282): three buttons and %s', (_label, html, expected) => {
		let c = make(build(`<button>Save</button><button>Share</button><a href="javascript:void(0)">hide</a>${html}`));

		expect(c.GreatestType).toBe(CT()[expected]);
	});

	test('is undefined when nothing is categorized', () => {
		expect(make([]).GreatestType).toBeUndefined();
	});

	test('of radio buttons, Greatest and ActOn are the radio buttons, so they are highlighted', () => {
		let c = make(build('<input type="radio" id="r1"><input type="radio" id="r2">'));

		expect(ElementsOf(c.Greatest)).toEqual(['r1', 'r2']);
		expect(ElementsOf(c.ActOn)).toEqual(['r1', 'r2']);
	});

	test('Counts reports every category', () => {
		let c = make(build('<a href="/1">1</a><input type="checkbox"><input type="checkbox">'));

		expect(Object.fromEntries(c.Counts)).toEqual({ Links: 1, Clickable: 0, Checkboxes: 2, 'Radio Buttons': 0 });
	});

	test('All concatenates every category', () => {
		let c = make(build('<input id="cb" type="checkbox"><a id="a" href="/1">1</a><button id="b">b</button>'));

		expect(ElementsOf(c.All)).toEqual(['a', 'b', 'cb']);
	});
});

describe('constructor', () => {
	test('accepts any iterable, such as a Set', () => {
		let [a] = build('<a id="a" href="/1"></a>');

		expect(ElementsOf(make(new Set([a])).Links)).toEqual(['a']);
	});

	test('rejects non-iterables with a TypeError', () => {
		expect(() => make(42)).toThrow('CategorizedCollection requires an interable for its first parameter.');
	});

	test('an empty collection has empty categories', () => {
		expect(make().All).toEqual([]);
	});
});

describe('font score filtering', () => {
	const links = (...scores) => build(scores.map((score, i) => `<a id="l${i}" href="/${i}" data-score="${score}"></a>`).join(''));

	beforeEach(() => {
		useScores();
		run('Prefs.DisableFontWeightFiltering = false');
	});

	test('keeps only the links with the highest score, and records the rest as filtered', () => {
		let c = make(links(1640, 1640, 1240));

		expect(ElementsOf(c.Links)).toEqual(['l0', 'l1']);
		expect(ElementsOf(c.FilteredLinks)).toEqual(['l2']);
	});

	test('clickable elements are filtered too', () => {
		let c = make(build('<button id="b0" data-score="1640">b</button><button id="b1" data-score="1240">b</button>'));

		expect(ElementsOf(c.Clickable)).toEqual(['b0']);
		expect(ElementsOf(c.FilteredClickable)).toEqual(['b1']);
	});

	test('checkboxes are never filtered', () => {
		let c = make(build('<input type="checkbox" id="c0" data-score="1640"><input type="checkbox" id="c1" data-score="1240">'));

		expect(ElementsOf(c.Checkboxes)).toEqual(['c0', 'c1']);
	});

	test('holding Alt disables filtering', () => {
		run('LastModifierKeys = ALT');

		let c = make(links(1640, 1240));

		expect(ElementsOf(c.Links)).toEqual(['l0', 'l1']);
		expect(c.FilteredLinks).toEqual([]);
	});

	test('the DisableFontWeightFiltering pref disables filtering', () => {
		run('Prefs.DisableFontWeightFiltering = true');

		expect(ElementsOf(make(links(1640, 1240)).Links)).toEqual(['l0', 'l1']);
	});

	test('a larger font wins even when the smaller font has fewer score digits', () => {
		let c = make(links(1640, 940));

		expect(ElementsOf(c.Links)).toEqual(['l0']);
	});
});

describe('groups to switch between during a drag (SwitchGroupKey)', () => {
	/** Issue titles and their authors (links of two sizes), a label button, a checkbox and a radio button */
	const Markup = '<a id="t1" href="/t1" data-score="1650">Title one</a><a id="u1" href="/u1" data-score="1240">author</a>' +
		'<a id="t2" href="/t2" data-score="1650">Title two</a><a id="u2" href="/u2" data-score="1240">author</a>' +
		'<button id="b1" data-score="1440">enhancement</button><input type="checkbox" id="c1"><input type="radio" id="r1">';

	/** A group to choose, eg: 'Links 1240', with its category */
	const group  = (key) => ({ Key: key, Type: ['Links', 'Clickable', 'Checkboxes', 'Radio Buttons'].find(type => key.startsWith(type)) });
	const choose = (key) => new(run('CategorizedCollection'))(build(Markup), key && group(key));
	const keys   = (c) => c.Groups.map(g => g.Key);

	beforeEach(() => {
		useScores();
		run('Prefs.DisableFontWeightFiltering = false');
		run('Prefs.SwitchGroupKey = "x"');
	});

	test('are each kind at each font size: kinds in order, the largest font first', () => {
		expect(keys(choose())).toEqual(['Links 1650', 'Links 1240', 'Clickable 1440', 'Checkboxes', 'Radio Buttons']);
	});

	test('by default the largest links are acted upon, as before', () => {
		let c = choose();

		expect(c.GroupKey).toBe('Links 1650');
		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
		expect(c.NextGroup).toEqual(group('Links 1240'));
	});

	test('the chosen group of smaller links is acted upon, the larger ones are filtered', () => {
		let c = choose('Links 1240');

		expect(c.GreatestType).toBe(run('CT_LINKS'));
		expect(ElementsOf(c.ActOn)).toEqual(['u1', 'u2']);
		expect(ElementsOf(c.Links)).toEqual(['u1', 'u2']);
		expect(ElementsOf(c.FilteredLinks)).toEqual(['t1', 't2']);
		expect(c.NextGroup).toEqual(group('Clickable 1440'));
	});

	test.each([
		['Clickable 1440', 'CT_CLICKABLE', ['b1']],
		['Checkboxes', 'CT_CHECKBOXES', ['c1']],
		['Radio Buttons', 'CT_RADIOBUTTONS', ['r1']],
	])('the chosen group %s is acted upon, although links outnumber it', (key, type, ids) => {
		let c = choose(key);

		expect(c.GreatestType).toBe(run(type));
		expect(ElementsOf(c.ActOn)).toEqual(ids);
		expect(c.Counts.get(run(type))).toBe(ids.length);
	});

	test('the group acted upon by default is the first, the others follow in order', () => {
		let c = new(run('CategorizedCollection'))(build(Markup + '<input type="checkbox" id="c2"><input type="checkbox" id="c3">'));

		expect(keys(c)).toEqual(['Checkboxes', 'Radio Buttons', 'Links 1650', 'Links 1240', 'Clickable 1440']);
		expect(c.GroupKey).toBe('Checkboxes');
	});

	test('the elements the switch key selects next: those of the next group, none without another group or without a key', () => {
		expect(ElementsOf(choose().NextOn)).toEqual(['u1', 'u2']);
		expect(ElementsOf(choose('Links 1240').NextOn)).toEqual(['b1']);
		expect(ElementsOf(choose('Radio Buttons').NextOn)).toEqual(['t1', 't2']);
		expect(new(run('CategorizedCollection'))(build('<a id="t1" href="/t1" data-score="1650">Title one</a>')).NextOn).toEqual([]);
		expect(make().NextOn).toEqual([]);

		run('Prefs.SwitchGroupKey = ""');
		expect(choose().NextOn).toEqual([]);
	});

	test.each([
		['no group added', []],
		['the titles added', ['Links 1650']],
		['links and buttons added, which are back when the next group is one of them', ['Links 1240', 'Clickable 1440']],
	])('they are exactly what a press of the key acts upon, from every group: %s', (_case, added) => {
		let elems = build(Markup),
			at    = (chosen) => new(run('CategorizedCollection'))(elems, chosen, added.map(group));

		for(let { Key } of at().Groups)
			expect([Key, ElementsOf(at(group(Key)).NextOn).sort()]).toEqual([Key, ElementsOf(at(at(group(Key)).NextGroup).ActOn).sort()]);
	});

	test('after the last group comes the first', () => {
		expect(choose('Radio Buttons').NextGroup).toEqual(group('Links 1650'));
	});

	test('a chosen group the lasso does not hold falls back to the largest of its kind', () => {
		let c = choose('Links 900');

		expect(c.GroupKey).toBe('Links 1650');
		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
	});

	test('with Alt held a group is a whole kind', () => {
		run('LastModifierKeys = ALT');

		expect(keys(choose())).toEqual(['Links', 'Clickable', 'Checkboxes', 'Radio Buttons']);
		expect(ElementsOf(choose('Links').ActOn)).toEqual(['t1', 'u1', 't2', 'u2']);
	});

	test('with font filtering off (DisableFontWeightFiltering) a group is a whole kind', () => {
		run('Prefs.DisableFontWeightFiltering = true');

		expect(keys(choose())).toEqual(['Links', 'Clickable', 'Checkboxes', 'Radio Buttons']);
	});

	test('a chosen group stays with its kind when Alt is pressed or released, which changes the groups', () => {
		run('LastModifierKeys = ALT');
		let held = choose('Clickable 1440');

		run('LastModifierKeys = 0');
		let released = choose('Clickable');

		expect([held.GroupKey, held.GreatestType]).toEqual(['Clickable', run('CT_CLICKABLE')]);
		expect([released.GroupKey, released.GreatestType]).toEqual(['Clickable 1440', run('CT_CLICKABLE')]);
	});

	test('the groups work the same with the legacy targeting rules (LegacyElementTargeting)', () => {
		run('Prefs.LegacyElementTargeting = true');

		expect(keys(choose())).toEqual(['Links 1650', 'Links 1240', 'Clickable 1440', 'Checkboxes', 'Radio Buttons']);
		expect(ElementsOf(choose('Links 1240').ActOn)).toEqual(['u1', 'u2']);
	});

	test('an empty collection has no groups', () => {
		expect(make().Groups).toEqual([]);
		expect(make().NextGroup).toBeUndefined();
	});
});

describe('groups added to the one acted upon during a drag (AddGroupKey)', () => {
	const Markup = '<a id="t1" href="/t1" data-score="1650">Title one</a><a id="u1" href="/u1" data-score="1240">author</a>' +
		'<a id="t2" href="/t2" data-score="1650">Title two</a><a id="u2" href="/u2" data-score="1240">author</a>' +
		'<button id="b1" data-score="1440">enhancement</button><input type="checkbox" id="c1"><input type="radio" id="r1">';

	const group = (key) => ({ Key: key, Type: ['Links', 'Clickable', 'Checkboxes', 'Radio Buttons'].find(type => key.startsWith(type)) });
	const make  = (chosen, added = []) => new(run('CategorizedCollection'))(build(Markup), chosen && group(chosen), added.map(group));
	const types = (c) => c.ActTypes.map(type => run(`[CT_LINKS, CT_CLICKABLE, CT_CHECKBOXES, CT_RADIOBUTTONS]`).indexOf(type));

	beforeEach(() => {
		useScores();
		run('Prefs.DisableFontWeightFiltering = false');
	});

	test('without added groups only the current group is acted upon, as before', () => {
		let c = make('Links 1240');

		expect(c.ActTypes).toEqual([run('CT_LINKS')]);
		expect(ElementsOf(c.ActOn)).toEqual(['u1', 'u2']);
		expect(c.AddedCount).toBe(0);
	});

	test('an added group of the same kind is acted upon with the current one, in page order', () => {
		let c = make('Links 1240', ['Links 1650']);

		expect(ElementsOf(c.Links)).toEqual(['t1', 'u1', 't2', 'u2']);
		expect(ElementsOf(c.ActOn)).toEqual(['t1', 'u1', 't2', 'u2']);
		expect(c.FilteredLinks).toEqual([]);
		expect(c.AddedCount).toBe(1);
	});

	test('links and clickable elements are acted upon together, each kind in category order', () => {
		let c = make('Clickable 1440', ['Links 1650']);

		expect(types(c)).toEqual([0, 1]);
		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2', 'b1']);
		expect(ElementsOf(c.Links)).toEqual(['t1', 't2']);
		expect(c.GreatestType).toBe(run('CT_CLICKABLE'));
	});

	test.each([['Checkboxes', 2, 'c1'], ['Radio Buttons', 3, 'r1']])('%s are not combined with added links or clickable elements', (key, type, id) => {
		let c = make(key, ['Links 1650', 'Clickable 1440']);

		expect(types(c)).toEqual([type]);
		expect(ElementsOf(c.ActOn)).toEqual([id]);
		expect(c.AddedCount).toBe(0);
	});

	test('only a group of links or clickable elements can be added', () => {
		expect(['Links 1240', 'Clickable 1440', 'Checkboxes', 'Radio Buttons'].map(key => make(key).AddableGroup))
			.toEqual([group('Links 1240'), group('Clickable 1440'), undefined, undefined]);
	});

	test('the current group counts as added when it is', () => {
		let c = make('Links 1650', ['Links 1650']);

		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
		expect(c.AddedCount).toBe(1);
		expect(c.IsAdded(c.Groups[0])).toBe(true);
		expect(c.IsAdded(c.Groups[1])).toBe(false);
	});

	test('an added group the lasso does not hold is left out', () => {
		let c = make('Links 1650', ['Links 900']);

		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
		expect(c.AddedCount).toBe(0);
	});

	test('added groups keep their kind when Alt changes the groups: a size stands for all links, all links for every size', () => {
		run('LastModifierKeys = ALT');
		let held = make('Clickable 1440', ['Links 1240']);

		run('LastModifierKeys = 0');
		let released = make('Clickable 1440', ['Links']);

		expect(ElementsOf(held.ActOn)).toEqual(['t1', 'u1', 't2', 'u2', 'b1']);
		expect(ElementsOf(released.ActOn)).toEqual(['t1', 'u1', 't2', 'u2', 'b1']);
	});

	test('an empty collection acts on nothing', () => {
		let c = new(run('CategorizedCollection'))([], undefined, [group('Links 1650')]);

		expect(c.ActTypes).toEqual([]);
		expect(c.ActOn).toEqual([]);
	});
});

describe('controls of the page itself are never selected', () => {
	test.each([
		['opens a menu (aria-haspopup)', '<button id="x" aria-haspopup="menu">Options</button>'],
		['opens a popup (aria-haspopup=true)', '<div id="x" role="button" aria-haspopup="true">More</div>'],
		['shows or hides a part of the page (aria-expanded)', '<button id="x" aria-expanded="false">Show more</button>'],
		['switches something on or off (aria-pressed)', '<button id="x" aria-pressed="false">Like 12K</button>'],
		['is disabled', '<button id="x" disabled>Send</button>'],
		['is disabled (aria-disabled)', '<span id="x" role="button" aria-disabled="true">Next</span>'],
		['shows only an icon', '<button id="x" aria-label="More actions"><svg></svg></button>'],
		['shows only a symbol', '<button id="x">⋮</button>'],
		['shows only a count beside its icon (SoundCloud like)', '<button id="x" title="Like" aria-label="Like"><svg></svg>17</button>'],
		['shows only a short count', '<button id="x">1.2K</button>'],
		['is a script link that shows only a symbol', '<a id="x" href="javascript:void(0)">×</a>'],
	])('a button that %s', (_label, html) => {
		let c = make(build(html));

		expect(c.All).toEqual([]);
		expect(c.GreatestType).toBeUndefined();
	});

	test('a custom button whose disabled property is set', () => {
		let [x] = build('<div id="x" role="button">Send</div>');
		x.disabled = true;

		expect(make([x]).All).toEqual([]);
	});

	test('a button in a disabled fieldset', () => {
		build('<fieldset disabled><button id="x">Send</button></fieldset>');

		expect(make([document.getElementById('x')]).All).toEqual([]);
	});

	test.each([
		['aria-haspopup="false"', '<button id="x" aria-haspopup="false">Save</button>'],
		['aria-disabled="false"', '<button id="x" aria-disabled="false">Save</button>'],
		['text in another script', '<button id="x">保存</button>'],
		['a count in its label', '<button id="x">Load 20 more</button>'],
		['an input button without a value (shows Submit)', '<input id="x" type="submit">'],
	])('a button with %s stays clickable', (_label, html) => {
		expect(ElementsOf(make(build(html)).Clickable)).toEqual(['x']);
	});

	test.each([
		['disabled', '<input id="x" type="checkbox" disabled>'],
		['disabled', '<input id="x" type="radio" disabled>'],
		['aria-disabled', '<div id="x" role="checkbox" aria-checked="false" aria-disabled="true"></div>'],
	])('a %s checkbox or radio button is left out: %s', (_label, html) => {
		expect(make(build(html)).All).toEqual([]);
	});

	test('disabled checkboxes do not win over the links, eg: a task list on GitHub', () => {
		let c = make(build('<input type="checkbox" disabled><input type="checkbox" disabled checked><a id="a" href="/1">Task 1</a>'));

		expect(c.GreatestType).toBe('Links');
		expect(ElementsOf(c.ActOn)).toEqual(['a']);
	});

	test('a link that also opens a menu is still a link: it leads to a page', () => {
		let c = make(build('<a id="a" href="/products" aria-haspopup="true" aria-expanded="false">Products</a>'));

		expect(ElementsOf(c.Links)).toEqual(['a']);
	});

	test('checkboxes that are switches stay checkboxes', () => {
		let c = make(build('<button id="s" role="switch" aria-checked="false"></button><div id="d" role="checkbox" aria-checked="true"></div>'));

		expect(ElementsOf(c.Checkboxes)).toEqual(['s', 'd']);
	});

	test('a row of video cards: the title links are selected, none of the card buttons (YouTube)', () => {
		useScores();
		run('Prefs.DisableFontWeightFiltering = false');

		let card = (n) => `
			<a id="thumb${n}" href="/watch?v=${n}" aria-hidden="true" tabindex="-1" data-score="1040">12:34</a>
			<a id="title${n}" href="/watch?v=${n}" data-score="1450">Video ${n}</a>
			<a id="channel${n}" href="/@channel" data-score="1240">Channel</a>
			<button id="menu${n}" aria-label="More actions" data-score="1450"><svg></svg></button>`;
		let c = make(build(card(1) + card(2) + card(3) + card(4) + `
			<button id="subscribe" aria-label="Subscribe" data-score="1450">Subscribe</button>
			<button id="viewAll" data-score="1450">View all</button>
			<button id="more" aria-label="Description, tap for more" data-score="1450">...more</button>
			<button id="next" aria-label="Next" data-score="1450"><svg></svg></button>
			<button id="chip" role="tab" data-score="1333">Popular</button>`));

		expect(c.GreatestType).toBe(run('CT_LINKS'));
		expect(ElementsOf(c.ActOn)).toEqual(['title1', 'title2', 'title3', 'title4']);
	});
});

describe('ActOn', () => {
	test('of links, leaves out a picture or a number next to a link to the same page that shows words: a title rather than its thumbnail', () => {
		let c = make(build('<a id="v1" href="/1"><img src="t.jpg">12:34</a><a id="t1" href="/1">Video one</a><a id="t2" href="/2">Two</a><input type="checkbox">'));

		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
	});

	test('keeps document order', () => {
		let c = make(build('<a id="a" href="/a">A</a><a id="b" href="/b">A much longer title</a><a id="c" href="/c">C</a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['a', 'b', 'c']);
	});

	test('is every link to a page that shows words, eg: an author named in each row, which looked unselected otherwise', () => {
		let c = make(build('<a id="u1" href="/u/alice">alice</a><a id="u2" href="/u/bob">bob</a><a id="u3" href="/u/alice">alice</a><a id="u4" href="/u/alice">alice</a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['u1', 'u2', 'u3', 'u4']);
	});

	test('a link that shows more words does not take the box of the others to the same page', () => {
		let c = make(build('<a id="u1" href="/u/alice">alice</a><a id="u2" href="/u/alice">alice (admin)</a><a id="u3" href="/u/alice">Alice</a>' +
			'<a id="r" href="/1">Read more</a><a id="t" href="/1">Hi</a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['u1', 'u2', 'u3', 'r', 't']);
	});

	test('a short title keeps its box next to a longer duration or count to the same page', () => {
		let c = make(build('<a id="d" href="/1">12:34</a><a id="t" href="/1">Hi</a><a id="n" href="/1">1.2K</a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['t']);
	});

	test('links to a page that all show no words keep their box: the same avatar in each row', () => {
		let c = make(build('<a id="a1" href="/u/alice"><img src="a.png"></a><a id="t1" href="/1">One</a><a id="a2" href="/u/alice"><img src="a.png"></a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['a1', 't1', 'a2']);
	});

	test('a picture with words over it gets no box next to a link to the same page with words only: a thumbnail that says "Now playing" (YouTube)', () => {
		let elems = build('<a id="v1" href="/1"><img src="t.jpg"><span>4:48</span><span>Now playing</span></a><a id="t1" href="/1">Hi</a>' +
			'<a id="v2" href="/2"><img src="t.jpg">LIVE</a>');
		sized('#v1 img', 168, 94);
		sized('#v2 img', 168, 94);

		expect(ElementsOf(make(elems).ActOn)).toEqual(['t1', 'v2']);
	});

	test('links to a page that all show a picture and words keep their box: a card with its title in each row', () => {
		let elems = build('<a id="c1" href="/1"><img src="t.jpg">Title</a><a id="t1" href="/2">One</a><a id="c2" href="/1"><img src="t.jpg">Title</a>' +
			'<a id="a3" href="/1"><img src="t.jpg"></a>');
		for(let img of document.querySelectorAll('img'))
			sized(img, 168, 94);

		expect(ElementsOf(make(elems).ActOn)).toEqual(['c1', 't1', 'c2']);
	});

	test('an avatar or an emoji in a name is no picture: the name keeps its box next to a mention of the same user', () => {
		let elems = build('<a id="m" href="/u/alice">@alice</a><a id="u1" href="/u/alice"><img src="a.png">alice</a><a id="u2" href="/u/alice">alice <img src="e.png"></a>');
		for(let img of document.querySelectorAll('img'))
			sized(img, 24, 24);

		expect(ElementsOf(make(elems).ActOn)).toEqual(['m', 'u1', 'u2']);
	});

	test('with SmartDuplicateDetection, links to the same page (eg: a tracking parameter more) are one page, the same as for the action', () => {
		run('Prefs.SmartDuplicateDetection = true');

		let c = make(build('<a id="v1" href="http://x.test/v?id=1&utm_source=a">12:34</a><a id="t1" href="http://x.test/v?id=1">Video one</a>' +
			'<a id="t2" href="http://x.test/v?id=1&utm_medium=b">Video one</a>'));

		expect(ElementsOf(c.ActOn)).toEqual(['t1', 't2']);
	});

	test('is the greatest category otherwise', () => {
		let c = make(build('<a id="a" href="/1"></a><input id="c1" type="checkbox"><input id="c2" type="checkbox"><button id="b">b</button>'));

		expect(ElementsOf(c.ActOn)).toEqual(['c1', 'c2']);
	});

	test('is empty when nothing is selected', () => {
		expect(make([]).ActOn).toEqual([]);
	});
});

describe('links that show nothing (icons)', () => {
	const vote = (n) => `<a id="up${n}" href="/vote?id=${n}&how=up"><div title="upvote"></div></a><a id="story${n}" href="https://example.com/${n}">Story ${n}</a>`;

	test('are left out when the lasso also holds links that show text (Hacker News vote arrows)', () => {
		let c = make(build(vote(1) + vote(2)));

		expect(ElementsOf(c.Links)).toEqual(['story1', 'story2']);
	});

	test.each([
		['an image', '<a id="i" href="/v/1"><img src="t.jpg"></a>'],
		['a picture', '<a id="i" href="/v/1"><picture></picture></a>'],
		['only a number (a duration over a thumbnail)', '<a id="i" href="/v/1">12:34</a>'],
		['only punctuation (a pager\'s »)', '<a id="i" href="/v/1">»</a>'],
		['only a bracket (a pager\'s [ for page 1)', '<a id="i" href="/v/1">[</a>'],
	])('a link showing %s shows content', (_label, html) => {
		let c = make(build(html + '<a id="t" href="/v/2">Title</a>'));

		expect(ElementsOf(c.Links)).toEqual(['i', 't']);
	});

	test.each(['⬇', '×', '★', '▲'])('a link that shows only the symbol %s is an icon, so rows of a checkbox and it toggle the checkbox', (symbol) => {
		let c = make(build(`<input id="c1" type="checkbox"><a id="d1" href="/get/1"><i>${symbol}</i></a>`));

		expect(c.GreatestType).toBe(run('CT_CHECKBOXES'));
	});

	test('a link that shows only an icon font glyph (a private-use character) is an icon', () => {
		let c = make(build('<a id="f" href="https://share.example/"><i>\uf099</i></a><a id="t" href="/v/2">Title</a>'));

		expect(ElementsOf(c.Links)).toEqual(['t']);
	});

	test('a link that shows only an SVG icon is an icon', () => {
		let c = make(build('<a id="s" href="https://share.example/?u=1"><svg></svg></a><a id="t" href="/v/2">Title</a>'));

		expect(ElementsOf(c.Links)).toEqual(['t']);
	});

	test('a link without text or a picture that is larger than an icon shows content (a CSS background thumbnail, a card overlay)', () => {
		let [thumb] = build('<a id="bg" href="/v/1" style="background-image: url(t.jpg)"></a><a id="t" href="/v/2">Title</a>');
		thumb.getBoundingClientRect = () => ({ width: 200, height: 112 });

		expect(ElementsOf(make([thumb, document.getElementById('t')]).Links)).toEqual(['bg', 't']);
	});

	test('a link larger than an icon shows content even with an SVG in it (a CSS background thumbnail with a play icon)', () => {
		let [thumb, title] = build('<a id="bg" href="/v/1" style="background-image: url(t.jpg)"><svg></svg></a><a id="t" href="/v/2">Title</a>');
		thumb.getBoundingClientRect = () => ({ width: 320, height: 180 });

		expect(ElementsOf(make([thumb, title]).Links)).toEqual(['bg', 't']);
	});

	test('an icon link of 48 by 48 pixels (a touch target) is still an icon', () => {
		let [icon, title] = build('<a id="s" href="https://share.example/"><svg></svg></a><a id="t" href="/v/2">Title</a>');
		icon.getBoundingClientRect = () => ({ width: 48, height: 48 });

		expect(ElementsOf(make([icon, title]).Links)).toEqual(['t']);
	});

	test('are left out next to checkboxes, so rows of a checkbox and an icon link toggle the checkboxes', () => {
		let c = make(build('<input id="c1" type="checkbox"><a id="d1" href="/get/1"><i></i></a><input id="c2" type="checkbox"><a id="d2" href="/get/2"><i></i></a>'));

		expect(c.Links).toEqual([]);
		expect(c.GreatestType).toBe(run('CT_CHECKBOXES'));
	});

	test('are kept when no link shows anything, so a lasso over icons alone still works', () => {
		let c = make(build('<a id="a" href="/a"><svg></svg></a><a id="b" href="/b"><i class="icon"></i></a>'));

		expect(ElementsOf(c.Links)).toEqual(['a', 'b']);
	});

	test('holding Alt keeps them', () => {
		run('LastModifierKeys = ALT');

		expect(ElementsOf(make(build(vote(1))).Links)).toEqual(['up1', 'story1']);
	});
});

describe('LegacyElementTargeting: the rules of 3.2.1 and earlier', () => {
	beforeEach(() => run('Prefs = { DevMode: false, DisableFontWeightFiltering: true, LegacyElementTargeting: true }'));

	test('the category with the most elements wins, clickable elements included (#282)', () => {
		let c = make(build('<a id="a" href="http://x/">x</a><button id="b1">Share</button><button id="b2">Hide</button>'));

		expect(c.GreatestType).toBe('Clickable');
		expect(ElementsOf(c.Greatest)).toEqual(['b1', 'b2']);
	});

	test('controls of the page itself are selected (menus, toggles, icon buttons)', () => {
		let c = make(build('<button id="menu" aria-haspopup="menu">More</button><button id="like" aria-pressed="false">17</button><button id="icon">⋮</button>'));

		expect(ElementsOf(c.Clickable)).toEqual(['menu', 'like', 'icon']);
	});

	test('links that show only an icon are kept next to links that show text', () => {
		let c = make(build('<a id="up" href="http://x/vote?id=1"></a><a id="title" href="http://x/story">Story</a>'));

		expect(ElementsOf(c.Links)).toEqual(['up', 'title']);
	});

	test('a link to the same page with an empty # is a link', () => {
		let c = make(build('<a id="a" href="#">x</a>'));

		expect(ElementsOf(c.Links)).toEqual(['a']);
	});

	test('a button with another role (tab) is still a clickable button', () => {
		let c = make(build('<button id="b" role="tab">Videos</button>'));

		expect(ElementsOf(c.Clickable)).toEqual(['b']);
	});
});
