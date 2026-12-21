'use strict';

/* exported SvgOverlayMgr */

/**
 * This class is intended to manage a transparent element sized to overlay the entire document and
 *    used to highlight elements in various ways.
 *
 *    To start with, it will just be to replace the elem.style.outline that's presently used and doesn't
 *    work correctly with elements which are clipped.
 */
class SvgOverlayMgr {
	/**
	 * Creates the SvgOverlay Manager
	 */
	constructor() {
		this.HighlightedElements = [];	// The elements the action acts upon
		this.NextElements        = [];	// The elements Prefs.SwitchGroupKey selects next
		this.ElemRects           = { ActOn: new WeakMap(), NextOn: new WeakMap() };
		this.AvailableRects      = [];

		let Subscription = sub(ContainerElementCreated, (Container) => {
			this.Init(Container);

			Subscription.cancel();
		});

	}

	/**
	 * Initializes the SvgOverlay
	 *
	 * @param {HTMLElement} Container    The SnapLinks Container Element
	 */
	Init(Container) {
		this.Overlay = CreateElement(`
			<svg class="SnapLinksHighlighter" xmlns="http://www.w3.org/2000/svg">
				<rect width="0" height="0"/> <!-- Used for easily cloning the properly namespaced rect -->
			</svg>
		`);
		this.Overlay.style.cssText = 'all: initial; overflow: visible; position: absolute; top: 0px; left: 0px; width: 10px; height: 10px;';
		Container.appendChild(this.Overlay);

		sub(DocSizeChanged, (data) => {
			this.Reposition();
		});

		sub(ElementsSelected, (Elements) => {
			this.Highlight(Elements);
		});

		sub(DragCompleted, (data) => {
			this.Hide();
		});

		sub(ElementPositionsChanged, (data) => {
			this.Reposition();
		});
	}

	/** @returns {string} */
	get style() {
		return `fill: ${Prefs.HighlightColor}; stroke: ${Prefs.HighlightColor}; ${Prefs.HighlightStyles_ActOnElements}`;
	}

	/**
	 * @protected
	 * Gets or Creates an SVGRect element and returns it
	 *
	 * @returns {SVGRectElement|?Node}
	 */
	_AddRect(attr) {
		if(!this.Overlay)
			return null;

		let elem;
		if(!this.AvailableRects.length) {
			elem = this.Overlay.firstElementChild.cloneNode(false);
			this.Overlay.appendChild(elem);
		} else {
			elem = this.AvailableRects.pop();
		}

		/* The style goes through the CSSOM: a page's CSP can block style attributes, never element.style (#527) */
		for(let name of Object.keys(attr)) {
			if(name === 'style')
				elem.style.cssText = attr.style;
			else
				elem.setAttribute(name, attr[name]);
		}

		return elem;
	}

	/**
	 * @param {Node[]}    tSvgElems    An array of SVGRects that are no longer needed, they are hidden and added to available rects
	 *
	 * @returns {SvgOverlayMgr}
	 */
	ReleaseRects(tSvgElems) {
		for(let elem of tSvgElems) {
			elem.style.display = 'none';
			this.AvailableRects.push(elem);
		}

		return this;
	}

	/**
	 * Called to highlight document elements using the SvgOverlay layer
	 *
	 * @param {CategorizedCollection|Element[]} Elements    The elements to highlight; of a collection, ActOn (all of them with LegacyElementTargeting),
	 *															and fainter NextOn
	 *
	 * @returns {SvgOverlayMgr}
	 */
	Highlight(Elements) {
		return Array.isArray(Elements)
			? this.Mark(Elements, [])
			: this.Mark((Prefs.LegacyElementTargeting ? Elements.All : Elements.ActOn) || [], Elements.NextOn || []);
	}

	/**
	 * Draws the rects of the elements acted upon, and those of the elements selected next in a style of their own
	 *
	 * @param {Element[]} tActOn
	 * @param {Element[]} tNextOn    Those in tActOn too are left out
	 *
	 * @returns {SvgOverlayMgr}
	 */
	Mark(tActOn, tNextOn) {
		let ActedOn = new Set(tActOn);

		tNextOn                  = tNextOn.filter(elem => !ActedOn.has(elem));
		this.UpdateRects('ActOn', this.HighlightedElements, tActOn, this.style);
		this.UpdateRects('NextOn', this.NextElements, tNextOn, Prefs.HighlightStyles_NextElements);
		this.HighlightedElements = tActOn;
		this.NextElements        = tNextOn;

		return this;
	}

	/**
	 * Removes the rects of elements that are no longer marked and adds those of newly marked ones
	 *
	 * @param {string}    type          The class of the rects: ActOn or NextOn
	 * @param {Element[]} tPrevElems    The elements marked so far
	 * @param {Element[]} tElems        The elements to mark
	 * @param {string}    style         The style of new rects
	 */
	UpdateRects(type, tPrevElems, tElems, style) {
		let Now    = new Set(tElems),	// Sets, not includes(): thousands of links on a long list
			Before = new Set(tPrevElems),
			Rects  = this.ElemRects[type],
			offset = { x: window.scrollX, y: window.scrollY };

		for(let elem of tPrevElems) {
			if(!Now.has(elem))
				this.ReleaseRects(Rects.get(elem));
		}
		for(let elem of tElems) {
			if(Before.has(elem))
				continue;

			Rects.set(elem, Array.from(ElemDocRects.get(elem, offset), r => this._AddRect({
				x:      r.left,
				y:      r.top,
				width:  r.width,
				height: r.height,
				style:  style,
				class:  type,
			})));
		}
	}

	AddIndexBoundaryMark(y) {
		this._AddRect({
			x:      0,
			y:      y,
			width:  docElem.scrollWidth,
			height: 2,
			style:  Prefs.HighlightStyles_IndexBoundaryMarker,
			class:  'IndexBoundaryMarker',
		});
	}

	AddPoint(x, y, type, attr = {}) {
		this._AddRect(Object.assign({
			x:      x,
			y:      y,
			width:  1,
			height: 1,
			style:  Prefs[`HighlightStyles_${type}`],
			class:  type,
		}, attr));
	}

	AddRect(x, y, width, height, type, attr = {}) {
		this._AddRect(Object.assign({
			x:      x,
			y:      y,
			width:  width,
			height: height,
			style:  Prefs[`HighlightStyles_${type}`],
			class:  type,
		}, attr));
	}

	/**
	 * Called to reconstruct and reposition all element highlights (such as onresize)
	 *
	 * @returns {SvgOverlayMgr}
	 */
	Reposition() {
		let [tActOn, tNextOn] = [this.HighlightedElements, this.NextElements];
		this.Hide();
		return this.Mark(tActOn, tNextOn);
	}

	/**
	 * Called manually to clean up when this object is no longer needed
	 *
	 * @returns {SvgOverlayMgr}
	 */
	Hide() { return this.Mark([], []); }

	/**
	 * Releases the rects that match the given selector
	 * @param {string} selector    Any valid css selector
	 */
	Release(selector) {
		if(this.Overlay)
			this.ReleaseRects(Array.from(this.Overlay.querySelectorAll(selector)));
		return this;
	}
}
