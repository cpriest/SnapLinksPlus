/**
 * @jest-environment jsdom
 */
'use strict';

/* global test, expect, describe, require */

const { loadScriptsInDom } = require('./_support/loadScripts');

const Scripts = ['StoragePrefs.js', 'globals.js', 'content-scripts/Utility.js', 'content-scripts/CategorizedCollection.js', 'content-scripts/ActionMgr.js'];

/**
 * Selects every checkbox of the page and toggles them, with the browser's own click and label behavior.  Like a page's script, a click
 *	on an ARIA checkbox flips its state.
 *
 * @param {string} html
 * @param {number} times    The number of selections
 *
 * @returns {string[]}    The states after each selection, in page order: i for an input, a for an ARIA checkbox, 1 is checked
 */
const toggle = (html, times = 2) => {
	document.body.innerHTML = html;

	let { run }    = loadScriptsInDom(Scripts),
		Checkboxes = Array.from(document.querySelectorAll('input, [aria-checked]')),
		isInput    = (elem) => elem.tagName === 'INPUT',
		isChecked  = (elem) => (isInput(elem) ? elem.checked : elem.getAttribute('aria-checked') === 'true');

	run('Prefs = { DevMode: false }');
	for(let elem of Checkboxes.filter(elem => !isInput(elem))) {
		elem.addEventListener('click', (e) => {
			if(e.target === elem)
				elem.setAttribute('aria-checked', !isChecked(elem));
		});
	}
	return Array.from({ length: times }, () => {
		new(run('ActionMgr'))().ToggleCheckboxes(Checkboxes);
		return Checkboxes.map(elem => (isInput(elem) ? 'i' : 'a') + Number(isChecked(elem))).join(' ');
	});
};

describe('ToggleCheckboxes on a page with ARIA checkboxes', () => {
	test('toggles them together with normal ones', () => {
		expect(toggle('<input type="checkbox"><div role="checkbox" aria-checked="false"></div>')).toEqual(['i1 a1', 'i0 a0']);
	});

	test('one in the same label as an input, which a click on either toggles, is not toggled twice', () => {
		expect(toggle('<label><input type="checkbox"><span role="checkbox" aria-checked="false"></span> Text</label>')).toEqual(['i1 a1', 'i0 a0']);
	});

	test('one with an input inside is clicked, the input is left to the page', () => {
		expect(toggle('<div role="checkbox" aria-checked="false"><b><input type="checkbox"></b></div>')).toEqual(['a1 i0', 'a0 i0']);
	});

	test('a button that its label is for is still clicked', () => {
		expect(toggle('<label><button role="checkbox" aria-checked="false"></button> Text</label>')).toEqual(['a1', 'a0']);
	});

	test('one inside another, eg: the items of a tree, are checkboxes of their own', () => {
		expect(toggle('<li role="treeitem" aria-checked="false"><ul><li role="treeitem" aria-checked="false"></li></ul></li>')).toEqual(['a1 a1', 'a0 a0']);
	});
});
