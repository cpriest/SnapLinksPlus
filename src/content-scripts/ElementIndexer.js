'use strict';

/* exported RectMapper, ElementIndexer */

/**
 * This class provides for a cached WeakMap of {Element} to
 * @property {WeakMap<Node,Rect[]>} ElemRects
 */
class RectMapper {
	/** Creates a new RectMapper */
	constructor() {
		sub(DocSizeChanged, (data) => {
			this.clear();
		});
		sub(ElementPositionsChanged, (data) => {
			this.clear();
		});

		this.clear();
	}

	/**
	 * Gets the elements bounding rect(s) in document coordinates
	 *
	 * @param elem    HtmlElement    The element being requested
	 * @param offset  object        The {x,y} offset the document is currently scrolled to (passed for performance reasons)
	 *
	 * @returns {Rect[]}
	 */
	get(elem, offset) {
		return this.GetElementRects(elem, offset);
	}

	/**
	 * Gets the elements bounding rect in document coordinates (largest rect containing all element rects)
	 *
	 * @param elem    HtmlElement    The element being requested
	 * @param offset  object        The {x,y} offset the document is currently scrolled to (passed for performance reasons)
	 *
	 * @returns {Rect}
	 */
	getBounding(elem, offset) {
		let Rects = this.get(elem, offset);
		if(Rects.length === 0)
			return new Rect();

		let br = Rects
			.reduce((dims, r) => {
				return {
					top:    Math.min(dims.top, r.top),
					left:   Math.min(dims.left, r.left),
					bottom: Math.max(dims.bottom, r.bottom),
					right:  Math.max(dims.right, r.right),
				};
			}, { top: Number.MAX_VALUE, left: Number.MAX_VALUE, bottom: 0, right: 0 });

		return new Rect(br.top, br.left, br.bottom, br.right);
	}

	/**
	 * Returns an array of { top, left, width, height } objects which combined make up the bounding rects of the given element,
	 *    this uses the built-in .getClientRects() and additionally compensates for 'block' elements which it would appear is not
	 *    handled appropriately for our needs by Mozilla or the standard
	 *
	 * @param {ClickableElement}    elem     The element to get the client rects for
	 * @param {object}              offset   An object with x, y parameters.  Used to offset the results of getClientRect() to make them documentRects.
	 *
	 * @return {Rect[]}
	 **/
	GetElementRects(elem, offset) {
		offset = offset || { x: 0, y: 0 };

		let Rects = Array.from(elem.getClientRects());

		switch(elem.tagName) {
			case 'A':
				// Include all IMG,SVG elements within the <A>
				Array.from(elem.querySelectorAll('img, svg'))
					.forEach(
						/** @param {Element} innerElem */
						(innerElem) =>
							Rects = Rects.concat(Array.from(innerElem.getClientRects()))
					);
				break;
			case 'INPUT':
				if(['checkbox', 'radio'].indexOf(elem.type) !== -1) {
					let closestLabel = elem.closest('LABEL');
					if(closestLabel) {Rects = Rects.concat($A(closestLabel.getClientRects()));}
					else {
						for(let label of elem.labels)
							Rects = Rects.concat($A(label.getClientRects()));
					}
				}
				break;
		}

		return Rects.map((rect) =>
				new Rect(rect.top + offset.y, rect.left + offset.x,
					rect.bottom + offset.y, rect.right + offset.x)
			)
			.filter((rect) => {
				return rect.width !== 0 && rect.height !== 0;
			});
	}

	/**
	 * Gets the sum of offsetTop/Left through offsetParent chain
	 *
	 * @param {HTMLElement|Element}    elem    The element to calculate the document offset
	 *
	 * @return {Point}
	 */
	GetElementOffset(elem) {
		let offset = { x: 0, y: 0 };
		while(elem) {
			offset.x += elem.offsetLeft;
			offset.y += elem.offsetTop;
			elem = elem.offsetParent;
		}
		return offset;
	}

