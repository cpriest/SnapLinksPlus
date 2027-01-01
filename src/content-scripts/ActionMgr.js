'use strict';

/* exported ActionMgr */

class ActionMgr {
	/**
	 * Copies the links to the clipboard, the background script writes them in Prefs.CopyFormat
	 *
	 * @param {string[]}  links         The URLs to copy
	 * @param {Element[]} [Elements]    The selected link elements, their text is sent along as each URL's title
	 */
	CopyToClipboard(links, Elements = []) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Copying Links: %o', links);

		browser.runtime.sendMessage({
			Action:  COPY_TO_CLIPBOARD,
			tUrls:   links,
			tTitles: this.LinkTitles(links, Elements),
		});
	}

	/**
	 * Bookmarks the links in a new folder
	 *
	 * @param {string[]}  links         The URLs to bookmark
	 * @param {Element[]} [Elements]    The selected link elements, their text names the bookmarks
	 */
	BookmarkLinks(links, Elements = []) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Bookmarking Links: %o', links);

		browser.runtime.sendMessage({
			Action:  BOOKMARK_LINKS_IN_FOLDER,
			tUrls:   links,
			tTitles: this.LinkTitles(links, Elements),
		});
	}

	/**
	 * Returns the title of each URL, from the element linking to it that shows the most text
	 *
	 * @param {string[]}  links       The URLs
	 * @param {Element[]} Elements    The link elements
	 *
	 * @returns {string[]}    The titles in the same order as links, '' for a URL without one
	 */
	LinkTitles(links, Elements) {
		let best = new Map();

		for(let elem of Elements) {
			let shown = (elem.innerText ?? elem.textContent ?? '').trim().length;

			if(!best.has(elem.href) || shown > best.get(elem.href).shown)
				best.set(elem.href, { elem, shown });
		}
		return links.map(url => best.has(url) ? this.LinkTitle(best.get(url).elem) : '');
	}

	/**
	 * Returns the text a link shows: its text, or else its title / aria-label, or else the alt text of an image in it
	 *
	 * @param {Element} elem    The link
	 *
	 * @returns {string}    The text with whitespace collapsed, '' if the link has none
	 */
	LinkTitle(elem) {
		let text = (elem.innerText ?? elem.textContent ?? '')
			.replace(/\s+/g, ' ')
			.trim();

		return text ||
			elem.getAttribute?.('title') ||
			elem.getAttribute?.('aria-label') ||
			elem.querySelector?.('img[alt]')?.alt.trim() ||
			'';
	}

	/**
	 * Opens the set of links in new tabs
	 *
	 * @param {string[]} links
	 */
	OpenUrlsInTabs(links) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Opening Links: %o', links);

		// For now we are simply going to create new tabs for the selected elements
		browser.runtime.sendMessage({
			Action: OPEN_URLS_IN_TABS,
			tUrls:  links,
		});
	}

	/**
	 * Opens the set of links as the tabs of a new window
	 *
	 * @param {string[]} links
	 */
	OpenUrlsInWindow(links) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Opening Links in a Window: %o', links);

		browser.runtime.sendMessage({
			Action: OPEN_URLS_IN_WINDOW,
			tUrls:  links,
		});
	}

	/**
	 * Opens the set of links, each in its own new window
	 *
	 * @param {string[]} links
	 */
	OpenUrlsInSeparateWindows(links) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Opening Links in Separate Windows: %o', links);

		browser.runtime.sendMessage({
			Action: OPEN_URLS_IN_SEPARATE_WINDOWS,
			tUrls:  links,
		});
	}

	/**
	 * Selects the first radio button per group
	 *
	 * @param {HTMLInputElement[]} RadioButtons
	 */
	SelectRadioButton(RadioButtons) {
		let GroupedByName = RadioButtons.reduce((/** Map */ acc, elem) => {
			return acc.set(elem.name, (acc.get(elem.name) || []).concat([elem]));
		}, new Map());

		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Radio Buttons: %o', GroupedByName);

		for(let [, tElems] of GroupedByName)
			tElems[0].click();
	}

	/**
	 * Clicks the collection of elements
	 *
	 * @param {HTMLElement[]} Clickable
	 */
	async ClickElements(Clickable) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Clicking: %o', Clickable);

		for(let elem of Clickable) {
			elem.click();
			await sleep(Prefs.ClickDelayMS);
		}
	}

	/**
	 * Toggles the collection of checkboxes by inverse majority
	 *
	 * @param {HTMLInputElement[]} Checkboxes
	 */
	ToggleCheckboxes(Checkboxes) {
		if(Prefs.DevMode && Prefs.Dev_Skip_AllActions)
			return console.log('Skipped Checkboxes: %o', Checkboxes);

		// An ARIA checkbox and the input inside it, or in the same label, are one checkbox: clicking both would toggle it twice
		let Inputs    = new Set(Checkboxes
				.filter(elem => elem.tagName != 'INPUT')
				.flatMap(elem => [elem.closest('LABEL')?.control, ...elem.querySelectorAll('INPUT')])),
			// An ARIA checkbox has no checked property, or only one of the page's own that a content script does not see
			IsChecked = (elem) => elem.checked ?? elem.getAttribute('aria-checked') === 'true';

		Checkboxes = Checkboxes.filter(elem => elem.tagName != 'INPUT' || !Inputs.has(elem));

		// Determine majority checked/unchecked, prefers checking if counts are even
		let CheckedCount   = Checkboxes.filter(IsChecked).length,
			UncheckedCount = Checkboxes.length - CheckedCount,
			CheckElements  = UncheckedCount >= CheckedCount;

		Checkboxes
			.filter(elem => IsChecked(elem) != CheckElements)
			.forEach(elem => elem.click());
	}

	/**
	 * Performs the default action for the SelectedElements
	 *
	 * @param {CategorizedCollection}  SelectedElements    The elements selected by the user
	 * @param {MouseEvent}             e                   The final event that completed activated the action
	 */
	ActUpon(SelectedElements, e) {
		let types = SelectedElements.ActTypes || [SelectedElements.GreatestType];

		if(Prefs.DevMode && Prefs.Dev_Log_ActionMessages)
			console.log('ActUpon(%s) - %o', types.join(', '), SelectedElements);

		// Links first, a click on a button could leave the page
		for(let type of types)
			this.ActUponType(type, SelectedElements, e);
	}

	/**
	 * Performs the default action for the SelectedElements of one kind
	 *
	 * @param {string}                 type                A CT_* constant
	 * @param {CategorizedCollection}  SelectedElements    The elements selected by the user
	 * @param {MouseEvent}             e                   The final event that completed activated the action
	 */
	ActUponType(type, SelectedElements, e) {
		switch(type) {
			case CT_LINKS:
				// Remove links to the same page
				let links = UniqueLinks(SelectedElements.Links)
					.map(elem => elem.href);

				let reverse = Boolean(Prefs.ReverseLinkOrder);

				// SHIFT on release flips the order for this selection, unless SHIFT is held to activate Snap Links
				if(e.shiftKey && !(Prefs.ActivateModifiers & SHIFT))
					reverse = !reverse;

				if(reverse)
					links.reverse();

				/** TODO: This should be cleaned up, not easily grokkable what this is meaning */
				// CTRL copies, unless copying is the default action, then CTRL opens the links in tabs
				if ((e.ctrlKey && Prefs.DefaultAction != COPY_LINKS) || (!(e.ctrlKey) && Prefs.DefaultAction == COPY_LINKS))
				    this.CopyToClipboard(links, SelectedElements.Links);
				else if(!e.ctrlKey && Prefs.DefaultAction == OPEN_IN_WINDOW)
					this.OpenUrlsInWindow(links);
				else if(!e.ctrlKey && Prefs.DefaultAction == OPEN_IN_SEPARATE_WINDOWS)
					this.OpenUrlsInSeparateWindows(links);
				else if(!e.ctrlKey && Prefs.DefaultAction == BOOKMARK_LINKS)
					this.BookmarkLinks(links, SelectedElements.Links);
				else
					this.OpenUrlsInTabs(links);

				break;

			case CT_CLICKABLE:
				this.ClickElements(SelectedElements.Clickable)
					.then();	// Returns a promise, ignored.
				break;

			case CT_CHECKBOXES:
				this.ToggleCheckboxes(SelectedElements.Checkboxes);
				break;

			case CT_RADIOBUTTONS:
				this.SelectRadioButton(SelectedElements.RadioButtons);
				break;
		}
	}
}
