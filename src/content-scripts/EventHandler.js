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

/** A press of Prefs.SwitchGroupKey released within this many ms is a tap, a longer one is held (Alt held selects links of every size) */
const KEY_TAP_MS = 500;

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
	 * Returns true if this page, or the page this frame is in, matches a pattern in Prefs.DisabledSites
	 *
	 * @returns {boolean}
	 */
	IsDisabledHere() {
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
		this.MouseMods      = e.mods;

		// Alt held selects links of every size, but not while its press may still be a tap that switches groups (see onKeyHeld())
		LastModifierKeys = Prefs.SwitchGroupKey == 'Alt' && this.IsKeyTap() ? e.mods & ~ALT : e.mods;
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
	 * @param {KeyboardEvent} e
	 */
	onKeyDown(e) {
		e = AddModsToEvent(e);
		if(!this.Dragging) {
			// After the drag, the add key still held at its end (see EndDrag()): its auto-repeat is kept from the page too
			if(this.AddKeyDown && this.IsAddGroupKey(e))
				e.stop();
			return;
		}
		if(e.key == 'Escape') {
			this.EndDrag(e);
			e.stop();
		} else if(e.key == Prefs.SwitchGroupKey) {
			// Auto-repeat keeps the time of the first press.  Kept from the browser, as is the release: Alt alone shows Firefox's menu bar
			if(!e.repeat) {
				this.KeyDownAt     = Date.now();
				this.KeyTapStopped = false;
				clearTimeout(this.KeyHeldTimer);
				this.KeyHeldTimer = setTimeout(() => this.onKeyHeld(), KEY_TAP_MS);
			}
			e.preventDefault();
		} else {
			if(!e.repeat && this.KeyDownAt !== undefined) {
				// Another key, also Prefs.AddGroupKey: a shortcut, not a tap, so the switch key counts as held (not the auto-repeat of a key held from before)
				this.KeyTapStopped = true;
				this.onKeyHeld();
			}
			if(this.IsAddGroupKey(e)) {
				// A tap adds the group, held it adds every group (onAddKeyHeld()).  Kept from the page, where it would type or be a shortcut.
				//	Its auto-repeat is a press while it is down: Firefox on Linux does not always flag it as a repeat
				if(!e.repeat && !this.AddKeyDown) {
					this.AddKeyDown  = true;
					this.AddKeyTimer = setTimeout(() => this.onAddKeyHeld(), KEY_TAP_MS);
				}
				e.stop();
			}
		}
	}

	/**
	 * A tap of Prefs.SwitchGroupKey, a press and release during the drag, acts upon the next group of elements in the lasso, a tap of
	 *	Prefs.AddGroupKey adds the group.  A release after the drag (the key was held at its end) is only kept from the page.
	 *
	 * @param {KeyboardEvent} e
	 */
	onKeyUp(e) {
		e = AddModsToEvent(e);
		if(!this.Dragging) {
			// The release of a key held at the end of the drag is kept from the page: Alt alone shows Firefox's menu bar, the add key would reach the page
			if(e.key == Prefs.SwitchGroupKey && this.KeyDownAt !== undefined) {
				e.preventDefault();
				delete this.KeyDownAt;
			}
			if(this.AddKeyDown && this.IsAddGroupKey(e)) {
				e.stop();
				delete this.AddKeyDown;
			}
			this.EndKeyWait();
			return;
		}
		if(this.IsAddGroupKey(e)) {
			if(this.AddKeyTimer)	// Released within the tap time
				this.ElemIndex.AddGroup(this.SelectedElements);
			clearTimeout(this.AddKeyTimer);
			delete this.AddKeyTimer;
			delete this.AddKeyDown;
			e.stop();
			return;
		}
		if(e.key != Prefs.SwitchGroupKey || this.KeyDownAt === undefined)
			return;

		let tapped = this.IsKeyTap();

		clearTimeout(this.KeyHeldTimer);
		delete this.KeyDownAt;
		e.preventDefault();
		if(tapped)
			this.ElemIndex.SwitchGroup(this.SelectedElements);
	}

	/**
	 * The switch key is held longer than a tap, or still at the mouse release: the modifier keys of the last mouse move count in full
	 *	again, ie: Alt held selects links of every size, as it did before its press could become a tap
	 */
	onKeyHeld() {
		clearTimeout(this.KeyHeldTimer);
		if(this.MouseMods === undefined || LastModifierKeys === this.MouseMods)
			return;

		LastModifierKeys = this.MouseMods;
		if(this.ElemIndex.LastDragDims)
			pub(ElementsSelected, this.ElemIndex.Search(this.ElemIndex.LastDragDims));
	}

	/**
	 * Prefs.AddGroupKey is held longer than a tap: every group in the lasso is acted upon, or again the current one alone, and its release adds nothing
	 */
	onAddKeyHeld() {
		this.AddKeyTimer = null;
		this.ElemIndex.AddAllGroups();
	}

	/**
	 * After the drag, the page lost the focus: the release of a key held at the end of the drag goes elsewhere
	 */
	onBlur() {
		if(this.Dragging)
			return;
		delete this.KeyDownAt;
		delete this.AddKeyDown;
		this.EndKeyWait();
	}

	/**
	 * Stops listening to the keyboard after the drag, once no key held at its end is down
	 */
	EndKeyWait() {
		if(this.KeyDownAt !== undefined || this.AddKeyDown)
			return;
		document.removeEventListener('keydown', this.onKeyDown, true);
		document.removeEventListener('keyup', this.onKeyUp, true);
		window.removeEventListener('blur', this.onBlur);
	}

	/**
	 * Whether the key is Prefs.AddGroupKey, in either case (Shift, Caps Lock)
	 *
	 * @param {KeyboardEvent} e
	 *
	 * @returns {boolean}
	 */
	IsAddGroupKey(e) {
		return Boolean(Prefs.AddGroupKey) && String(e.key).toLowerCase() === Prefs.AddGroupKey.toLowerCase();
	}

	/**
	 * Whether Prefs.SwitchGroupKey is down since the drag, not long enough to be held and with no other key pressed since
	 *
	 * @returns {boolean}
	 */
	IsKeyTap() {
		return this.KeyDownAt !== undefined && !this.KeyTapStopped && Date.now() - this.KeyDownAt < KEY_TAP_MS;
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
		this.Dragging = true;
		delete this.KeyDownAt;
		delete this.MouseMods;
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
		clearTimeout(this.KeyHeldTimer);
		clearTimeout(this.AddKeyTimer);	// Held at the release, it is no tap
		delete this.AddKeyTimer;

		switch(e.type) {
			case 'mouseup':
				// The switch key held at the release is no tap any more: Alt held acts on links of every size
				if(this.KeyDownAt !== undefined)
					this.onKeyHeld();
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
		// A key still held: onKeyDown() and onKeyUp() keep its auto-repeat and release from the page too (Firefox shows its menu bar on a release of Alt)
		window.addEventListener('blur', this.onBlur);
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
