'use strict';

/* exported CategorizedCollection */

const CT_LINKS        = 'Links',
		CT_CLICKABLE    = 'Clickable',
		CT_CHECKBOXES   = 'Checkboxes',
		CT_RADIOBUTTONS = 'Radio Buttons';

// The kinds that can be acted upon together (Prefs.AddGroupKey): buttons are mostly links in the form of a button
const COMBINABLE = [CT_LINKS, CT_CLICKABLE];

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
 * @property {ElementGroup[]}		Groups			In category order, the largest font first, starting with the one acted upon by default; Prefs.SwitchGroupKey moves between them
 * @property {string|undefined}		GroupKey		The key of the group the action acts upon
 * @property {GroupId|undefined}	ChosenGroup		The group the user switched to during this drag, undefined until they do
 * @property {GroupId[]}			AddedGroups		The groups of links and clickable elements the user added during this drag (Prefs.AddGroupKey),
 *													acted upon with GroupKey's when that is one of links or clickable elements too
 * @property {string[]}				ActTypes		The CT_* constants of the kinds the action acts upon, in category order: GreatestType and the added groups'
 */
class CategorizedCollection {
	/**
	 * @param {Element[]|Set} tElems			The elements to categorize
	 * @param {GroupId}       [ChosenGroup]		The group to act upon (see Groups), or else the largest of its category, when the collection holds one
	 * @param {GroupId[]}     [AddedGroups]		Groups to act upon as well, see IsAdded()
	 */
	constructor(tElems = [], ChosenGroup = undefined, AddedGroups = []) {
		if(!tElems || !tElems[Symbol.iterator])
			throw new TypeError('CategorizedCollection requires an interable for its first parameter.');

		this.ChosenGroup = ChosenGroup;
		this.AddedGroups = AddedGroups;
		this.CategorizeMatches(Array.from(tElems));
	}

	/**
	 * An alias for the elements of the category the action acts upon (GreatestType)
	 *
	 * @return {Element[]}
	 */
	get Greatest() { return this.ElementsOf(this.GreatestType); }

	/**
	 * The elements of a category
	 *
	 * @param {string} Type    A CT_* constant
	 *
	 * @return {Element[]}
	 */
	ElementsOf(Type) { return Type == CT_RADIOBUTTONS ? this.RadioButtons : this[Type]; }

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
	 * The group acted upon, if it is one that Prefs.AddGroupKey adds: links or clickable elements
	 *
	 * @returns {GroupId|undefined}
	 */
	get AddableGroup() {
		let group = this.Groups.find(({ Key, Type }) => Key === this.GroupKey && COMBINABLE.includes(Type));

		return group && { Key: group.Key, Type: group.Type };
	}

	/**
	 * An alias for returning a collection of all {Element}s in all categories
	 *
	 * @returns {Element[]}
	 */
	get All() { return this.Links.concat(this.Clickable, this.Checkboxes, this.RadioButtons); }

	/**
	 * The elements the action acts upon, as highlighted: those of each kind in ActTypes; of links, see ShownLinks()
	 *
	 * @returns {Element[]}
	 */
	get ActOn() {
		return this.ActTypes.flatMap(type => (type == CT_LINKS ? this.ShownLinks() : this.ElementsOf(type)));
	}

	/**
	 * The elements a press of Prefs.SwitchGroupKey acts upon, which are marked: those of NextGroup and of the added groups it combines with
	 *
	 * @returns {Element[]}
	 */
	get NextOn() {
		let next = this.NextGroup;

		if(!Prefs.SwitchGroupKey || this.Groups.length < 2)
			return [];

		let groups     = this.Groups.filter(group => group.Key === next.Key || this.IsAdded(group, next.Type)),
			ElementsOf = (links) => groups.filter(group => (group.Type == CT_LINKS) === links).flatMap(group => group.Elements);

		return this.ShownLinks(ElementsOf(true)).concat(ElementsOf(false));
	}

	/**
	 * The number of groups in the collection that the user added, see IsAdded()
	 *
	 * @returns {number}
	 */
	get AddedCount() { return this.Groups.filter(group => this.IsAdded(group)).length; }

