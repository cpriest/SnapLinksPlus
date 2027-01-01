'use strict';

/* exported SnapLinks, ElemDocRects, SvgOverlay, LastModifierKeys */

/** @type {EventHandler}    Global handler for main routine */
let SnapLinks;

/** @type {RectMapper}      Global reference to shared RectMapper cache*/
let ElemDocRects;

/** @type {SvgOverlayMgr}    Global reference to SvgOverlayMgr */
let SvgOverlay;

/** @type {Number}            The bitmask of modifier keys for the last mouse move event */
let LastModifierKeys;

/**
 * Returns true if the URL matches one of the site patterns in the list, one pattern per line:
 *    example.com              the host and all of its subdomains
 *    *.example.*              * matches any characters
 *    example.com/forum        pages of the host (and its subdomains) whose path starts with /forum
 *    https://example.com/x    the same, the scheme is ignored
 *    # comment                blank lines and lines starting with # are ignored
 *
 * @param {string} href    The URL to test
 * @param {string} list    The patterns, one per line
 *
 * @returns {boolean}
 */
function SiteListMatches(href, list) {
	let url;

	try {
		url = new URL(href);
	} catch(e) {
		return false;
	}

	/** @param {string} glob    A pattern where * matches any characters @returns {string} The regular expression source */
	let globToRegExp = (glob) => glob.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');

	for(let line of String(list || '').split('\n')) {
		let pattern = line.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');

		if(pattern === '' || pattern.startsWith('#'))
			continue;

		let [, host, path] = pattern.match(/^([^/]*)(\/.*)?$/),
			urlHost        = host.includes(':') ? url.host : url.hostname;

		if(new RegExp(`^(.*\\.)?${globToRegExp(host)}$`, 'i').test(urlHost) &&
			(!path || new RegExp(`^${globToRegExp(path)}`, 'i').test(url.pathname + url.search)))
			return true;
	}
	return false;
}

/**
 * The main Event Handler for Snap Links, registers/un-registers event handlers as appropriate
 *
 * @refactor This class is probably doing too much
 */
class EventHandler {
	/**
	 * @constructor
	 */
	constructor() {
		this.onMouseUp         = this.onMouseUp.bind(this);
		this.onMouseMove       = this.onMouseMove.bind(this);
		this.onStopContextMenu = this.onStopContextMenu.bind(this);
		this.onKeyDown         = this.onKeyDown.bind(this);
		this.onKeyUp           = this.onKeyUp.bind(this);
		this.onBlur            = this.onBlur.bind(this);
		this.onMouseDown       = this.onMouseDown.bind(this);

		/** @type {Set<string>}    The group keys (Prefs.SwitchGroupKey, Prefs.AddGroupKey) pressed during a drag and still down, see KeyId() */
		this.GroupKeysDown = new Set();

		docElem.addEventListener('scroll', (e) => {
			pub(ElementPositionsChanged, {});
		}, true);
		docElem.addEventListener('mousedown', this.onMouseDown, true);
		this.ContextMenuSource = Math.random().toString(36).slice(2);
		this.ContextMenuRecoveryReady = browser.runtime.sendMessage({ Action: 'GetContextMenuDragRecovery' }).then(enabled => {
			if(!enabled)
				return;
			this.ContextMenuRecoveryEnabled = true;
			browser.runtime.onMessage.addListener(msg => {
				if(msg.Action == 'SetContextMenuShown' && msg.source != this.ContextMenuSource)
					this.ContextMenuShown = msg.shown;
			});
			docElem.addEventListener('mousemove', this.onRecoverContextMenuDrag.bind(this), true);
			window.addEventListener('contextmenu', this.onContextMenu.bind(this));
		}).catch(error => {
			console.warn('Snap Links could not enable context menu drag recovery:', error);
		});
	}

