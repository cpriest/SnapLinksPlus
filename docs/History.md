Unreleased
==========
* Fixed: links opened from a pinned tab, with other pinned tabs to its right, opened in a mixed-up order
* Fixed (Firefox): with "Open in background unloaded" and "Switch focus to new tab or window" both on, the last link did not open. It opens loaded now, as the tab that gets the focus
* Fixed: on a page with a checkbox or radio button whose id contains a quote, eg: a 13" filter in a shop, a selection picked up nothing
* Fixed (Chrome, Edge): a link whose center was right at the edge of the window could keep the selection from updating
* Fixed: disabled checkboxes and radio buttons are left out of the selection. In a task list on GitHub they could outnumber the links, and then nothing happened
* Fixed: when the release of the mouse button never reached Snap Links, eg: because the page stopped it, the next selection left its rectangle on the page

v3.4.0 / 2027-01-01
===================
* Selection: press X while selecting to switch to the next group of elements, eg: from the titles of a list to the smaller author links, then to the buttons, checkboxes or radio buttons. A group is the links of one text size, the buttons of one text size, the checkboxes, or the radio buttons. When a selection holds more than one group, the counter shows it, eg: 6 of 13 Links (group 1/2), and the group X selects next is marked with a dashed magenta line. The key can be any letter, digit or sign, or none: click it in the Advanced options, then press the new one (#634, @Nawid3333)
* Selection: press Z while selecting to add the current group of links or buttons, then switch to another one with X: the selection acts on both, eg: the titles and their authors. Press Z again to take a group out. Checkboxes and radio buttons are not combined with other groups. The counter shows how many groups are added, eg: 13 Links (group 2/2, 1 added). The key can be any letter, digit or sign, or none: click it in the Advanced options, then press the new one (#634, @Nawid3333)
* Toolbar button that turns Snap Links on and off. While it is off the button shows "off", and the right mouse button works as without Snap Links. The options page leads to the browser's own page for setting a keyboard shortcut (#612, #641, @Nawid3333)
* Options: "Open only links I have not visited before" (Advanced) leaves out links to pages that are in the browser history, ie: pages that were loaded before. Snap Links asks for permission to read the browsing history when it is turned on (#475, #627, @Nawid3333)
* Options (Firefox): "Closing a new tab selects the tab next to it" (Advanced). With "Set opening tab property for new tabs" on, closing a new tab went back to the tab the links came from. With both on, it selects the tab next to it, as after a middle-click, and the tab of a download link still closes once the download starts (#484, #636, @hanming5)
* Selection: the counter is see-through, so the links below it can be seen (#634, @Nawid3333)
* Fixed: on Google Search, a selection over the results kept only the Google logo or the videos and left the results out. A link now counts as large as the heading inside it, eg: a search result's title (#526, #621, @Nawid3333)
* Fixed: links that a page loads while the selection is held, eg: more results as it scrolls down, were not selected (#141, #625, @Nawid3333)
* Fixed: links opened from a tab in a tab group open in that group, as a middle-clicked link does (#528, #624, @Nawid3333)
* Fixed: in some pop-ups the selection worked, but the selection rectangle and the highlights were hidden behind the pop-up, eg: a <dialog>, a cookie banner, or a part of the page shown full screen (#638, @Nawid3333)
* Fixed: in a pop-up that locks the scrolled page behind it, eg: "All Albums" on genius.com, links were selected but the selection rectangle and the highlights did not show (#637, @Nawid3333)
* Fixed: of several links to the same page, the selection highlighted only one, so eg: an author named in each row looked selected in one row only. Each of them is highlighted now, except a picture or a number (a thumbnail, an avatar, a duration) next to a link to the same page that shows words (#613, #634, @Nawid3333)
* Fixed: radio buttons were not highlighted when the selection acted on them (#634, @Nawid3333)
* Fixed: in a selection started at the left or top edge of the page, the counter stayed at that edge. It is always at the mouse pointer now (#634, @Nawid3333)
* Fixed: a press of the mouse button that does not become a selection, eg: a right-click, no longer puts Snap Links' elements into the page for as long as the button is held. Some web editors saved them into the text (#355, #622, @Nawid3333)
* Fixed: with the middle mouse button selecting and middle-click paste on (Linux, or middlemouse.paste in Firefox), a selection also pasted into the focused text box, eg: a chat. A middle-button selection now opens the links only (#421, #626, @Nawid3333)
* Fixed: after a selection with the left or middle mouse button, the next right-click showed no context menu (#626, @Nawid3333)
* Fixed (Firefox): Alt pressed and released during a selection, before the mouse button, could open the menu bar (#634, @Nawid3333)
* Fixed: links and checkboxes in a closed menu were selected, eg: a drop-down that is hidden with opacity: 0 and pointer-events: none (since v3.3.0) (#640, @draarivpatel-ui)
* Fixed: buttons that the page turns off with pointer-events: none were selected and clicked (since v3.3.0)

v3.3.0 / 2026-12-01
===================
* Selection prefers links over the page's own controls: buttons are clicked only when the selection holds nothing else, and menus, Like and Save buttons, icon-only links next to text links, and links to "#" are left out (#282, #613, @Nawid3333). "Use legacy element targeting rules" (Advanced) brings back the rules of 3.2.1
* Options: colors for the selection rectangle and the selected items, with "Default colors" and "Use legacy colors" (#603, @Nawid3333). New defaults with more contrast: a darker green 3px rectangle, red outlines around the selected items, and a dark counter
* Each selection starts to open at once again, as in 3.1.15. "Use a single queue for opening links" (Advanced) keeps the behavior of 3.2.0 (#599, #534)
* Settings load and save when Firefox sync storage is turned off (webextensions.storage.sync.enabled=false): Snap Links uses local storage instead (#422)
* Options: the storage drop-down is now a checkbox, "Use local storage for preferences" (Advanced)
* Fixed: on pages whose security policy blocks inline styles, Firefox drew no selection rectangle (#527, #466, #610, @Nawid3333)
* Fixed: checkboxes whose input is hidden inside their label were not selected (#602, #537, #619, @Nawid3333)
* Fixed: checkboxes styled with pointer-events: none were not selected (#552, #598, @draarivpatel-ui)
* Fixed: when Shift+left click activates Snap Links, a Shift+click extends the text selection again (#361, #615, @hanming5)
* Fixed: an error on each scroll of a scrollable part of a page after a selection (#607, @Nawid3333)

v3.2.1 / 2026-11-24
===================
* Chrome and Edge: no longer ask for the cookies permission, which only Firefox uses (containers)

v3.2.0 / 2026-11-24
===================
* Manifest V3: Firefox runs the background as an event page, and Snap Links loads in Chrome and Edge again (#595, #597, @Nawid3333)
* New actions: open the selected links in a new window, in one window each, or bookmark them in a new folder (#588, #576, #589, @Nawid3333)
* Copy links with their titles, as Markdown or as HTML (#198, #273, #587, @Nawid3333)
* A list of sites where Snap Links is disabled (#473, #584, @Nawid3333)
* Open and copy links in reverse order, also by holding SHIFT on release (#586, @Nawid3333)
* Autoscroll down on long pages and near the window edges (#566, #516, #585, @Nawid3333)
* Open new tabs in the background unloaded, Firefox only (#427, #541, @DanKaplanSES)
* Links to the same page (http/https, www., trailing slash, #anchor, tracking parameters) count as duplicates (#583, @Nawid3333)
* The selection label counts checkboxes, radio buttons and clickable elements too (#416)
* The options page follows the browser's light or dark theme and matches its look
* Fixed: the context menu showed after a right-drag on Linux and macOS (#577, #400, @remi-garcia)
* Fixed: one tab that failed to open stopped the rest from opening (#582, @hanming5)
* Fixed: custom checkboxes inside nested labels were not detected (#540)
* Fixed: some sites made the selection rectangle opaque (#567)

v3.1.16 / 2025-12-27
====================
* Fixes link opening behavior to open serially when from multiple actions (@DanKaplanSES)

v3.1.13 / 2024-09-27
====================

* Fixes a logging issue

v3.1.12 / 2024-09-10
====================

* Updated dependencies
* Fixed an issue with whatever YouTube is now doing with document heights

v3.1.11 / 2021-09-10
====================
  * Thorough walk through and testing of recent changes to fix the failures of the last 2 releases (sorry folks)
  * Reworked the way StoragePrefs work to work properly with sync/local storage, required significant changes
    to support it working properly and transitioning settings from sync to local or back.  Tested and works
    well now.

v3.1.10 / 2021-09-02
====================
  * Hotfix release to fix a production bug

v3.1.9 / 2021-08-28
===================
  * Added new tab opening option to open tabs like Firefox does
  * Switch to using clipboard API, more clipboard operations will work with this method
  * No longer caching element rects which will fix some issues for some oddball websites

v3.1.8 / 2021-08-10
===================
  * DOM elements are now removed while Snap Links is not in use
  * Added option to keep preferences local or to sync between browsers
  * Updated minimum Firefox Version to 58.0
  * Fixed broken link in about:addons from package manifest
  * Fixed the order that tabs are opened in to be consistent with the order they are on the page -Rémi Garcia
  * Added selection of default action between Open Links or Copy Links, holding ctrl selects the opposite -Michele Pezza

### Backend Notes
  * Added Continuous Integration, Testing & Code Linting
  * Added Dependabot Configuration for Security Patches
  * Updated all project dependencies

### Internal Notes
  * Added Deep/Open/Overlay Proxy objects & tests PR#338

v3.1.7 / 2019-06-30
===================
  * Significant speed improvements & optimizations, especially with many tabs loaded / loading
  * Transitioned from local storage to using browser sync storage

v3.1.6 / 2019-05-25
===================

  * Pull Request: (from contributor: ReporterX)
    * Clearer instruction of tutorial (#275)
  * Updated browser-polyfill and now use non-minified version (Fixes #233)
  * Added feature to enable setting openerTabId for FireFox (Fixes #221, #225, #123, #30)
  * Added configurable (per-browser) sections of options page
  * Added configurable delays for Links & Clicks, Fixes #144
  * Added cookies permission to manifest as it is now needed to work with containers.
  * Fixed issues relating to right-click & context menu. Fixes #253, #277
  * Added a number of additional clickable elements Fixes #242
    * Adds BUTTON elements to list of Clickable elements
  * Elements which are slightly offscreen/out of bounds are now allowed to be put in the front/back buckets. (Some of #222)
  * Internal Changes
      * Changed debug logging, if SkipAllActions is set, it will show what is skipped.
      * Switched event handler binding to newer method.
      * Updated main license file.
      * Removed last remaining copyright headers added by PhpStorm
      * Some minor bug/warning messages fixed up.
      * Fixed an issue w/ the per-browser element functionality in Options.js
      * Added welcome.html/updated.html redirect file.
      * Tweaks to website, added Updated page
      * Updated internal links in addon
      * Updated README.md to point at the website.
      * Recreated website using docsify rather than straight HTML, much easier to maintain.
      * Updated build system
        * Adds watching back into gulpfile.js
      * Added to test page and confirmed <a href="javascript:void(0);" onclick="..."> worked. Closes #240
      * Added History.md and reference from README.md

v3.1.5 - 2018-12-10
===================
  * Updates for v3.1.5 release
  * Added a global Function.wrap() method and wrapped console.(log|info|warn|error) which returns the first argument after logging - For inline logging of a value
  * Updated gulpfile.js to v4 - ugh, but cool.
  * Eliminated a few Copyright headers and put into LICENSE file
  * Added LICENSE file to packaged plugin via gulp
  * Converted a portion of Config.js to async/await
  * A few more bugfixes
  * Removed unused transducers.js
  * Fixed some errors that showed up related to the quick-release fix for Dev_Mode
  * Bugfixes for CSP.js to work in node/require and as web-extension.
  * Added jest tests for js-csp package at 0.7, to ensure upgrade works correctly.
  * Updated .idea files
  * Updates to website
  * Updates to build system for publishing to Chrome, yarn lock file, Merged Screenshot for Chrome Web Store.

v3.1.4 - 2018-11-05
===================
 - Fixed a coloring issue of the label on some websites

v3.1.3 - 2018-09-12
===================
 - Added ability to open new tabs always at the end of tab bar

v3.1.2b1 - 2018-03-06
=====================
 - Added ability to control which modifier keys and which mouse button is used for activation
 - Fixed issues with scrolling/selection in scrolled sub-frames
 - Fixed issues with chrome
 - Fixed an issue with radio button selection
 - Fixed an issue with checkboxes
 - Added support for FireFox Containers
 - Added support for Child/Parent tabs (Tab Tree View)
 - Updated Options/Config to include expanded functionality

v3.1.1.3 - 2016-12-16
=====================
 - Proper culling of obscured elements (hidden behind overlays...)
 - Ensure performance is good

v3.1.0.4 - 2016-11-15
=====================
 - Pressing escape will now cancel an already started drag operation
 - Fixed #97 - Context Menu no longer worked after dragging once.
 - Fixed #91.1 (Related) - Page resize/zooming now properly re-adjusts rects
 - Fixed #91.2 - transition CSS from page no longer affects selection rect
 - "Greatest of Type" is now used when multiple types are lassoed (Links vs Buttons, etc)
 - Can now lasso buttons which causes them to be clicked
 - Can now lasso checkboxes (checks all or un-checks all)
   (depending on opposite majority, prefers checking when equal)
 - Can now lasso labels for checkboxes and radio boxes
 - Can now lasso radio buttons, selects the first radio of each group
 - Document Size Changes are now detected properly
 - "Greatest Size of Text" is now used for Links / Javascript Links
 - This can be bypassed by holding down alt while dragging
 - New tabs will open to the right of the current tab
 - New tabs will be opened in document element order
 - The first tab by document order opened will also become active
 - Added website and new welcome page with introduction on how to use SnapLinks v3
 - Contributions from AstrodogX
 - Now skipping elements that are not visible
 - Copy Links To Clipboard by Holding down ctrl while releasing the selection
 - Count of selected elements appears
 - Contributions from Phyxion
 - Tireless testing on a wide variety of websites, **thank you!**

v3.0.0b2
========
 - Mostly a build system setup, compatibility with Chrome & submission
   to AMO/Chrome Mostly a build system setup, compatibility with Chrome
   & submission to AMO/Chrome

v3.0b1
======
 - Initial beta version 1 of 3.0 - Tracer bullet to the target
 - Supports a single complete use-case which is right-click-drag
   to select any A\[href] links and open them in tabs
 - Auto-scrolling of drag rect
 - Should be compatible with chrome

v3.0a1
======
 - Initial purging of old XUL/XPCOM files