	/**
	 * Gets the computed font score for the given element, caching the results
	 *        Takes into account fontSize and bold, and the headings inside the element (a search result's title)
	 *
	 * @param {Element} elem    The element to retrieve the computed fontSize of
	 *
	 * @returns int
	 */
	GetFontScore(elem) {
		let CachedStyle = this.StyleCache.get(elem);

		if(!CachedStyle) {
			let ComputedStyle     = window.getComputedStyle(elem);
			CachedStyle           = {
				fontSize:   ComputedStyle.fontSize,
				fontWeight: this.TranslateWeight(ComputedStyle.fontWeight),
			};
			CachedStyle.fontScore = (parseFloat(CachedStyle.fontSize) * 100) + (CachedStyle.fontWeight / 10);
			// console.log(elem.textContent, CachedStyle.fontSize, CachedStyle.fontWeight, CachedStyle.fontScore);								// #DevCode

			// A link whose title is a heading inside it scores as that heading, not as its own smaller text (#526);
			// not a hidden heading (no box) or one for screen readers only (a 1px box)
			for(let heading of elem.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
				if(Array.from(heading.getClientRects()).some(r => r.width > 1 && r.height > 1))
					CachedStyle.fontScore = Math.max(CachedStyle.fontScore, this.GetFontScore(heading));
			}

			this.StyleCache.set(elem, CachedStyle);
		}
		return CachedStyle.fontScore;
	}

	/** Clears the cache of client rects */
	clear() {
		this.ElemRects  = new WeakMap();
		this.StyleCache = new WeakMap();
	}

	TranslateWeight(fontWeight) {
		let n;

		if(!isNaN(n = parseInt(fontWeight)))
			return n;
		if(fontWeight === 'bold')
			return 700;
		return 400;
	}
}

// Buttons to click, not links or checkboxes made from or styled as one.  One with pointer-events: none is usually disabled (#640)
const ButtonSelector = 'button:not([role=checkbox], [role=radio]), input[type=button], input[type=submit], input[type=reset], [role=button]:not(a[href])';

/**
 * A closed menu is often still laid out, only hidden with visibility: hidden or opacity: 0 next to pointer-events: none.
 * The own opacity of a checkbox or radio does not count, a styled one is often a transparent input over a drawn box.
 *
 * @param {Element} elem
 * @return {boolean}
 */
function IsShown(elem) {
	let opacityElem = elem.matches('input[type=checkbox], input[type=radio]') ? elem.parentElement : elem;
	return elem.checkVisibility({ visibilityProperty: true }) && opacityElem.checkVisibility({ opacityProperty: true });
}

/**
 * This class is responsible for:
 *  - Identifying/Tracking which elements in the document are selectable
 *  - Quickly filtering selectable elements by a document coordinate rect
 */
class ElementIndexer {
	/** Constructs a new ElementIndexer */
	constructor() {
		this.ResetGroups();

		sub(DragRectChanged, (data) => {
			if(!this.Elements)
				this.UpdateIndex();

			// Only a lasso that shows is searched, also after a scroll (#355)
			this.LastDragDims = data.visible ? data.dims : undefined;

			if(data.visible)
				pub(ElementsSelected, this.Search(this.LastDragDims));

		});

		sub(DragCompleted, (data) => {
			delete this._Elements;
			delete this.LastDragDims;
			this.ResetGroups();
		});
		// The page grew or shrank during the drag, eg: it loaded more results as it scrolled (#141): query it again
		sub(DocSizeChanged, (data) => {
			delete this._Elements;
		});
		sub(ElementPositionsChanged, (data) => {
			// No lasso shows yet: drop the index, the first DragRectChanged builds it again (#355)
			if(!this.LastDragDims) {
				delete this._Elements;
				return;
			}

			this.UpdateIndex();
			pub(ElementsSelected, this.Search(this.LastDragDims));
		});
	}

	/**
	 * @returns {Set<Element>}
	 */
	get Elements() {
		if(this._Elements)
			return this._Elements;

		this._Elements = new Set(document.querySelectorAll(
			[
				'A[href]:not([href=""])',
				'INPUT[type="button"]',
				'INPUT[type="submit"]',
				'INPUT[type="reset"]',
				'INPUT[type="checkbox"]',
				'INPUT[type="radio"]',
				'BUTTON',
				'*[aria-checked]',
				'*[role="checkbox"]',
				'*[role="button"]',
				'*[role="link"]',
				'*[role="radio"]',
			].join(', ')
		));

//		console.log($('STYLE').map((elem) => elem.innerText));
		let rr, offset = { x: window.scrollX, y: window.scrollY },
			Pruned     = 0;

		if(Prefs.Debug_Measure_IndexingSpeed)
			rr = new RateReporter(`Pruned \${Count} of ${this._Elements.size} Queried Elements in \${Elapsed} (\${PerSecond})`);

		for(let elem of this._Elements) {
			let br = ElemDocRects.getBounding(elem, offset);

			if(br.height <= 0 || br.width <= 0) {
				Pruned++;
				this._Elements.delete(elem);
			}
		}
		if(rr)
			rr.report(Pruned);

		this.UpdateIndex();

		return this._Elements;
	}

