'use strict';

/* exported CategorizedCollection */

const CT_LINKS        = 'Links',
		CT_CLICKABLE    = 'Clickable',
		CT_CHECKBOXES   = 'Checkboxes',
		CT_RADIOBUTTONS = 'Radio Buttons';

// The elements that show a picture, eg: in a link; not an SVG, mostly an icon
const PICTURES = 'img, picture, video, canvas, input[type="image"]';

/**
 * @typedef {{Key: string, Type: string}}							GroupId			A group's key, eg: 'Links 1640', and its category (a CT_* constant)
 * @typedef {{Key: string, Type: string, Elements: Element[]}}		ElementGroup	Links or clickable elements of one font score, or all checkboxes, or all radio buttons
 */

/**
 * This class categorizes a collection of selected elements and provide utilities around the collection of {Element}s
 *
 * @property {string}				GreatestType	The CT_* constant of the category the action acts upon: the greatest number of elements, or the chosen group's
 *
 * @property {Element[]}			 Links			The A elements in the collection
 * @property {HTMLInputElement[]}	Buttons		 The INPUT elements in the collection that are buttons
 * @property {HTMLInputElement[]}	Checkboxes		The INPUT elements in the collection that are checkboxes
 * @property {HTMLInputElement[]}	RadioButtons	The INPUT elements in the collection that are radio buttons
 *
 * @property {ElementGroup[]}		Groups			In category order, the largest font first; a tap of Prefs.SwitchGroupKey moves between them
 * @property {string|undefined}		GroupKey		The key of the group the action acts upon
 * @property {GroupId|undefined}	ChosenGroup		The group the user switched to during this drag, undefined until they do
 */
class CategorizedCollection {
	/**
	 * @param {Element[]|Set} tElems			The elements to categorize
	 * @param {GroupId}       [ChosenGroup]		The group to act upon (see Groups), or else the largest of its category, when the collection holds one
	 */
	constructor(tElems = [], ChosenGroup = undefined) {
		if(!tElems || !tElems[Symbol.iterator])
			throw new TypeError('CategorizedCollection requires an interable for its first parameter.');

		this.ChosenGroup = ChosenGroup;
		this.CategorizeMatches(Array.from(tElems));
	}

	/**
	 * An alias for the elements of the category the action acts upon (GreatestType)
	 *
	 * @return {Element[]}
	 */
	get Greatest() { return this.GreatestType == CT_RADIOBUTTONS ? this.RadioButtons : this[this.GreatestType]; }

	/**
	 * The group after the one acted upon, the first one after the last
	 *
	 * @returns {GroupId|undefined}
	 */
	get NextGroup() {
		let i    = this.Groups.findIndex(group => group.Key === this.GroupKey),
			next = this.Groups[(i + 1) % this.Groups.length];

		return next && { Key: next.Key, Type: next.Type };
	}

	/**
	 * An alias for returning a collection of all {Element}s in all categories
	 *
	 * @returns {Element[]}
	 */
	get All() { return this.Links.concat(this.Clickable, this.Checkboxes, this.RadioButtons); }

	/**
	 * The elements the action acts upon, as highlighted: the greatest category; of links, those that show their page (see LinkPageKey())
	 *	best: in words only, else in words over a picture, else at all. So a video's title has a box and its thumbnail, "Now playing"
	 *	on it or not, and "12:34" have none, while an author named in each row has one in each row (#613)
	 *
	 * @returns {Element[]}
	 */
	get ActOn() {
		if(!this.GreatestType)
			return [];
		if(this.GreatestType != CT_LINKS)
			return this.Greatest;

		let Pages = new Map(),
			Shown = new Set(),
			Rank  = (elem) => (this.ShowsLabel(elem) ? (this.ShowsPicture(elem) ? 1 : 2) : 0);

		for(let elem of this.Links) {
			let key = LinkPageKey(elem);

			if(!Pages.has(key))
				Pages.set(key, []);
			Pages.get(key).push(elem);
		}
		for(let links of Pages.values()) {
			let ranks = links.length > 1 ? links.map(Rank) : [0],	// The only link to its page needs no rank
				best  = ranks.reduce((a, b) => Math.max(a, b));

			links.forEach((elem, i) => ranks[i] === best && Shown.add(elem));
		}
		return this.Links.filter(elem => Shown.has(elem));
	}

	/**
	 * Returns a {Map} of element counts by CT_* Category
	 *
	 * @returns {Map}
	 */
	get Counts() {
		let Counts = new Map();
		Counts.set(CT_LINKS, this.Links.length);
		Counts.set(CT_CLICKABLE, this.Clickable.length);
		Counts.set(CT_CHECKBOXES, this.Checkboxes.length);
		Counts.set(CT_RADIOBUTTONS, this.RadioButtons.length);
		return Counts;
	}

