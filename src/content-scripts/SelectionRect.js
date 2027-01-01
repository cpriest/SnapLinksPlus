'use strict';

/* exported SelectionRect */

/**
 * @property {number} top       The normalized top coordinate of the Rect
 * @property {number} left      The normalized left coordinate of the Rect
 * @property {number} bottom    The normalized bottom coordinate of the Rect
 * @property {number} right     The normalized right coordinate of the Rect
 * @property {number} width     The width of the Rect
 * @property {number} height    The height of the Rect
 */
class Rect {
	/**
	 * Constructs the {Rect} object
	 *
	 * @param {number} top     The top coordinate
	 * @param {number} left    The left coordinate
	 * @param {number} bottom  The bottom coordinate
	 * @param {number} right   The right coordinate
	 */
	constructor(top = 0, left = 0, bottom = 0, right = 0) {
		[this.originTop, this.originLeft]              = [top, left];
		[this.top, this.left, this.bottom, this.right] = [top, left, bottom, right];
		this.CalculateProperties();
	}

	/**
	 * @param {number} top     The initial top coordinate (typically of the mousedown event)
	 * @param {number} left    The initial left coordinate (typically of the mousedown event)
	 */
	SetOrigin(top, left) {
		this.originTop  = top;
		this.originLeft = left;

		return this.CalculateProperties();
	}

	/**
	 * Sets the bottom/right coordinate and ensures top/left are lowest numbers in case of inversion
	 *
	 * @param {number} bottom    The bottom coordinate
	 * @param {number} right    The right coordinate
	 *
	 * @returns {Rect}
	 */
	SetBottomRight(bottom, right) {
		[this.top, this.left]     = [Math.min(this.originTop, bottom), Math.min(this.originLeft, right)];
		[this.bottom, this.right] = [Math.max(this.originTop, bottom), Math.max(this.originLeft, right)];
		return this.CalculateProperties();
	}

	/**
	 * Calculates additional properties after top/left/bottom/right changes
	 *
	 * @returns {Rect}
	 */
	CalculateProperties() {
		this.width  = this.right - this.left;
		this.height = this.bottom - this.top;
		return this;
	}

	/**
	 * Expands the rect by x, y.  eg: .Expand(1, 0) -> left--; right++;
	 *    Negative values are permitted to
	 *
	 * @param {number} x    The amount by which to expand the {Rect}
	 * @param {number} y    The amount by which to expand the {Rect}
	 *
	 * @returns {Rect}
	 */
	Expand(x, y) {
		[this.top, this.bottom] = [this.top - y, this.bottom + y];
		[this.left, this.right] = [this.left - x, this.right + x];
		return this.CalculateProperties();
	}

	/**
	 * Checks for intersection with another {Rect}
	 *
	 * @param {Rect} r    The {Rect} to check for intersection
	 *
	 * @returns {boolean}
	 */
	Intersects(r) {
		/* Some/most of this code is duplicated from other parts of this class for performance reasons */

		// If the greatest top is higher than the lowest bottom, they don't intersect
		let GreatestTop  = Math.max(this.top, r.top),
			LowestBottom = Math.min(this.bottom, r.bottom);
		if(GreatestTop > LowestBottom)
			return false;

		// If the greatest left is higher than the lowest right, they don't intersect
		let GreatestLeft = Math.max(this.left, r.left),
			LowestRight  = Math.min(this.right, r.right);
		return GreatestLeft <= LowestRight;
	}

	/**
	 * Clips the rect on each side to the tighter of the two {Rects} (this vs r)
	 *
	 * @param {Rect} r
	 *
	 * @returns {Rect}
	 */
	ClipTo(r) {
		[this.top, this.left]     = [Math.max(this.top, r.top), Math.max(this.left, r.left)];
		[this.bottom, this.right] = [Math.min(this.bottom, r.bottom), Math.min(this.right, r.right)];

		return this.CalculateProperties();
	}

	/**
	 * Returns a textual representation of the object for easy of debugging
	 *
	 * @returns {string}
	 */
	toString() { return `{ top: ${this.top}, left: ${this.left}, bottom: ${this.bottom}, right: ${this.right}, width: ${this.width}, height: ${this.height} }`; }
}

/**
 * DocRect extends Rect to easily create a rect the size of the document
 */
class DocRect extends Rect {
	constructor(doc) {
		let [docWidth, docHeight] = GetDocumentDims();
		super(0, 0, docHeight, docWidth);
	}
}