	/**
	 * @param {MouseEvent} e
	 */
	onMouseDown(e) {
		this.SetContextMenuShown(false);
		e = AddModsToEvent(e);

		if(Prefs.DevMode) {
			if(e.mods == CTRL + ALT && e.buttons == RMB) {
				this.StopNextContextMenu();
				browser.runtime.sendMessage({ Action: RELOAD_EXTENSION });
				e.preventDefault();
			} else if(e.mods == SHIFT + ALT && e.buttons == RMB) {
				this.StopNextContextMenu();
				browser.runtime.sendMessage({ Action: BACKGROUND_TEST });
				e.preventDefault();
			}
		}
		if(e.mods == Prefs.ActivateModifiers && e.buttons == Prefs.ActivateMouseButton && !this.IsDisabledHere()) {
			this.BeginDrag(e);
			e.preventDefault();
		}
	}

	/**
	 * Returns true if Snap Links is turned off (#612), or this page, or the page this frame is in, matches a pattern in
	 * Prefs.DisabledSites
	 *
	 * @returns {boolean}
	 */
	IsDisabledHere() {
		if(!Prefs.Enabled)
			return true;

		let list = Prefs.DisabledSites;

		if(!list)
			return false;

		let urls = [location.href];

		if(window !== window.top) {
			try {
				urls.push(window.top.location.href);
			} catch(e) {
				// The top page is cross-origin, the referrer is usually its address (or at least its origin)
				if(document.referrer)
					urls.push(document.referrer);
			}
		}
		return urls.some(href => SiteListMatches(href, list));
	}

	/**
	 * @param {MouseEvent} e
	 */
	onMouseMove(e) {
		this.LastMouseEvent = AddModsToEvent(e);
		LastModifierKeys    = e.mods;
	}

	/**
	 * Recover a press consumed by Firefox's native menu dismissal on Linux.
	 *
	 * @param {MouseEvent} e
	 */
	onRecoverContextMenuDrag(e) {
		if(this.Dragging || !this.ContextMenuShown)
			return;
		e = AddModsToEvent(e);
		if(e.mods != Prefs.ActivateModifiers || e.buttons != Prefs.ActivateMouseButton || this.IsDisabledHere())
			return;
		this.BeginDrag(e);
		this.onMouseMove(e);
	}

	/**
	 * Remember a native menu so a drag can recover if its next press is consumed.
	 *
	 * @param {MouseEvent} e
	 */
	onContextMenu(e) {
		this.SetContextMenuShown(!e.defaultPrevented);
	}

	SetContextMenuShown(shown) {
		let changed = this.ContextMenuShown !== shown;
		this.ContextMenuShown = shown;
		if(!this.ContextMenuRecoveryEnabled || !changed)
			return;
		browser.runtime.sendMessage({
			Action: 'SetContextMenuShown', shown: shown, source: this.ContextMenuSource,
		}).catch(error => {
			console.warn('Snap Links could not share context menu state:', error);
		});
	}

	/**
	 * @param {MouseEvent} e
	 */
	onMouseUp(e) {
		this.EndDrag(e);
	}

	/**
	 * Escape cancels the drag.  A press of Prefs.SwitchGroupKey acts upon the next group of elements in the lasso, one of
	 *	Prefs.AddGroupKey adds the group; both are kept from the page, where they would type or be a shortcut.
	 *
	 * @param {KeyboardEvent} e
	 */
	onKeyDown(e) {
		e = AddModsToEvent(e);

		// The auto-repeat of a group key, also after the drag (Firefox on Linux does not always flag it as a repeat)
		if(this.GroupKeysDown.has(this.KeyId(e))) {
			e.stop();
			return;
		}
		if(!this.Dragging)
			return;

		if(e.key == 'Escape') {
			this.EndDrag(e);
			e.stop();
		} else if(e.key == 'Alt') {
			e.preventDefault();	// Alt alone shows Firefox's menu bar
		} else {
			let switches = this.IsKey(e, Prefs.SwitchGroupKey);

			if(!switches && !this.IsKey(e, Prefs.AddGroupKey))
				return;
			e.stop();
			if(e.repeat)	// Held since before the drag
				return;

			this.GroupKeysDown.add(this.KeyId(e));
			if(switches)
				this.ElemIndex.SwitchGroup(this.SelectedElements);
			else
				this.ElemIndex.AddGroup(this.SelectedElements);
		}
	}