	/**
	 * Categorizes an array of HtmlElements by categories such as Links, Buttons, etc.
	 *
	 * @private
	 *
	 * @param {Element[]} tElems	The elements to categorize
	 */
	CategorizeMatches(tElems) {
		this.Links             = [];
		this.FilteredLinks     = [];
		this.Clickable         = [];
		this.FilteredClickable = [];
		this.Checkboxes        = [];
		this.RadioButtons      = [];
		this.Unknown           = [];
		this.TextCache         = new Map();
		this.Legacy            = Prefs.LegacyElementTargeting;	// The rules of 3.2.1 and earlier: none of the #282 rules below apply

		for(let elem of tElems) {
			if(this.CategorizeByTag(elem))
				continue;
			if(this.CategorizeByAttributes(elem))
				continue;

			if(Prefs.DevMode)
				this.Unknown.push(elem);
		}
		if(!this.Legacy) {
			this.Clickable = this.Clickable.filter(elem => !this.IsPageControl(elem));

			// Drop icon-only links (vote arrows, share icons) when the lasso holds anything that shows content
			//noinspection JSBitwiseOperatorUsage
			if(!(LastModifierKeys & ALT) && (this.Checkboxes.length || this.RadioButtons.length || this.Links.some(elem => this.ShowsContent(elem))))
				this.Links = this.Links.filter(elem => this.ShowsContent(elem));
		}

		//noinspection JSBitwiseOperatorUsage
		let BySize = !(LastModifierKeys & ALT) && !Prefs.DisableFontWeightFiltering;

		this.Groups = [
			...this.GroupBySize(CT_LINKS, this.Links, BySize),
			...this.GroupBySize(CT_CLICKABLE, this.Clickable, BySize),
			...this.GroupBySize(CT_CHECKBOXES, this.Checkboxes, false),
			...this.GroupBySize(CT_RADIOBUTTONS, this.RadioButtons, false),
		];

		// Links and clickable elements keep their largest font, the first group of their kind
		this.KeepGroup(this.Groups.find(group => group.Type == CT_LINKS));
		this.KeepGroup(this.Groups.find(group => group.Type == CT_CLICKABLE));

		// Pre-calculate greatest count of categorized elements; clickable elements win only when nothing else is selected (#282)
		let GreatestCount = 0;

		for(let [t, c] of this.Counts) {
			if((this.Legacy || t != CT_CLICKABLE) && c > GreatestCount) {
				this.GreatestType = t;
				GreatestCount     = c;
			}
		}
		if(!GreatestCount && this.Clickable.length)
			this.GreatestType = CT_CLICKABLE;

		// The action acts upon the group the user switched to, or the largest of its kind (eg: after Alt changed the groups), else of the greatest kind
		let Chosen = this.ChosenGroup || {},
			Acted  = this.Groups.find(group => group.Key === Chosen.Key) || this.Groups.find(group => group.Type === Chosen.Type) ||
					 this.Groups.find(group => group.Type == this.GreatestType);

		if(Acted) {
			this.GreatestType = Acted.Type;
			this.GroupKey     = Acted.Key;
			this.KeepGroup(Acted);
		}
		if(Prefs.DevMode && this.Unknown.length) {
			console.log('Didn\'t know what to do with %d elements:', this.Unknown.length);
			console.log(this.Unknown);
		}
	}

	/**
	 * Identifies elements that match certain tag names
	 *
	 * @param {ClickableElement} elem	The element being checked
	 *
	 * @return {boolean} True if element was handled
	 */
	CategorizeByTag(elem) {
		switch(elem.tagName) {
			case 'A':
				if(elem.href.length === 0 || elem.href.substr(0, 11) == 'javascript:' || (!this.Legacy && this.IsScriptAnchor(elem)))
					this.Clickable.push(elem);
				else
					this.Links.push(elem);
				return true;
			case 'INPUT':
				/** @var {HTMLInputElement} [elem] */
				switch(elem.type.toLowerCase()) {
					case 'submit':
					case 'reset':
					case 'button':
						this.Clickable.push(elem);
						return true;
					case 'checkbox':
						this.Checkboxes.push(elem);
						return true;
					case 'radio':
						this.RadioButtons.push(elem);
						return true;
				}
				break;
			case 'BUTTON':
				// Another role (tab, combobox) makes it another widget; role=link has no URL to open, so it is clicked
				if(!this.Legacy && !['button', 'link'].includes((elem.getAttribute('role') || 'button').toLowerCase()))
					return false;
				this.Clickable.push(elem);
				return true;
		}
		return false;
	}

	/**
	 * Whether a link is href="#" to its own page, which only runs a script of the page (like javascript:)
	 *
	 * @param {HTMLAnchorElement} elem	The link being checked
	 *
	 * @return {boolean}
	 */
	IsScriptAnchor(elem) {
		return elem.href.endsWith('#') && elem.href.slice(0, -1) == location.href.split('#')[0];
	}