/**
 * Wrapper for the selection rectangle element
 */
class SelectionRect {
	/**
	 * @constructor
	 */
	constructor() {
		this.dims = new Rect();

		this.elContainer = CreateElement(
			'<div class="SnapLinksContainer" popover="manual">' +
			'	<div class="SL_SelectionRect">' +
			'		<div class="SL_SelectionLabel"></div>' +
			'	</div>' +
			'</div>'
		);

		this.elRect = this.elContainer.firstElementChild;

		/* Styled through element.style, not a <style> element or style attributes: a page's CSP (style-src without
		 'unsafe-inline') blocks those in Firefox, but never the CSSOM (#527).  Inline styles also win over the page's rules, except !important ones.
		 The container is a popover: `all` undoes the rules the browser and the page have for those, and only the rect is visible, as the
		 container's ::backdrop inherits its visibility (Chrome 122+, hence minimum_chrome_version) and a page's ::backdrop rule would dim the page. */
		this.elContainer.style.cssText =
			'all: initial; visibility: hidden; pointer-events: none; position: absolute; top: 0px; left: 0px; margin: 0px; padding: 0px; height: 0px; width: 0px; ' +
			'background-color: transparent;';
		this.elRect.style.cssText =
			'visibility: visible; outline: 3px dashed #009900; position: absolute; overflow: visible; z-index: 1; background-color: transparent;';
		// See-through, for the links below it; less than .62 and the white text is hard to read on a white page (WCAG contrast 4.5)
		this.elRect.firstElementChild.style.cssText =
			'position: absolute; background: rgba(32,33,36,.65); text-shadow: 0 0 2px #000, 0 0 3px #000; ' +
			'border: 1px solid rgba(255,255,255,.18); border-radius: 999px; padding: 2px 9px; ' +
			'font: 600 12px/16px system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .2px; white-space: nowrap; color: #ffffff; ' +
			'box-shadow: 0 2px 8px rgba(0,0,0,.3);';

		this.elContainer.style.display = 'none';

		pub(ContainerElementCreated, this.elContainer);

		sub(ElementsSelected, (Elements) => {
			this.SetCounter(Elements);
		});

		sub(DragStarted, data => this.InsertElements());
		sub(DragCompleted, data => this.RemoveElements());
	}

	/**
	 * @param {number} top     The initial top coordinate (typically of the mousedown event)
	 * @param {number} left    The initial left coordinate (typically of the mousedown event)
	 *
	 * @returns {SelectionRect}
	 */
	SetOrigin(top, left) {
		this.dims.SetOrigin(top, left);

		return this;
	}

	/**
	 * Set the bottom right of the rect, really the current mouse coordinates
	 *
	 * @param {number} bottom        The bottom coordinate of the rect to set
	 * @param {number} right         The right coordinate of the rect to set
	 *
	 * @returns {SelectionRect}
	 */
	SetBottomRight(bottom, right) {
		let dr = (new DocRect(document))
			.Expand(-3, -3);

		let { width, height } = this.dims;

		// Not by the clipped rect: in a drag that starts at the edge of the page it does not begin at the origin
		this.InvertedHorizontally = right < this.dims.originLeft;
		this.InvertedVertically   = bottom < this.dims.originTop;

		/* Based on current fixed style */
		this.dims
			.SetBottomRight(bottom, right)
			.ClipTo(dr);

		if(width != this.dims.width || height != this.dims.height) {
			[this.elRect.style.top, this.elRect.style.left]     = [this.dims.top + 'px', this.dims.left + 'px'];
			[this.elRect.style.height, this.elRect.style.width] = [this.dims.height + 'px', this.dims.width + 'px'];

			if(this.IsLargeEnoughToActivate()) {
				this.elContainer.style.display = '';
				// The drag starts here, not at the press: a press that does not become a lasso leaves the page alone (#355)
				if(!this.elContainer.isConnected)
					pub(DragStarted, {});
				pub(DragRectChanged, { dims: this.dims, visible: true });
			} else {
				this.elContainer.style.display = 'none';
				pub(DragRectChanged, { dims: this.dims, visible: false });
			}
		}

		return this;
	}