	/**
	 * The release of a group key pressed during the drag is kept from the page as its press was, also after the drag
	 *
	 * @param {KeyboardEvent} e
	 */
	onKeyUp(e) {
		e = AddModsToEvent(e);
		if(this.GroupKeysDown.delete(this.KeyId(e))) {
			e.stop();
			this.EndKeyWait();
		} else if(this.Dragging && e.key == 'Alt') {
			e.preventDefault();	// Alt alone shows Firefox's menu bar
		}
	}

	/**
	 * The page lost the focus: the release of a key held now goes elsewhere
	 */
	onBlur() {
		this.GroupKeysDown.clear();
		this.EndKeyWait();
	}

	/**
	 * Stops listening to the keyboard after the drag, once no group key pressed during it is down
	 */
	EndKeyWait() {
		if(this.Dragging || this.GroupKeysDown.size)
			return;
		document.removeEventListener('keydown', this.onKeyDown, true);
		document.removeEventListener('keyup', this.onKeyUp, true);
		window.removeEventListener('blur', this.onBlur);
	}

	/**
	 * Whether the event is of the key that types the character, in either case (Shift, Caps Lock).  A key that types no ASCII
	 *	character, eg: on a Russian layout or with Option on a Mac, is known by its place on the keyboard instead.
	 *
	 * @param {KeyboardEvent} e
	 * @param {string}        char    Prefs.SwitchGroupKey or Prefs.AddGroupKey, '' for none
	 *
	 * @returns {boolean}
	 */
	IsKey(e, char) {
		let key = String(e.key).toLowerCase();

		return Boolean(char) &&
			(key === char.toLowerCase() || (key.length === 1 && key > '~' && e.code === `Key${char.toUpperCase()}`));
	}

	/**
	 * Identifies the physical key, whose character can change while it is down (eg: Shift pressed after it)
	 *
	 * @param {KeyboardEvent} e
	 *
	 * @returns {string}
	 */
	KeyId(e) {
		return e.code || String(e.key).toLowerCase();
	}

	/**
	 * @param {MouseEvent} e
	 */
	onStopContextMenu(e) {
		e = AddModsToEvent(e);
		window.removeEventListener('contextmenu', this.onStopContextMenu, true);
		e.stop();
	}

	/**
	 * Initializes the start of the lasso rectangle drag
	 *
	 * @param {MouseEvent} e
	 */
	BeginDrag(e) {
		// The release of the last press never came, eg: the page stopped the event: its timer would go on forever
		if(this.Dragging) {
			clearInterval(this.mmTimer);
			pub(DragCompleted, { SelectedElements: [], e: e });
			delete this.SelectedElements;
		}

		this.Dragging = true;
		this.SetContextMenuShown(false);
		this.FirstInit();
		this.ElemIndex.ResetGroups();	// Each drag starts with the default group, also after Shift+Escape (no DragCompleted)
		let [clientWidth, clientHeight] = GetClientDims();
		this.MousePos = { clientX: e.clientX, clientY: e.clientY };
		this.CurrentSelection.SetOrigin(
			window.scrollY + Math.min(this.MousePos.clientY, clientHeight),
			window.scrollX + Math.min(this.MousePos.clientX, clientWidth)
		);
		// this.CurrentSelection.SetOrigin(e.pageY, e.pageX);

		this.LastMouseEvent = e;

		/**
		 * @note: If this is still needed (was once needed for scrolling when outside the document view), checkout element.setPointerCapture
		 *    As per https://developer.mozilla.org/en-US/docs/Web/API/Element/setCapture
		 *    Leaving this here for now for notation, this was interfering with middle-clicking a link
		 */
//		if(document.documentElement.setCapture)
//			document.documentElement.setCapture(true);

		document.addEventListener('mouseup', this.onMouseUp, true);
		document.addEventListener('mousemove', this.onMouseMove, true);
		document.addEventListener('keydown', this.onKeyDown, true);
		document.addEventListener('keyup', this.onKeyUp, true);
		window.addEventListener('blur', this.onBlur);

		this.mmTimer = setInterval(this.onMouseMoveInterval.bind(this), 30);
	}