	/**
	 * Whether an element shows text, a picture, or is larger than an icon
	 *
	 * @param {Element} elem	The element being checked
	 *
	 * @return {boolean}
	 */
	ShowsContent(elem) {
		if(this.ShowsText(elem) || elem.querySelector(PICTURES) !== null)
			return true;

		let { width, height } = elem.getBoundingClientRect();
		return width > 48 && height > 48;
	}

	/**
	 * Whether an element shows a picture larger than an icon: a thumbnail, not an avatar or an emoji in a name
	 *
	 * @param {Element} elem	The element being checked
	 *
	 * @return {boolean}
	 */
	ShowsPicture(elem) {
		return Array.from(elem.querySelectorAll(PICTURES)).some((pic) => {
			let { width, height } = pic.getBoundingClientRect();
			return width > 48 && height > 48;
		});
	}

	/**
	 * Whether an element shows a letter, digit or punctuation, not only a symbol (★, ×) or an icon font's glyph
	 *
	 * @param {Element} elem	The element being checked
	 *
	 * @return {boolean}
	 */
	ShowsText(elem) {
		return /[\p{L}\p{N}\p{P}]/u.test(this.ShownText(elem));
	}

	/**
	 * Whether an element shows a label: a word, not only a count or a time ("17" or "1.2K" next to a like icon, "12:34")
	 *
	 * @param {Element} elem	The element being checked
	 *
	 * @return {boolean}
	 */
	ShowsLabel(elem) {
		return /\p{L}/u.test(this.ShownText(elem).replace(/\d[\d.,\s]*[KMB]?\b/gi, ''));
	}

	/**
	 * The text an element shows (innerText, or textContent for SVG), cached for this collection
	 *
	 * @param {Element} elem	The element
	 *
	 * @return {string}
	 */
	ShownText(elem) {
		if(!this.TextCache.has(elem))
			this.TextCache.set(elem, (elem.innerText ?? elem.textContent).trim());
		return this.TextCache.get(elem);
	}

	/**
	 * Whether a clickable element is part of the page's own UI: opens a menu, toggles, is disabled, or shows only an icon or a count
	 *
	 * @param {Element} elem	The clickable element being checked
	 *
	 * @return {boolean}
	 */
	IsPageControl(elem) {
		let popup = elem.getAttribute('aria-haspopup');

		if((popup !== null && popup.toLowerCase() != 'false') || elem.hasAttribute('aria-expanded') || elem.hasAttribute('aria-pressed'))
			return true;
		if(elem.disabled === true || elem.matches(':disabled') || (elem.getAttribute('aria-disabled') || '').toLowerCase() == 'true')
			return true;

		// An input button shows its value, or a default label (Submit, Reset) without one
		return elem.tagName != 'INPUT' && !this.ShowsLabel(elem);
	}

	/**
	 * Identifies elements that match certain element attributes
	 *
	 * @param {ClickableElement} elem	The element being checked
	 *
	 * @return {boolean} True if element was handled
	 */
	CategorizeByAttributes(elem) {
		if(elem.hasAttribute('aria-checked')) {
			this.Checkboxes.push(elem);
			return true;
		}

		let role = (elem.getAttribute('role') || '').toLowerCase();
		switch(role) {
			case 'checkbox':
				this.Checkboxes.push(elem);
				return true;
			case 'button':
				this.Clickable.push(elem);
				return true;
			case 'link':
				this.Links.push(elem);
				return true;
			case 'radio':
				this.RadioButtons.push(elem);
				return true;
		}
		return false;
	}

	/**
	 * Splits the elements of one kind into groups by their font score, the largest first
	 *
	 * @param {string}    Type        The CT_* constant of the elements
	 * @param {Element[]} Elements    The elements of that kind
	 * @param {boolean}   BySize      False for one group of all of them
	 *
	 * @return {ElementGroup[]}
	 */
	GroupBySize(Type, Elements, BySize) {
		if(!Elements.length)
			return [];
		if(!BySize)
			return [{ Key: Type, Type, Elements }];

		let ByScore = new Map();

		for(let elem of Elements) {
			let Score = ElemDocRects.GetFontScore(elem);

			if(!ByScore.has(Score))
				ByScore.set(Score, []);
			ByScore.get(Score).push(elem);
		}
		return Array.from(ByScore)
			.sort(([a], [b]) => b - a)
			.map(([Score, Elems]) => ({ Key: `${Type} ${Score}`, Type, Elements: Elems }));
	}

	/**
	 * Keeps only the group's elements of its kind (links or clickable elements), the others of that kind go to its Filtered list
	 *
	 * @param {ElementGroup} [Group]
	 */
	KeepGroup(Group) {
		let [Kept, Filtered] = { [CT_LINKS]: ['Links', 'FilteredLinks'], [CT_CLICKABLE]: ['Clickable', 'FilteredClickable'] }[Group?.Type] || [];

		if(!Kept)
			return;

		let InGroup = new Set(Group.Elements);

		this[Filtered] = this[Kept].concat(this[Filtered]).filter(elem => !InGroup.has(elem));
		this[Kept]     = Group.Elements;
	}
}