	/**
	 * Sets the label for the rect to the number of elements the action will act upon, eg: "3 Links" or "2 Checkboxes".
	 *	When the lasso holds other groups too (see CategorizedCollection.Groups), also of how many, and which group: "6 of 13 Links (group 1/2)";
	 *	after the user added groups (Prefs.AddGroupKey), each kind and how many groups: "5 Links + 2 Clickable (group 3/4, 2 added)"
	 *
	 * @param {CategorizedCollection} Elements    The selected elements, links are counted once per page (see UniqueLinks())
	 *
	 * @returns {SelectionRect}
	 */
	SetCounter(Elements) {
		let types    = Elements.ActTypes?.length ? Elements.ActTypes : [Elements.GreatestType || CT_LINKS],
			added    = Elements.AddedCount || 0,
			groups   = Elements.Groups || [],
			links    = (elems) => UniqueLinks(elems).length,
			filtered = Elements.FilteredClickable?.length || 0,
			label    = types.map((type) => {
				let count = type == CT_LINKS ? links(Elements.Links) : Elements.Counts.get(type),
					total = type == CT_LINKS ? links(Elements.Links.concat(Elements.FilteredLinks || [])) : count + (type == CT_CLICKABLE ? filtered : 0);

				return `${count}${total > count ? ` of ${total}` : ''} ${type}`;
			}).join(' + ');

		if(groups.length > 1)
			label += ` (group ${groups.findIndex(group => group.Key === Elements.GroupKey) + 1}/${groups.length}${added ? `, ${added} added` : ''})`;

		this.elRect.firstElementChild.textContent = label;

		return this.AlignCounter();
	}

	/**
	 * Re-aligns the label depending on the rect parameters
	 *
	 * @returns {SelectionRect}
	 */
	AlignCounter() {
		let style = this.elRect.firstElementChild.style,
			inset = Prefs.SelectionLabel_CursorMargin + 'px';

		[style.right, style.left] =
			!this.InvertedHorizontally
			? [inset, '']
			: ['', inset];
		[style.bottom, style.top] =
			!this.InvertedVertically
			? [inset, '']
			: ['', inset];

		// move slightly to the right for not to be blocked by mouse pointer
		if(this.InvertedHorizontally && this.InvertedVertically)
			style.left = (Prefs.SelectionLabel_CursorMargin + 16) + 'px';

		style.display = Prefs.ShowNumberOfLinks
						? ''
						: 'none';

		// Near the edge of the window the label moves in as far as it needs to, so it shows in full and stays at the cursor
		style.transform = '';
		if(Prefs.ShowNumberOfLinks) {
			let { left, right, top, bottom } = this.elRect.firstElementChild.getBoundingClientRect(),
				[clientWidth, clientHeight]  = GetClientDims(),
				shift                        = (start, end, size) => Math.ceil(Math.max(-start, 0)) || Math.floor(Math.min(size - end, 0)),
				[x, y]                       = [shift(left, right, clientWidth), shift(top, bottom, clientHeight)];

			if(x || y)
				style.transform = `translate(${x}px, ${y}px)`;
		}

		return this;
	}

	/**
	 * Returns true if the rect is large enough to activate snap links
	 *
	 * @returns {boolean}
	 */
	IsLargeEnoughToActivate() {
		return this.dims.width > Prefs.Activation_Min || this.dims.height > Prefs.Activation_Min;
	}

	/**
	 * Called on DragStarted, inserts DOM elements to begin drag operations
	 *
	 * @returns {this}
	 */
	InsertElements() {
		this.elRect.style.outlineColor = Prefs.SelectionRectColor;

		document.body.appendChild(this.elContainer);
		this.elContainer.showPopover();	// In the browser's top layer, above any z-index of the page and its open <dialog>

		/* This adjusts the main containing element to position it at 0,0 no matter how it may be
		 offset by parent CSS.  This works better than body.marginLeft because that only
		 applies in the position is set
		 */
		this.elContainer.style.margin = '0px';
		let rContainer                    = this.elContainer.getClientRects()[0];
		this.elContainer.style.marginLeft = `${-(rContainer.left + window.scrollX)}px`;
		this.elContainer.style.marginTop  = `${-(rContainer.top + window.scrollY)}px`;

		return this;
	}

	/**
	 * Called on DragCompleted.  Removes the elements from the DOM and resets internals
	 *
	 * @returns {this}
	 */
	RemoveElements() {
		this.dims = new Rect();

		this.elContainer.style.display = 'none';

		this.elContainer.remove();

		return this;
	}
}