	/**
	 * Of the given links, those that show their page (see LinkPageKey()) best: in words only, else in words over a picture,
	 *	else at all. So a video's title has a box and its thumbnail, "Now playing" on it or not, and "12:34" have none, while an
	 *	author named in each row has one in each row (#613)
	 *
	 * @param {Element[]} [Links]    The links acted upon, or those of a group
	 *
	 * @returns {Element[]}
	 */
	ShownLinks(Links = this.Links) {
		let Pages = new Map(),
			Shown = new Set(),
			Rank  = (elem) => (this.ShowsLabel(elem) ? (this.ShowsPicture(elem) ? 1 : 2) : 0);

		for(let elem of Links) {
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
		return Links.filter(elem => Shown.has(elem));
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
			this.Clickable    = this.Clickable.filter(elem => !this.IsPageControl(elem));
			this.Checkboxes   = this.Checkboxes.filter(elem => !this.IsDisabled(elem));
			this.RadioButtons = this.RadioButtons.filter(elem => !this.IsDisabled(elem));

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
		let Every = { [CT_LINKS]: this.Links, [CT_CLICKABLE]: this.Clickable };	// In page order

		for(let type of COMBINABLE)
			this.KeepGroups(type, this.Groups.filter(group => group.Type == type).slice(0, 1), Every[type]);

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

		// The group acted upon by default is the first
		let Main = this.Groups.findIndex(group => group.Type == this.GreatestType);

		this.Groups.push(...this.Groups.splice(0, Math.max(Main, 0)));

		// The action acts upon the group the user switched to, or the largest of its kind (eg: after Alt changed the groups), else of the greatest kind,
		//	and upon the groups the user added
		let Chosen = this.ChosenGroup || {},
			Acted  = this.Groups.find(group => group.Key === Chosen.Key) || this.Groups.find(group => group.Type === Chosen.Type) ||
					 this.Groups.find(group => group.Type == this.GreatestType);

		this.ActTypes = [];
		if(Acted) {
			this.GreatestType = Acted.Type;
			this.GroupKey     = Acted.Key;

			let ActedGroups = this.Groups.filter(group => group === Acted || this.IsAdded(group));

			this.ActTypes = [CT_LINKS, CT_CLICKABLE, CT_CHECKBOXES, CT_RADIOBUTTONS].filter(type => ActedGroups.some(group => group.Type == type));

			for(let type of COMBINABLE) {
				if(this.ActTypes.includes(type))
					this.KeepGroups(type, ActedGroups.filter(group => group.Type == type), Every[type]);
			}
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
		if(this.IsDisabled(elem))
			return true;

		// An input button shows its value, or a default label (Submit, Reset) without one
		return elem.tagName != 'INPUT' && !this.ShowsLabel(elem);
	}

	/**
	 * Whether an element is disabled, so a click on it does nothing
	 *
	 * @param {Element} elem	The element being checked
	 *
	 * @return {boolean}
	 */
	IsDisabled(elem) {
		return elem.disabled === true || elem.matches(':disabled') || (elem.getAttribute('aria-disabled') || '').toLowerCase() == 'true';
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
	 * Keeps only the elements of the given groups of one kind (links or clickable elements), the others of that kind go to its Filtered list
	 *
	 * @param {string}         Type      CT_LINKS or CT_CLICKABLE
	 * @param {ElementGroup[]} Groups    Groups of that kind
	 * @param {Element[]}      Every     Every element of that kind, in page order, which both lists keep
	 */
	KeepGroups(Type, Groups, Every) {
		let [Kept, Filtered] = { [CT_LINKS]: ['Links', 'FilteredLinks'], [CT_CLICKABLE]: ['Clickable', 'FilteredClickable'] }[Type],
			InGroups         = new Set(Groups.flatMap(group => group.Elements));

		this[Kept]     = Every.filter(elem => InGroups.has(elem));
		this[Filtered] = Every.filter(elem => !InGroups.has(elem));
	}

	/**
	 * Whether the user added the group and it is acted upon: not while the group acted upon is one of checkboxes or radio buttons
	 *
	 * @param {GroupId} Group
	 * @param {string}  [ActedType]    The CT_* constant of the group acted upon
	 *
	 * @returns {boolean}
	 */
	IsAdded(Group, ActedType = this.GreatestType) {
		return COMBINABLE.includes(ActedType) && this.AddedGroups.some(added => CategorizedCollection.SameGroup(added, Group));
	}

	/**
	 * Whether two groups are the same, also after Alt changed the groups: a group of all links holds the links of each size and the reverse
	 *
	 * @param {GroupId} a
	 * @param {GroupId} b
	 *
	 * @returns {boolean}
	 */
	static SameGroup(a, b) {
		return a.Key === b.Key || (a.Type === b.Type && (a.Key === a.Type || b.Key === b.Type));
	}
}