	/**
	 * Called regularly by an interval timer setup in BeginDrag()
	 */
	onMouseMoveInterval() {
		let e = this.LastMouseEvent;

		let [docWidth, docHeight] = GetDocumentDims();

		if(!this.docSize || this.docSize.x != docWidth || this.docSize.y != docHeight) {
			this.docSize = { x: docWidth, y: docHeight };
			pub(DocSizeChanged, this.docSize);
		}

		let [clientWidth, clientHeight] = GetClientDims();

		if(e) {
			let origin = this.CurrentSelection.dims,
				growX  = window.scrollX + e.clientX - origin.originLeft,
				growY  = window.scrollY + e.clientY - origin.originTop,
				// No edge scrolling until the drag activates, so a plain right-click near an edge cannot scroll the page
				zone   = Math.max(Math.abs(growX), Math.abs(growY)) > Prefs.Activation_Min ? Number(Prefs.AutoScrollEdgeZone) || 0 : 0;

			this.IntervalScrollOffset = {
				x: this.AutoScrollStep(e.clientX, clientWidth, growX, zone),
				y: this.AutoScrollStep(e.clientY, clientHeight, growY, zone),
			};

			this.MousePos = { clientX: e.clientX, clientY: e.clientY };
			delete this.LastMouseEvent;
		}

		window.scrollBy(this.IntervalScrollOffset.x, this.IntervalScrollOffset.y);

		/* Set our bottom right to scroll + max(clientX/Y, clientWidth/Height) */
		this.CurrentSelection.SetBottomRight(
			window.scrollY + Math.min(this.MousePos.clientY, clientHeight),
			window.scrollX + Math.min(this.MousePos.clientX, clientWidth)
		);
	}

	/**
	 * Returns how far to scroll along one axis on each interval for the given mouse position:
	 *	-	outside the viewport, the distance beyond its edge
	 *	-	within Prefs.AutoScrollEdgeZone pixels of an edge the lasso is growing towards, 1px at the zone's inner border, faster
	 *		towards the edge.  This lets a maximized or full screen window scroll, where the mouse can't leave the viewport.
	 *
	 * @param {number} pos        The mouse's client coordinate on this axis
	 * @param {number} size       The viewport's size on this axis, see GetClientDims()
	 * @param {number} growing    The lasso's extent from its origin on this axis, negative when it grows towards 0 (up or left)
	 * @param {number} zone       The edge zone width, Prefs.AutoScrollEdgeZone once the drag has activated, otherwise 0
	 *
	 * @returns {number}    The pixels to scroll by, negative to scroll up or left
	 */
	AutoScrollStep(pos, size, growing, zone) {
		if(pos < 0)
			return pos;
		if(pos > size)
			return pos - size;
		if(growing > 0 && pos > size - zone)
			return Math.ceil((pos - (size - zone)) / 2);
		if(growing < 0 && pos < zone)
			return -Math.ceil((zone - pos) / 2);
		return 0;
	}