	/**
	 * @private
	 * Updates the index of this.Elements separated into N buckets for quickly paring down the elements to be checked for intersection of the selection rectangle
	 */
	UpdateIndex() {
		let [, docHeight] = GetDocumentDims();
		let Buckets       = Prefs.IndexBuckets,
			offset        = { x: window.scrollX, y: window.scrollY },
			rr;

		this.ElemChecks = new Map();

		if(Prefs.Debug_Show_IndexBoundaryMarkers)
			SvgOverlay.Release('.IndexBoundaryMarker');

		this.BoundaryIndex = [];
		for(let j = 0; j < Buckets; j++) {
			if(Prefs.Debug_Show_IndexBoundaryMarkers)
				SvgOverlay.AddIndexBoundaryMark((docHeight / Buckets) * j);
			this.BoundaryIndex[j] = new Set();
		}

//		console.log('Buckets: %d, scrollY: %d, docHeight: %d', Buckets, scrollY, docHeight);			// #DevCode
//		console.log(this.BoundaryIndex);																// #DevCode

		if(Prefs.Debug_Measure_IndexingSpeed)
			rr = new RateReporter('Calculated ${Count} Elements in ${Elapsed} (${PerSecond})');

		for(let elem of this.Elements) {

			// 5x Faster but less accurate in some cases
//			let br = elem.getBoundingClientRect();

			// 5x Slower but perfectly accurate
			let br = ElemDocRects.getBounding(elem, offset);

			let topIdx = Math.floor(br.top * Buckets / docHeight),
				botIdx = Math.floor(br.bottom * Buckets / docHeight);

			// Allow out of bounds by one bucket for slightly mis-positioned elements.
			if(topIdx == -1)
				topIdx = 0;
			if(botIdx == Buckets)
				botIdx = Buckets - 1;

			if(Prefs.DevMode && Tracking(elem)) {
				console.log('Track[Indexer]: %o\n\t%o', elem,
					{
						'Buckets.top/bottom/max': `${topIdx}, ${botIdx}, ${Prefs.IndexBuckets}`,
						'BoundingRect':           { top: br.top, bottom: br.bottom },
						'Window.scrollY':         scrollY,
						'Document.scrollHeight':  docHeight,
					});
			}

			if(!this.BoundaryIndex[topIdx] || !this.BoundaryIndex[botIdx]) {
				// Elements top or bottom is out of bounds, skip it
				if(Prefs.Debug_Log_OutOfBoundElements)
					console.log('oob: %o, br.t: %d, br.b: %d, scrollY: %d, docHeight: %d', elem, br.top, br.bottom, scrollY, docHeight, topIdx, botIdx);
				continue;
			}

			for(let j = topIdx; j <= botIdx; j++)
				this.BoundaryIndex[j].add(elem);
		}
		if(rr)
			rr.report(this.Elements.size);
	}

