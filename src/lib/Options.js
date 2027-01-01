/*
 *	This code is a modification of webextensions-lib-configs which contains this license:
 *		license: The MIT License, Copyright (c) 2016 YUKI "Piro" Hiroshi
 *		original:
 *			http://github.com/piroor/webextensions-lib-configs
 */

'use strict';

// Selects the styles that match the browser's own options page, before the page is drawn
document.documentElement.classList.add(isChrome ? 'Chrome' : 'Firefox');
if(navigator.userAgent.includes(' Edg/'))
	document.documentElement.classList.add('Edge');

class Options {
	get isChrome() { return window.location.protocol === 'chrome-extension:'; }

	get isFireFox() { return window.location.protocol === 'moz-extension:'; }

	constructor(Prefs) {
		this.UI_MISSING         = null;
		this.UI_TYPE_UNKNOWN    = 0;
		this.UI_TYPE_TEXT_FIELD = 1;
		this.UI_TYPE_CHECKBOX   = 2;
		this.UI_TYPE_SELECT     = 3;
		this.UI_TYPE_OPENER     = 4;
		this.UI_TYPE_KEY        = 5;

		this.throttleTimers = {};
		this.prefs          = Prefs;

		if(!this.prefs || !this.prefs.Ready)
			throw new Error('No configuration given to Options');

		this.Initialize();
	}

	Initialize() {
		this.ConfigureElements();

		this.prefs.Ready
			.then(() => {
				Object.keys(this.prefs.Defaults)
					.forEach((aKey) => {
						switch(this.detectUIType(aKey)) {
							case this.UI_TYPE_CHECKBOX:
								this.bindToCheckbox(aKey);
								break;

							case this.UI_TYPE_TEXT_FIELD:
								this.bindToTextField(aKey);
								break;

							case this.UI_TYPE_SELECT:
								this.bindToSelect(aKey);
								break;

							case this.UI_TYPE_OPENER:
								this.bindToOpener(aKey);
								break;

							case this.UI_TYPE_KEY:
								this.bindToKey(aKey);
								break;

							case this.UI_MISSING:
								return;

							default:
								throw new Error('unknown type UI element for ' + aKey);
						}
					});
			})
			.then(() => {
				let devModeElem = $('#DevMode')[0],
					devFieldset = $('#DevMode_Options')[0];

				let UpdateCheckboxState = () => {
					devFieldset.disabled = !devModeElem.checked;
				};
				devModeElem.addEventListener('change', UpdateCheckboxState);
				UpdateCheckboxState();
			})
			.then(() => {
				this.SetupResetColors();
				this.SetupTurnedOffNote();
				this.SetupToggleShortcut();
			})
			.then(() => {
				let action = $('#DefaultAction')[0], skip = $('#SkipVisitedLinks')[0];

				return Promise.all([
					this.SetupPermission(action, () => action.value == BOOKMARK_LINKS, BOOKMARKS_PERMISSION, 'BookmarkPermission'),
					this.SetupPermission(skip, () => skip.checked, HISTORY_PERMISSION, 'HistoryPermission'),
				]);
			})
			.then(() => this.SetupSitesPermission());
	}

	/**
	 * "Default colors" puts the current default colors back; "Use legacy colors" puts back the colors of 3.2.1 and earlier.
	 * Each fills the color pickers and fires their input event, so the binding saves them as if picked by hand.
	 */
	SetupResetColors() {
		let setColors = colors => {
			for(let [key, color] of Object.entries(colors)) {
				let node   = document.getElementById(key);
				node.value = color;
				node.dispatchEvent(new Event('input'));
			}
		};

		$('#ResetColors')[0]?.addEventListener('click', () => setColors({
			SelectionRectColor: this.prefs.Defaults.SelectionRectColor,
			HighlightColor:     this.prefs.Defaults.HighlightColor,
		}));
		$('#LegacyColors')[0]?.addEventListener('click', () => setColors({ SelectionRectColor: '#00c800', HighlightColor: '#00ff00' }));
	}

	/**
	 * While Snap Links is turned off (Prefs.Enabled, #612) a note says so, with a button to turn it on
	 */
	SetupTurnedOffNote() {
		let note   = $('#TurnedOff')[0],
			update = () => { note.hidden = this.prefs.Enabled; };

		$('#TurnOn')[0].addEventListener('click', () => { this.prefs.Enabled = true; });
		this.prefs.onChanged(update);
		update();
	}