	/**
	 * @param {MouseEvent|KeyboardEvent} e
	 */
	EndDrag(e) {
		this.Dragging = false;
		//noinspection JSVoidFunctionReturnValueUsed
		this.mmTimer = clearInterval(this.mmTimer);

		switch(e.type) {
			case 'mouseup':
				if(this.CurrentSelection.IsLargeEnoughToActivate()) {
					if(Prefs.ActivateMouseButton == RMB)	// Only a right-button release brings a context menu, else this would stop the next one
						this.StopNextContextMenu();
					else if(Prefs.ActivateMouseButton == MMB)
						this.StopMiddleClick(e);
					pub(DragCompleted, { SelectedElements: this.SelectedElements, e: e });

					/**
					 * Unfortunately ActionMgr has to be called directly within the event hook chain,
					 * using pub/sub results in actions being considered "outside of short running user-generated event handlers
					 * @note Perhaps a synchronous channel may work, something to try in the future
					 **/
					if(this.SelectedElements)
						this.ActionHandler.ActUpon(this.SelectedElements, e);
				} else {
					this.ExtendSelectionOnShiftClick(e);	// Before DragCompleted, which clears the lasso's origin
					pub(DragCompleted, { SelectedElements: [], e: e });
				}
				break;
			case 'keydown':
				if(!(e.mods & SHIFT && e.key == 'Escape'))
					pub(DragCompleted, { SelectedElements: [], e: e });
				break;
		}

		delete this.SelectedElements;

		document.removeEventListener('mouseup', this.onMouseUp, true);
		document.removeEventListener('mousemove', this.onMouseMove, true);
		this.EndKeyWait();

//		if(document.releaseCapture)
//			document.releaseCapture();
	}

	/**
	 * With the left button activating, our preventDefault() on mousedown also stops the browser from extending the text
	 * selection on a Shift+click (#361).  When the press ends where it started, extend the selection to that point
	 * as the browser would have.  A drag still selects no text (#302).
	 *
	 * @param {MouseEvent} e    The mouseup that ended a press too small to activate
	 */
	ExtendSelectionOnShiftClick(e) {
		if(!e.shiftKey || Prefs.ActivateMouseButton != LMB || e.target.closest?.('INPUT, TEXTAREA'))
			return;

		let origin = this.CurrentSelection.dims;
		if(Math.max(Math.abs(window.scrollX + e.clientX - origin.originLeft), Math.abs(window.scrollY + e.clientY - origin.originTop)) > Prefs.Activation_Min)
			return;

		let node, offset;

		if(document.caretPositionFromPoint) {
			let pos = document.caretPositionFromPoint(e.clientX, e.clientY);

			if(pos)
				[node, offset] = [pos.offsetNode, pos.offset];
		} else if(document.caretRangeFromPoint) {	// Chrome before 128
			let range = document.caretRangeFromPoint(e.clientX, e.clientY);

			if(range)
				[node, offset] = [range.startContainer, range.startOffset];
		}

		// A text field has its own selection, which the page's selection can't extend into
		let elem = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
		if(!elem || elem.closest('INPUT, TEXTAREA') || getComputedStyle(elem).userSelect === 'none')
			return;

		let selection = window.getSelection();
		try {
			if(selection.rangeCount)
				selection.extend(node, offset);
			else
				selection.collapse(node, offset);
		} catch(err) {
			// The point is somewhere the selection can't reach, such as inside a shadow root
		}
	}

	/**
	 * Stops the next context menu from showing, will de-register its-self upon one cycle
	 */
	StopNextContextMenu() {
		window.addEventListener('contextmenu', this.onStopContextMenu, true);
	}

	/**
	 * Cancels a middle-button lasso's release, so it does not paste into the focused text box (middlemouse.paste), and the
	 * auxclick that follows it, so it does not paste either, nor open the link under the mouse a second time (#421)
	 *
	 * @param {MouseEvent} e    The release
	 */
	StopMiddleClick(e) {
		let stop = (auxclick) => auxclick.preventDefault();

		e.preventDefault();
		window.addEventListener('auxclick', stop, true);
		setTimeout(() => window.removeEventListener('auxclick', stop, true));	// The auxclick comes in the same task as the release
	}

	FirstInit() {
		if(this.ActionHandler)
			return;

		this.ActionHandler = new ActionMgr();
		ElemDocRects       = new RectMapper();
		this.ElemIndex     = new ElementIndexer();
		SvgOverlay         = new SvgOverlayMgr();

		this.CurrentSelection = new SelectionRect();

		sub(ElementsSelected, (Elements) => {
			this.SelectedElements = Elements;
		});
	}
}

DOMReady.then(() => {
	SnapLinks = new EventHandler();
});