	/**
	 * Search the index for all elements that intersect with the selection rect
	 *
	 * @param {Rect} sel    The rect in document coordinates to search
	 */
	Search(sel) {
		if(!(sel instanceof Rect))
			return new CategorizedCollection();

		let rr;
		if(Prefs.Debug_Measure_SearchSpeed)
			rr = new RateReporter('Found ${Count} Elements in ${Elapsed} (${PerSecond})');

		let [, docHeight] = GetDocumentDims();
		let Buckets       = Prefs.IndexBuckets,
			FirstBucket   = Math.floor(sel.top * Buckets / docHeight),
			LastBucket    = Math.floor(sel.bottom * Buckets / docHeight),
			offset        = { x: window.scrollX, y: window.scrollY },
			Matches       = new Set(),
			NonMatches    = new Set();

		let [clientWidth, clientHeight] = GetClientDims();
		let elOverlay                   = SvgOverlay.Overlay;

		// Our highlights cover the page, document.elementFromPoint has to look through them
		let pointerEvents             = elOverlay.style.pointerEvents;
		elOverlay.style.pointerEvents = 'none';

		for(let j = FirstBucket; j <= LastBucket; j++) {
			for(let elem of this.BoundaryIndex[j]) {
				if(Matches.has(elem) || NonMatches.has(elem))
					continue;

				let elemNotes = this.ElemChecks.get(elem) || {};

				// If the element is obscured, remove it and move on (could be in multiple buckets)
				if(elemNotes.Obscured === true) {
					this.BoundaryIndex[j].delete(elem);
					continue;
				}

				for(let r of ElemDocRects.get(elem, offset)) {
					if(!sel.Intersects(r))
						continue;

					// Check to see if the point in the middle of the rect is the element or a descendent, if not then
					// it is obscured.  This takes care of display: none, visibility: hidden & width/height of 0, does
					// not account for opacity: 0 though.
					if(undefined === elemNotes.Obscured) {
						let left = r.left + (r.width / 2) - offset.x,
							top  = r.top + (r.height / 2) - offset.y;

						// Chrome rounds the point: in the last half pixel it is outside the window, where no element is found
						if(left > 0 && Math.round(left) < clientWidth && top > 0 && Math.round(top) < clientHeight) {
							let elPoint = document.elementFromPoint(left, top);

							if(elPoint != elem && !elem.contains(elPoint) && elPoint.tagName !== 'LABEL' &&
							!(elPoint.contains(elem) && getComputedStyle(elem).pointerEvents === 'none' && !elem.matches(ButtonSelector) && IsShown(elem)) &&
							!Array.from(elem.labels || []).some(label => label.contains(elPoint))) {
								elemNotes.Obscured = true;
								this.BoundaryIndex[j].delete(elem);

								// let yy, zzz = Array.from(document.elementsFromPoint(left, top));		// #DevCode
								// console.log(elem, elPoint, [zzz], zzz.indexOf(elem));   				// #DevCode

								if(Prefs.Debug_Show_ObscuredMarks) {
									SvgOverlay.AddRect(r.left, r.top, r.width, r.height, 'ObscuredRect');
									SvgOverlay.AddPoint(left, top, 'ObscuredPoint');
									console.log('%o is obscured by %o, r=%o', elem, elPoint, r);
								}
								break;
							} else {
								elemNotes.Obscured = false;
							}
						}
					}

					Matches.add(elem);
					break;	// for(let r of Rects...
				}
				this.ElemChecks.set(elem, elemNotes);
				NonMatches.add(elem);
			}
		}
		elOverlay.style.pointerEvents = pointerEvents;

		if(rr)
			rr.report(Matches.size);

		return new CategorizedCollection(Matches, this.ChosenGroup, this.AddedGroups);
	}

	/**
	 * Acts upon the next group of the lasso's elements (see CategorizedCollection.Groups) for the rest of this drag, see Prefs.SwitchGroupKey
	 *
	 * @param {CategorizedCollection} Elements    The elements the lasso holds now
	 */
	SwitchGroup(Elements) {
		if(!this.LastDragDims || !Elements || Elements.Groups.length < 2)
			return;

		this.ChosenGroup = Elements.NextGroup;
		pub(ElementsSelected, this.Search(this.LastDragDims));
	}

	/**
	 * Adds the group of links or clickable elements acted upon to those acted upon for the rest of this drag, or takes it out again,
	 *	see Prefs.AddGroupKey.  Checkboxes and radio buttons are not combined with anything.
	 *
	 * @param {CategorizedCollection} Elements    The elements the lasso holds now
	 */
	AddGroup(Elements) {
		let Current = Elements?.AddableGroup;

		if(!this.LastDragDims || !Current)
			return;

		if(Elements.IsAdded(Current))
			this.AddedGroups = this.AddedGroups.filter(added => !CategorizedCollection.SameGroup(added, Current));
		else
			this.AddedGroups = this.AddedGroups.concat(Current);
		this.ChosenGroup = Current;	// Else a lasso that grows over more checkboxes than links would act upon those alone
		pub(ElementsSelected, this.Search(this.LastDragDims));
	}

	/**
	 * Each drag starts with the default group and none added
	 */
	ResetGroups() {
		delete this.ChosenGroup;
		this.AddedGroups = [];
	}
}