	/**
	 * Shows the shortcut that turns Snap Links on and off (#612).  The browser stores it and has a page to change it.
	 */
	SetupToggleShortcut() {
		if(!browser.commands) {	// Firefox for Android has no shortcuts
			$('#ToggleShortcut')[0].hidden = true;
			return;
		}

		let update = async () => {
			let command = (await browser.commands.getAll()).find(({ name }) => name == '_execute_action');
			$('#ToggleShortcutKeys')[0].textContent = command?.shortcut || 'not set';
		};

		$('#ChangeToggleShortcut')[0].addEventListener('click', () => {
			if(this.isFireFox)
				browser.commands.openShortcutSettings();
			else
				browser.tabs.create({ url: 'chrome://extensions/shortcuts' });
		});
		window.addEventListener('focus', update);	// Back from the browser's page
		update();
	}

	/**
	 * Without access to all websites (see ALL_SITES_PERMISSION) an Allow button is shown, which asks for it.  The note follows
	 * changes made elsewhere too, eg: in the Permissions tab next to this page in about:addons.
	 */
	SetupSitesPermission() {
		let note   = $('#SitesPermission')[0],
			button = $('#GrantSitesPermission')[0];

		if(!note || !button || !browser.permissions)
			return;

		let update = async () => {
			note.hidden = await browser.permissions.contains(ALL_SITES_PERMISSION);
		};

		button.addEventListener('click', () => {
			// Called synchronously in the click handler, so the browser can still see the user's action
			browser.permissions.request(ALL_SITES_PERMISSION)
				.then(update)
				.catch(error => console.error('Snap Links could not request access to websites: ', error));
		});
		browser.permissions.onAdded?.addListener(update);
		browser.permissions.onRemoved?.addListener(update);

		return update();
	}

	/**
	 * A setting that needs an optional permission, which a browser grants only during a user action on one of the extension's
	 * pages: bookmarking as the default action (BOOKMARKS_PERMISSION), skipping visited links (HISTORY_PERMISSION, #475).
	 * Choosing the setting asks for the permission at once; refusing puts the previous value back.  If the browser rejects the
	 * request (eg: a select change does not count as user input), or the permission is missing later, an Allow button is shown instead.
	 * The note follows changes made elsewhere too, eg: in about:addons.
	 *
	 * @param {HTMLSelectElement|HTMLInputElement} control
	 * @param {function(): boolean}                needs         Whether the control's value needs the permission
	 * @param {{permissions: string[]}}            permission
	 * @param {string}                             noteId        The note with the Allow button
	 */
	SetupPermission(control, needs, permission, noteId) {
		let note   = $('#' + noteId)[0],
			button = note?.querySelector('BUTTON');

		if(!control || !button || !browser.permissions)
			return;

		let prop     = control.type == 'checkbox' ? 'checked' : 'value',
			previous = control[prop],
			update   = async () => {
				note.hidden = !needs() || await browser.permissions.contains(permission);
			},
			request  = () => browser.permissions.request(permission),
			logError = error => console.error(`Snap Links could not request the ${permission.permissions} permission: `, error);

		button.addEventListener('click', () => {
			request()
				.then(update)
				.catch(logError);
		});
		browser.permissions.onAdded?.addListener(update);
		browser.permissions.onRemoved?.addListener(update);

		control.addEventListener('change', () => {
			if(!needs()) {
				previous = control[prop];
				return update();
			}
			// Called synchronously in the change handler, so the browser can still see the user's action
			request()
				.then(granted => {
					if(!granted) {
						control[prop] = previous;
						control.dispatchEvent(new Event('change', { bubbles: true }));	// Saves the previous value again
					}
				}, logError)
				.then(update);
		});

		return update();
	}

	ConfigureElements() {
		for(let elem of $A($('*[browsers]'))) {
			let browsers = elem.getAttribute('browsers')
				.toLowerCase();

			if(this.isChrome && browsers.includes('chrome'))
				continue;
			if(this.isFireFox && browsers.includes('firefox'))
				continue;

			elem.classList.add('disabled');
			for(let subElem of elem.querySelectorAll('input,select,button'))
				subElem.setAttribute('disabled', true);

		}
	}

	detectUIType(aKey) {
		let node = document.getElementById(aKey);
		if(!node)
			return this.UI_MISSING;

		switch(node.tagName) {
			case 'TEXTAREA':
				return this.UI_TYPE_TEXT_FIELD;
			case 'SELECT':
				return this.UI_TYPE_SELECT;
			case 'DETAILS':
				return this.UI_TYPE_OPENER;
			case 'BUTTON':
				return this.UI_TYPE_KEY;
			case 'INPUT':
				break;
			default:
				return this.UI_TYPE_UNKNOWN;
		}

		switch(node.type) {
			case 'text':
			case 'password':
			case 'color':
				return this.UI_TYPE_TEXT_FIELD;
			case 'checkbox':
				return this.UI_TYPE_CHECKBOX;

			default:
				return this.UI_TYPE_UNKNOWN;
		}
	}

	throttledUpdate(aKey, aValue) {
		if(this.throttleTimers[aKey])
			clearTimeout(this.throttleTimers[aKey]);
		this.throttleTimers[aKey] = setTimeout(() => {
			delete this.throttleTimers[aKey];
			this.prefs[aKey] = aValue;
		}, 250);
	}

	/**
	 * Binds a checkbox to a pref.  Most checkbox prefs are booleans: the box shows the pref and saves true or false.
	 *
	 * A pref with two string values can use a checkbox too, when the markup names the two values in data-* attributes
	 * (standard HTML custom attributes, read here through node.dataset; the names are this page's own convention):
	 *
	 *		<input id="StorageAPI" type="checkbox" data-checked="local" data-unchecked="sync">
	 *
	 * The box is checked when the pref equals data-checked, and saves data-checked or data-unchecked when changed.  So
	 * StorageAPI keeps its stored 'local' / 'sync' values, which StoragePrefs reads.
	 */
	bindToCheckbox(aKey) {
		let node                 = document.getElementById(aKey),
			{ checked, unchecked } = node.dataset,
			isBoolean            = checked === undefined;

		node.checked = isBoolean
			? this.prefs[aKey]
			: this.prefs[aKey] === checked;

		node.addEventListener('change', () => {
			if(isBoolean)
				this.throttledUpdate(aKey, node.checked);
			else
				this.throttledUpdate(aKey, node.checked ? checked : unchecked);
		});
	}

	bindToTextField(aKey) {
		let node   = document.getElementById(aKey);
		node.value = this.prefs[aKey];
		node.addEventListener('input', () => {
			this.throttledUpdate(aKey, node.value);
		});
	}

	bindToSelect(aKey) {
		let node   = document.getElementById(aKey);
		node.value = this.prefs[aKey];
		node.addEventListener('change', () => {
			this.throttledUpdate(aKey, node.value);
		});
		node.addEventListener('keyup', () => {
			this.throttledUpdate(aKey, node.value);
		});
	}

	/**
	 * A button that shows a key (one character, '' for none).  A click waits for the next key press, which is saved; Backspace or
	 * Delete turns the key off, Escape or leaving the button keeps it.
	 *
	 * @param {string} aKey
	 */
	bindToKey(aKey) {
		let node      = document.getElementById(aKey),
			recording = false,
			record    = (on) => {
				let key = node.dataset.key;

				recording        = on;
				node.textContent = on ? 'Press a key…' : { '': 'None', ' ': 'Space' }[key] || key.toUpperCase();
				node.classList.toggle('recording', on);
			},
			set       = (key) => {
				let keys;

				node.dataset.key = key;
				record(false);
				keys = $A($('BUTTON.Key')).map(button => button.dataset.key).filter(Boolean);

				$('#SameKeyNote')[0].hidden = new Set(keys).size == keys.length;
			};

		set(this.prefs[aKey]);

		node.addEventListener('click', () => {
			node.focus();	// Not every browser focuses a clicked button, eg: on a Mac
			record(true);
		});
		node.addEventListener('blur', () => record(false));
		node.addEventListener('keydown', (e) => {
			let clears = e.key == 'Backspace' || e.key == 'Delete';

			if(e.key == 'Tab' || e.ctrlKey || e.altKey || e.metaKey || !(recording || clears))
				return;

			e.preventDefault();
			if(e.key == 'Escape') {
				record(false);
			} else if(clears || (e.key.length === 1 && !e.repeat)) {	// Not the held Space that started it, nor Shift, F5, ...
				set(clears ? '' : e.key.toLowerCase());
				this.throttledUpdate(aKey, node.dataset.key);
			}
		});
	}

	bindToOpener(aKey) {
		let node  = document.getElementById(aKey);
		node.open = this.prefs[aKey];
		node.addEventListener('toggle', () => {
			this.throttledUpdate(aKey, node.open);
		});
	}
}

DOMReady.then((e) => {
	new Options(Prefs);
});
